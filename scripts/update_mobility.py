"""Import public traffic notices; unresolved notices stay out of the map."""
import calendar
import os
from collections import deque
from datetime import date, datetime, time, timedelta, timezone
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
import unicodedata
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1] / 'mapa'
SOURCE = 'https://www.policialocaldesoller.com/OCUPACIOVIAPUBLICA/LlistatOcupacioPublic.php'
TZ = ZoneInfo('Europe/Madrid')
HEAD = ['CARRER', 'DES DE', 'FINS', 'TIPUS', 'OBSERVACIONS', 'DATAINICI', 'HORARI', 'TEMPS DURADA']

class Table(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables, self.stack = [], []
        self.row = self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == 'table':
            if self.row is not None:
                raise ValueError('Taula imbricada dins un avís')
            self.stack.append([])
        elif tag == 'tr' and self.stack:
            if self.row is not None:
                raise ValueError('Fila sense tancar')
            self.row = []
        elif tag in ('td', 'th') and self.row is not None:
            if self.cell is not None:
                raise ValueError('Cel·la sense tancar')
            self.cell = []
        elif tag == 'img' and self.cell is not None:
            self.cell.append(dict(attrs).get('src', '').rsplit('/', 1)[-1])

    def handle_data(self, text):
        if self.cell is not None:
            self.cell.append(text)

    def handle_endtag(self, tag):
        if tag in ('td', 'th') and self.cell is not None:
            self.row.append(' '.join(''.join(self.cell).split()))
            self.cell = None
        elif tag == 'tr' and self.row is not None:
            if self.cell is not None:
                raise ValueError('Cel·la sense tancar')
            self.stack[-1].append(self.row)
            self.row = None
        elif tag == 'table' and self.stack:
            if self.row is not None:
                raise ValueError('Fila sense tancar')
            self.tables.append(self.stack.pop())

    def source_rows(self):
        candidates = [rows for rows in self.tables if rows and rows[0] == HEAD]
        if self.stack or len(candidates) != 1:
            raise ValueError('Taula original no trobada, duplicada o incompleta')
        rows = candidates[0][1:]
        if any(len(row) != len(HEAD) or not row[0] for row in rows):
            raise ValueError('Estructura inesperada; es conserva la darrera consulta correcta')
        return rows

def normalize(text):
    clean = ''.join(c for c in unicodedata.normalize('NFKD', text.lower()) if not unicodedata.combining(c))
    return ' '.join(re.findall(r'[a-z0-9]+', clean))

def street_key(text):
    return re.sub(r"^(carrer|calle|c|avinguda|av|placa|pl)\s+(?:(?:de la|de l|d|de|des|del)\s+)?", '', normalize(text))

# Verified naming variants of the same street in the police and OSM lists.
STREET_ALIASES = {
    'passeig de sa platja': 'passeig de la platja',
    'cami de can vives': 'cami de ca n vives',
    'cami des cingle': 'cami dels cingles',
    'espanya aparcament de motos': 'espanya',
    'juli ramis': 'pintor juli ramis',
    'joan marques arbona': 'joan marques i arbona',
    'victoria 11 de maig': 'victoria de l 11 de maig',
    'es traves': 'passeig es traves',
    'rentadores': 'ses rentadores',
    'es mercat': 'mercat',
    'l ofre': 'ofre',
}

def match_street(text):
    # Portals in the street field do not participate in street-name matching.
    text = re.sub(r'[, ]+\s*\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?\.?$', '', text.strip(), flags=re.I)
    key = street_key(text)
    return STREET_ALIASES.get(key, key)

def approximate_street(key, centres):
    return geom([centres[key][1]]) if key in centres else None

def day(text):
    for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%d/%m/%y'):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError('data')

def clock(d, hours, minutes=0):
    return datetime.combine(d, time(), TZ) + timedelta(hours=hours, minutes=minutes)

def expired_conditional_window(note, start, now):
    # Exact three-day windows used by the source for some film shoots.
    match = re.search(r'\bentre el (\d{1,2}) (\d{1,2}) i (\d{1,2}) de ([a-z]+)\b', normalize(note))
    if not match:
        return False
    first = day(start)
    a,b,c = map(int, match.groups()[:3])
    months = 'gener febrer marc abril maig juny juliol agost setembre octubre novembre desembre'.split()
    if match[4] != months[first.month-1] or not a == first.day < b < c:
        return False
    return clock(first.replace(day=c),24) <= now

DAILY_HOURS = re.compile(r'(?:de\s*)?(\d{1,2})(?:[:.,](\d{2}))?\s*h?\s*(?:a|[-–])\s*(\d{1,2})(?:[:.,](\d{2}))?\s*(?:h|hores|horas)?')
ALL_DAY_HOURS = ('tot el dia', '24 hores', '24 horas', '24h', '24 h', '24')
UNSPECIFIED_HOURS = ('', 'no indicat', 'no indicado', 'sense horari', 'sin horario', 'no consta')
DATE_ONLY = re.compile(r'\d{4}-\d{2}-\d{2}')

def daily_minutes(match):
    a, b, c, e = [int(x or 0) for x in match.groups()]
    lo, hi = a*60+b, c*60+e
    if a > 23 or c > 24 or b > 59 or e > 59 or hi <= lo or hi > 1440:
        raise ValueError('horari')
    return lo, hi

def open_works_timing(start, hours, duration):
    # Do not infer an open end from a blank or ambiguous duration.
    if not re.fullmatch(r'(?:(?:fins|hasta)(?: a)?(?: la| el)? )?(?:fi|final|fin)(?: d| de)? (?:obres|obras)', normalize(duration)):
        return None
    first = day(start)
    if normalize(hours) in ALL_DAY_HOURS + UNSPECIFIED_HOURS:
        lo, hi = 0, 1440
    elif daily := DAILY_HOURS.fullmatch(hours.lower()):
        lo, hi = daily_minutes(daily)
    else:
        raise ValueError('horari')
    return [[clock(first,lo//60,lo%60).isoformat(timespec='minutes'),None]], ([lo,hi] if (lo,hi)!=(0,1440) else None)

def half_month_duration(duration):
    return re.fullmatch(r'(\d+)\s+(?:1\s*/\s*2|½)\s*(?:mes|mesos|meses)', duration.strip().lower())

def duration_from_observations(duration, note):
    # A bare number is only interpreted if the same number is explicitly
    # followed by a day unit in the official observations. Preserve raw fields.
    number = duration.strip()
    if re.fullmatch(r'\d+', number) and re.search(r'\b'+re.escape(number)+r'\s+(?:dia|dies|dias)\b', normalize(note)):
        return number+' dies'
    return duration

def timing(start, hours, duration):
    first = day(start)
    h, length = hours.lower(), normalize(duration)
    span = re.fullmatch(r'(\d{1,2})(?:[:.,](\d{2}))?\s+del\s+(\d{1,2})\s+a\s+(\d{1,2})(?:[:.,](\d{2}))?\s+del\s+(\d{1,2})', h)
    if span:
        a,b,from_day,c,e,to_day = (int(x or 0) for x in span.groups())
        finish = first.replace(day=to_day)
        begin, end = clock(first,a,b), clock(finish,c,e)
        if from_day != first.day or max(a,c)>23 or max(b,e)>59 or not begin < end:
            raise ValueError('horari')
        return [[begin.isoformat(timespec='minutes'),end.isoformat(timespec='minutes')]]
    daily = DAILY_HOURS.fullmatch(h)
    opened = re.fullmatch(r'(\d{1,2})[:.,](\d{2})', h)
    hourly = re.fullmatch(r'(\d{1,2})\s*(?:hores?|horas?)', length)
    if daily:
        lo, hi = daily_minutes(daily)
    elif normalize(h) in ALL_DAY_HOURS + UNSPECIFIED_HOURS:
        lo, hi = 0, 1440
    elif opened and hourly:
        a,b = map(int, opened.groups())
        lo, hi = a*60+b, a*60+b+int(hourly[1])*60
        if a > 23 or b > 59 or hi > 1440 or hi <= lo:
            raise ValueError('horari')
    else:
        raise ValueError('horari')
    explicit = re.fullmatch(r'(?:fins(?: a)?(?: dia)?\s+)?(\d{1,2}/\d{1,2}/\d{2,4})', duration.lower())
    days = re.fullmatch(r'(\d+)\s*(?:dia|dies|dias)', length)
    months = re.fullmatch(r'(\d+)\s*(?:mes|mesos|meses)', length)
    half_months = half_month_duration(duration)
    named = re.fullmatch(r"fins(?: a)?(?: dia)?(?: l)? (\d{1,2})(?: de)? ([a-z]+)",length)
    month_names = 'gener febrer marc abril maig juny juliol agost setembre octubre novembre desembre'.split()
    if explicit:
        last = day(explicit[1])
    elif named and named[2] in month_names:
        month = month_names.index(named[2])+1
        last = date(first.year + (month<first.month),month,int(named[1]))
    elif length in ('1 demati','1 mati','1 matinal','1 tarde','1 horabaixa'):
        if lo == 0 and hi == 1440:
            raise ValueError('horari')
        last = first
    elif days:
        last = first + timedelta(days=int(days[1])-1)
    elif months or half_months:
        year, month = divmod(first.year*12+first.month-1+int((months or half_months)[1]),12)
        month += 1
        last = date(year,month,min(first.day,calendar.monthrange(year,month)[1])) - timedelta(days=1)
        # A half-month in the source is not an explicit end date. Use 15 days
        # as a display estimate, while continuing to remove cancelled source rows.
        if half_months:
            last += timedelta(days=15)
    elif hourly and hi-lo == int(hourly[1])*60 or length == 'tot el dia' and hi-lo == 1440:
        last = first
    else:
        raise ValueError('data de fi')
    if not 0 <= (last-first).days <= 730:
        raise ValueError('durada')
    def at(d, minute):
        return clock(d, minute//60, minute%60).isoformat(timespec='minutes')
    if (lo,hi) == (0,1440):
        return [[at(first,lo),at(last,hi)]]
    return [[at(first+timedelta(days=i),lo),at(first+timedelta(days=i),hi)] for i in range((last-first).days+1)]

def geom(coords):
    if not isinstance(coords,list) or not 1 <= len(coords) <= 400:
        raise ValueError('ubicació')
    for p in coords:
        if not isinstance(p,list) or len(p)!=2 or any(type(n) not in (int,float) for n in p) or not (39.735 <= p[0] <= 39.831 and 2.645 <= p[1] <= 2.775):
            raise ValueError('ubicació')
    return coords

def route(graph, first, last):
    todo = deque([first])
    prev = {first: None}
    while todo:
        n = todo.popleft()
        if n == last:
            nodes = []
            while n is not None:
                nodes.append(n)
                n = prev[n]
            return [list(map(float,node.split(','))) for node in reversed(nodes)]
        for neighbour in graph.get(n, []):
            if neighbour not in prev:
                prev[neighbour] = n
                todo.append(neighbour)
    raise ValueError('tram sense connexió')

def locate(street, a, b, streets, addresses):
    key = match_street(street)
    graph = streets.get(key, {})
    if not graph:
        raise ValueError('carrer sense coincidència')
    def point(label):
        if re.fullmatch(r'\d+[a-z]?',label.strip().lower()):
            matches = addresses.get(key, {}).get(label.strip().lower(), [])
            if len(matches) == 1:
                return matches[0]
        raise ValueError('portal o referència sense confirmar')
    if a == b and a:
        return geom([point(a)])
    ga, gb = streets.get(street_key(a),{}), streets.get(street_key(b),{})
    sa, sb = set(graph) & set(ga), set(graph) & set(gb)
    def nearby_junction(points):
        positions = [list(map(float,p.split(','))) for p in points]
        return bool(positions) and all(sum((x-y)**2 for x,y in zip(p,q)) <= 0.00020**2 for p in positions for q in positions)
    if not sa & sb and nearby_junction(sa) and nearby_junction(sb):
        paths = [route(graph,x,y) for x in sorted(sa) for y in sorted(sb)]
        return geom(min(paths,key=lambda path:sum(sum((a-b)**2 for a,b in zip(p,q))**.5 for p,q in zip(path,path[1:]))))
    raise ValueError('extrems del tram sense confirmar')

def categories(icon, notes):
    flags = {'tancament carrer png':['closure'], 'reserva estacionament png':['parking'],
             'reserva d estacionament png':['parking'], 'tancament reserva png':['closure','parking']}
    if icon in flags:
        return flags[icon]
    if icon != 'altres png':
        raise ValueError('tipus desconegut')
    if re.search(r'\b(?:ocupacio|ocupacion|estretament|estrechamiento|ovp)\b', notes):
        return ['occupation']
    if re.search(r'\b(?:obres|obras|bastida|bastides|bastiment|bastiments|andamio)\b', notes):
        return ['works']
    return ['other']

def load(name):
    return json.loads((ROOT/name).read_text())

def save(name, obj):
    (ROOT/name).write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':'))+'\n')

def convert(raw, catalogue, overrides, now, centres=None):
    parser = Table()
    parser.feed(raw)
    parser.close()
    # The source is a complete snapshot. A correction only applies to a row
    # present in this snapshot, and a complete header-only table clears the map.
    rows = parser.source_rows()
    notices, review, seen = [], [], set()
    centres = centres or {}
    for street, a, b, icon, note, start, hours, duration in rows:
        # Include observations in the fingerprint so a changed restriction invalidates older corrections.
        fields = [street,a,b,icon,note,start,hours,duration]
        key = hashlib.sha256(json.dumps(fields,ensure_ascii=False).encode()).hexdigest()[:16]
        if key in seen:
            continue
        seen.add(key)
        override = overrides.get(key, {})
        if override.get('hidden'):
            continue
        record = dict(id=key, street=street, from_=a, to=b, date=start, hours=hours, duration=duration,
                      sourceType=icon, sourceObservations=note, observations=override.get('observations', note))
        for field in ('title','description'):
            if override.get(field):
                record[field] = override[field]
        forced = override.get('forced') is True
        errors = []
        intervals = []
        daily_window = None
        date_only_start = date_only_end = False
        try:
            if not override.get('start') and re.search(r'\b(?:nomes sera un dia|forma intermitent|forma intermitente)\b',normalize(note)):
                if expired_conditional_window(note,start,now):
                    continue
                raise ValueError('vigència intermitent o condicional')
            if 'start' in override or 'end' in override:
                start_value = override['start']
                finish = override['end']
                begin, end = correction_interval(start_value, finish)
                date_only_start = bool(DATE_ONLY.fullmatch(start_value))
                date_only_end = finish is not None and bool(DATE_ONLY.fullmatch(finish))
                intervals = [[begin.isoformat(),end.isoformat() if end is not None else None]]
            else:
                open_works = open_works_timing(start,hours,duration)
                if open_works:
                    intervals, daily_window = open_works
                else:
                    intervals = timing(start,hours,duration_from_observations(duration,note))
                if normalize(hours) in UNSPECIFIED_HOURS:
                    date_only_start = True
                    date_only_end = intervals[-1][1] is not None
        except (ValueError, KeyError, OverflowError) as err:
            errors.append('Vigència: '+str(err))
        if intervals and intervals[-1][1] is not None and datetime.fromisoformat(intervals[-1][1]) <= now:
            continue
        try:
            tags = override.get('types') or categories(normalize(icon),normalize(note))
            if not isinstance(tags,list) or not set(tags) <= {'closure','parking','works','occupation','other'}:
                raise ValueError('tipus de correcció')
        except ValueError as err:
            tags = ['other']
            errors.append('Tipus: '+str(err))
        coords = None
        approximate = False
        try:
            coords = geom(override['geometry']) if 'geometry' in override else locate(street,a,b,catalogue['nodes'],catalogue['addresses'])
        except ValueError as err:
            if 'geometry' not in override:
                coords = approximate_street(match_street(street),centres)
                approximate = coords is not None
            errors.append('Ubicació: '+str(err))
        if errors:
            review.append(dict(record, errors=errors, publishedApproximately=bool(coords and approximate and len(errors)==1), forced=forced))
        if forced or coords and (not errors or approximate and len(errors)==1):
            match = centres.get(match_street(street))
            notice = dict(record, types=tags, geometry=coords, intervals=intervals, approximate=approximate, matchedStreet=match[0] if match else street)
            if forced:
                notice['forced'] = True
                notice['uncertainTiming'] = not bool(intervals)
                notice['unlocated'] = not bool(coords)
                notice['uncertainType'] = any(e.startswith('Tipus:') for e in errors)
            if 'start' not in override and intervals and (half_month_duration(duration) or duration_from_observations(duration,note) != duration):
                notice['estimatedEnd'] = True
            if daily_window is not None:
                notice['dailyWindow'] = daily_window
            if date_only_start:
                notice['dateOnlyStart'] = True
            if date_only_end:
                notice['dateOnlyEnd'] = True
            notices.append(notice)
    return notices, review

def correction_time(value):
    result = datetime.fromisoformat(value)
    if not result.tzinfo:
        local = result.replace(tzinfo=TZ)
        other = local.replace(fold=1)
        if local.utcoffset() != other.utcoffset():
            raise ValueError('Hora de canvi d’hora: afegeix el fus explícit, +01:00 o +02:00')
        result = local
    return result

def correction_interval(start, end):
    begin = correction_time(start)
    finish = (clock(date.fromisoformat(end),24) if DATE_ONLY.fullmatch(end)
              else correction_time(end)) if end is not None else None
    if finish is not None and finish.timestamp() <= begin.timestamp():
        raise ValueError('La fi ha de ser posterior a l’inici')
    return begin, finish

def apply_manual_correction(raw, overrides, env):
    action = env.get('MOBILITY_ACTION', '')
    if action in ('', 'actualizar'):
        return False
    key = env.get('MOBILITY_ID', '').strip()
    if not re.fullmatch(r'[a-f0-9]{16}', key):
        raise ValueError('ID d’avís incorrecte')
    parser = Table()
    parser.feed(raw)
    parser.close()
    ids = {hashlib.sha256(json.dumps(row,ensure_ascii=False).encode()).hexdigest()[:16]
           for row in parser.source_rows()}
    if key not in ids and action != 'restaurar':
        raise ValueError('L’avís ja no consta a la font oficial')
    if action == 'restaurar':
        return overrides.pop(key, None) is not None
    entry = dict(overrides.get(key, {}))
    if action == 'ocultar':
        entry['hidden'] = True
    elif action == 'forzar':
        entry.pop('hidden', None)
        entry['forced'] = True
    elif action == 'desforzar':
        entry.pop('forced', None)
    elif action == 'editar':
        entry.pop('hidden', None)
        geometry = env.get('MOBILITY_GEOMETRY', '').strip()
        coordinates = [p.strip() for p in geometry.split(';')] if geometry else []
        if coordinates:
            points = [[float(n.strip()) for n in point.split(',')] for point in coordinates]
            entry['geometry'] = geom(points)
        kinds = env.get('MOBILITY_TYPE', '').strip()
        if kinds:
            types = [k.strip() for k in kinds.split(',')]
            if not set(types) <= {'closure','parking','works','occupation','other'}:
                raise ValueError('Tipus incorrecte')
            entry['types'] = sorted(set(types),key=types.index)
        for field,limit in [('title',100),('description',450),('observations',1000)]:
            value = env.get('MOBILITY_'+field.upper(), '').strip()
            if value == '-':
                entry.pop(field, None)
            elif value:
                if len(value) > limit or any(ord(c)<32 for c in value):
                    raise ValueError('Text massa llarg o no vàlid')
                entry[field] = value
        start,end = (env.get('MOBILITY_'+f,'').strip() for f in ('START','END'))
        if start or end:
            if not start:
                raise ValueError('Cal indicar l’inici de la vigència')
            finish = None if end in ('','sin-fecha') else end
            a,b = correction_interval(start,finish)
            entry.update(start=start if DATE_ONLY.fullmatch(start) else a.isoformat(),
                         end=None if b is None else (finish if DATE_ONLY.fullmatch(finish) else b.isoformat()))
        if not entry and key not in overrides:
            raise ValueError('No s’ha indicat cap canvi')
    else:
        raise ValueError('Operació desconeguda')
    overrides[key] = entry
    return True

def apply_manual_batch(raw, overrides, encoded):
    changes = json.loads(encoded)
    if not isinstance(changes, list) or not 1 <= len(changes) <= 20:
        raise ValueError('Lot de correccions no vàlid')
    staged = dict(overrides)
    keys = {'notice_id':'ID','action':'ACTION','geometry':'GEOMETRY','title':'TITLE',
            'description':'DESCRIPTION','observations':'OBSERVATIONS','notice_type':'TYPE',
            'start':'START','end':'END'}
    for change in changes:
        if not isinstance(change, dict) or set(change) - set(keys) or change.get('action') not in ('editar','ocultar','restaurar','forzar','desforzar') or any(not isinstance(v,str) for v in change.values()):
            raise ValueError('Correcció no vàlida')
        apply_manual_correction(raw, staged, {'MOBILITY_'+keys[k]:v for k,v in change.items()})
    overrides.clear()
    overrides.update(staged)
    return True

def main():
    if len(sys.argv) > 1:
        binary = Path(sys.argv[1]).read_bytes()
    else:
        request = Request(SOURCE,headers={'User-Agent':'SollerAra-Mobilitat/1.0 (+https://soller-ara.github.io/soller-ara/mapa/; infosollerara@gmail.com)'})
        with urlopen(request,timeout=30) as response:
            binary = response.read(512_001)
    if len(binary) > 512_000:
        raise ValueError('Resposta massa gran')
    try:
        html = binary.decode('utf-8')
    except UnicodeDecodeError:
        html = binary.decode('cp1252')
    now = datetime.now(timezone.utc)
    overrides = load('corrections.json')
    changed = (apply_manual_batch(html,overrides,os.environ['MOBILITY_BATCH'])
               if os.environ.get('MOBILITY_BATCH') else apply_manual_correction(html,overrides,os.environ))
    catalog = load('streets.json')
    centres = {street_key(name): (name,point) for name,point in load('street-index.json')}
    items, pending = convert(html,catalog,overrides,now,centres)
    save('notices.json',dict(checkedAt=now.isoformat(timespec='seconds'),items=items,pending=len(pending)))
    save('review.json',pending)
    if changed:
        save('corrections.json',overrides)
    print(f'{len(items)} avisos publicables · {len(pending)} pendents de revisar')
    if summary_path := os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(summary_path,'a') as summary:
            print(f'### Mobilitat de Sóller\n{len(items)} avisos publicables · {len(pending)} pendents de revisar. [Llista de revisió](https://github.com/soller-ara/soller-ara/blob/main/mapa/review.json)',file=summary)

if __name__ == '__main__':
    main()
