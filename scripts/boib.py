"""Read the Catalan BOIB index and individual public-interest headings only."""
import re
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

HOST = "https://www.caib.es"
FEED = HOST + "/eboibfront/indexrss.do?lang=ca"
LOCAL = re.compile(r"\b(?:soller|fornalutx|deia)\b")
COUNCIL = re.compile(r"^ajuntament (?:de |d')?(soller|fornalutx|deia)$")
TOPIC = re.compile(
    r"\b(?:convocatori[ae]s?|bors[ae]s? de (?:treball|feina)|oposicions?|oferta (?:publica|d'ocupacio)"
    r"|subvencions?|ajuts?|ajudes?|beques|obres|infraestructures?|ordenanc[ae]s?|reglaments?"
    r"|urbanisti\w*|planejament|pla (?:general|especial|parcial|territorial)|normes subsidiaries"
    r"|medi ambient|ambiental\w*|licitacio|contractacio|informacio publica|exposicio publica"
    r"|pressupost\w*|serveis publics|mobilitat|transit|transport public)\b"
)
PRIVATE = re.compile(
    r"\b(?:notific\w*|sancio\w*|infraccio\w*|disciplin\w*|mult[ae]s?|embarg\w*|deutor\w*|recaptacio"
    r"|personal funcionari de carrera nomenat|nomenament\w*|cessament\w*|designacio\w*|adjudicaci\w*"
    r"|beneficiari\w*|aspirants?|admes\w*|exclos\w*|llista\w*|relacio (?:de |d')?(?:persones|bens)"
    r"|interessat\w*|particulars?|titulars?|propietari\w*|expropiaci\w*|matricul\w*|cadastre|cadastral\w*"
    r"|dni|nie|nif|passaport|domicili\w*|telefon\w*|senyor\w*|sr[as]?|sres|don|dona|denunci\w*"
    r"|promog\w*|sol[·.]?licitad\w*|a favor de|instancia de|expedient individual|menor[s]? d'edat)\b"
    r"|\b(?:persona fisica|contra el|contra la|concessio directa|dades personals|identitat|expedient de disciplina|hereters|denominat|representat|a peticio|resolucio individual|padr[oó] fiscal|sancionador)\b"
    r"|[@*]|\d{6,}|(?:\d[\s.-]*){9}"
)


def fold(text):
    text = text.casefold().replace("’", "'")
    return "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))


def headline(agency, title):
    org, key = fold(agency), fold(title)
    council = COUNCIL.fullmatch(org)
    if not council and not LOCAL.search(fold(re.sub(r"\bdeia\b", "", title))):
        return None
    if not 12 <= len(title) <= 500 or any(len(word) > 27 for word in title.split()) or PRIVATE.search(key) or not TOPIC.search(key):
        return None
    if re.search(r"\b(?:en|na|el senyor|la senyora|a|de|per) [A-ZÀ-Ü][a-zà-ÿ]+ [A-ZÀ-Ü][a-zà-ÿ]+\b", title):
        return None
    if re.search(r"\b(?:[A-ZÀ-Ü][a-zà-ÿ]+ ){2,}[A-ZÀ-Ü][a-zà-ÿ]+\b", title):
        return None
    if council and not re.search(r"\b" + council[1] + r"\b", key):
        return f"{agency.title().replace(' De ', ' de ')} · {title}"
    return title


class Section(HTMLParser):
    def __init__(self, year, number, issue_url=None):
        super().__init__()
        self.prefix = f"/eboibfront/pdf/ca/{year}/{number}/"
        self.eli = re.compile(re.escape(HOST) + rf"/eboibfront/eli/[\w.-]+/[\w.-]+/{year}/[\w/().-]+/dof/cat/pdf")
        self.html = re.compile(re.escape(issue_url) + r"/[0-9]+/[a-zA-Z0-9_-]+") if issue_url else None
        self.pending_pdf = None
        self.agency = self.title = ""
        self.field = None
        self.found = {}
        self.documents = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = (attrs.get("class") or "").split()
        if tag in ("p", "h3", "ul"):
            self.pending_pdf = None
        if tag == "h3":
            self.agency = self.title = ""
            self.field = "agency" if "organisme" in classes else None
        elif tag == "p" and "registre" not in classes:
            self.title = ""
            self.field = "title"
        elif tag == "a" and ("pdf" in classes or attrs.get("aria-label") == "Exportar a PDF"):
            url = urljoin(HOST, attrs.get("href") or "")
            self.pending_pdf = None
            official = re.fullmatch(re.escape(HOST + self.prefix) + r"\d+", url) or self.eli.fullmatch(url)
            if official and self.agency and self.title and "/../" not in url:
                self.documents += 1
                title = headline(self.agency, self.title)
                if title:
                    self.found[url] = title
                    self.pending_pdf = url
            self.title = ""
        elif tag == "a" and self.pending_pdf and ("html" in classes or attrs.get("aria-label") == "Exportar a HTML"):
            # Prefer the same notice's reading page. The PDF endpoint can return
            # an HTML error with HTTP 200. Keep the PDF if no safe alternative exists.
            url = urljoin(HOST, attrs.get("href") or "")
            pdf, self.pending_pdf = self.pending_pdf, None
            if (self.html and self.html.fullmatch(url)) or (
                self.eli.fullmatch(pdf) and url == pdf.removesuffix("/pdf") + "/html"
            ):
                self.found[url] = self.found.pop(pdf)

    def handle_data(self, data):
        if self.field:
            setattr(self, self.field, getattr(self, self.field) + data)

    def handle_endtag(self, tag):
        if tag == "ul":
            self.pending_pdf = None
        if self.field and tag in ("p", "h3"):
            setattr(self, self.field, " ".join(getattr(self, self.field).split()))
            self.field = None


def collect(done, agent, read=None, now=None):
    now = now or datetime.now(timezone.utc)
    deadline = time.monotonic() + 28

    def download(url):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("BOIB: temps de consulta exhaurit")
        with urlopen(Request(url, headers={"User-Agent": agent}), timeout=min(8, remaining)) as response:
            if not response.url.startswith(HOST + "/eboibfront/"):
                raise ValueError("BOIB: redirecció inesperada")
            data = response.read(4_000_001)
            if len(data) > 4_000_000:
                raise ValueError("BOIB: resposta massa gran")
            return data

    read = read or download
    issues = {}
    for item in ET.fromstring(read(FEED)).findall(".//item"):
        link = item.findtext("link", "").strip()
        match = re.fullmatch(re.escape(HOST) + r"/eboibfront/ca/(\d{4})/\d+", link)
        issue = re.search(r"(\d+)\s*/\s*(\d{4})", item.findtext("title", ""))
        if not match or not issue or issue[2] != match[1]:
            continue
        stamp = parsedate_to_datetime(item.findtext("pubDate", ""))
        if stamp.tzinfo and stamp.year == int(match[1]) and timedelta(0) <= now - stamp <= timedelta(days=7):
            issues[link] = (stamp, issue[1])
    if not issues:
        raise ValueError("BOIB: cap butlletí recent amb data vàlida")
    checked = set(done).intersection(issues)
    pending = issues.keys() - checked
    if not pending:
        return [], sorted(checked)
    # One issue per run. A failed section leaves this issue pending for retry.
    link = max(pending, key=issues.get)
    stamp, number = issues[link]
    page = read(link).decode("utf-8")
    path = re.escape(urlsplit(link).path)
    sections = sorted(set(re.findall(r"""href=["'](""" + path + r"""/seccio-[\w-]+/\d+)["']""", page)))
    if not 1 <= len(sections) <= 8:
        raise ValueError("BOIB: índex de seccions inesperat")
    results = {}
    for section in sections:
        parser = Section(stamp.year, number, link)
        parser.feed(read(HOST + section).decode("utf-8"))
        parser.close()
        if not parser.documents:
            raise ValueError("BOIB: secció sense documents verificables")
        results.update(parser.found)
    checked.add(link)
    return [(title, url, stamp.isoformat()) for url, title in results.items()], sorted(checked)
