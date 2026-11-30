"""Build the local street index from OSM XML extracts, without a geocoding service."""
import json
import sys
from collections import defaultdict
import xml.etree.ElementTree as ET
from update_mobility import ROOT, street_key

points, ways, names = {}, {}, {}
addresses = defaultdict(lambda: defaultdict(set))
graphs = defaultdict(lambda: defaultdict(set))
for path in sys.argv[1:]:
    for _, e in ET.iterparse(path,events=('end',)):
        if e.tag == 'node':
            p = tuple(round(float(e.get(k)),6) for k in ('lat','lon'))
            points[e.get('id')] = p
            # Only use mapped entrances/points; polygon centroids are not door locations.
            tags = {t.get('k'):t.get('v') for t in e.findall('tag')}
            if tags.get('addr:street') and tags.get('addr:housenumber'):
                addresses[street_key(tags['addr:street'])][tags['addr:housenumber'].lower()].add(p)
        elif e.tag == 'way':
            tags = {t.get('k'):t.get('v') for t in e.findall('tag')}
            if tags.get('highway') and tags.get('name'):
                ways[e.get('id')] = tags['name'],[n.get('ref') for n in e.findall('nd')]
        if e.tag in ('node','way','relation'):
            e.clear()
if not ways:
    sys.exit('No OSM roads found')
def key(p): return ','.join(map(str,p))
for name, refs in ways.values():
    k = street_key(name)
    names[k] = min(name,names.get(k,name))
    for a,b in zip(refs,refs[1:]):
        if a in points and b in points:
            x,y = key(points[a]),key(points[b])
            graphs[k][x].add(y)
            graphs[k][y].add(x)
def write(name, value):
    (ROOT/name).write_text(json.dumps(value,ensure_ascii=False,separators=(',',':'),sort_keys=True)+'\n')
write('streets.json',dict(nodes={k:{n:sorted(v) for n,v in g.items()} for k,g in graphs.items()},
    addresses={k:{n:sorted(v) for n,v in nums.items()} for k,nums in addresses.items()}))
index=[]
for k,g in graphs.items():
    coords = [tuple(map(float,n.split(','))) for n in g]
    center = [sum(p[i] for p in coords)/len(coords) for i in (0,1)]
    index.append([names[k],list(min(coords,key=lambda p:sum((p[i]-center[i])**2 for i in (0,1))))])
write('street-index.json',sorted(index))
