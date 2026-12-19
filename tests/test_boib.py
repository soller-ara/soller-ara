import unittest
from datetime import datetime, timezone
from scripts.boib import collect, headline, HOST, FEED


class BoibTests(unittest.TestCase):
    def test_local_public_headings_only(self):
        for town in ["Sóller", "Deià", "Fornalutx"]:
            self.assertIn(town, headline("Ajuntament de " + town, "Aprovació del pressupost municipal"))
        self.assertTrue(headline("Consell de Mallorca", "Licitació de les obres al Port de Sóller"))
        for title in ["Subvencions de Palma", "Obres al Casal Solleric", "Notificació de sanció a Sóller",
                      "Llista d'admesos a la convocatòria a Sóller", "Ajuts de Sóller DNI 12345678X",
                      "Convocatòria de Sóller a favor de Joan Font", "Obres de Sóller 600 123 456"]:
            self.assertIsNone(headline("Consell de Mallorca", title))

    def test_eli_and_untrusted_urls(self):
        from scripts.boib import Section
        parser = Section(2026, "155")
        url = HOST + "/eboibfront/eli/es-ib-03070060/pre/2026/12/03/(3)/dof/cat/pdf"
        parser.feed('<h3 class="organisme">Ajuntament de Deià</h3>')
        for link in [url.replace("www.caib.es", "example.org"), url]:
            parser.feed(f'<p>Modificació del pressupost municipal</p><a aria-label="Exportar a PDF" href="{link}">PDF</a>')
        self.assertEqual(list(parser.found), [url])

    def test_original_date_individual_link_and_cache(self):
        now = datetime(2026, 12, 4, tzinfo=timezone.utc)
        path = "/eboibfront/ca/2026/12369"
        section = path + "/seccio-ii-autoritats/473"
        pdf = "/eboibfront/pdf/ca/2026/155/1234531"
        pages = {
            FEED: f"<rss><channel><item><title>BOIB Núm 155/2026</title><link>{HOST}{path}</link>"
                  "<pubDate>Thu, 03 Dec 2026 07:30:00 GMT</pubDate></item></channel></rss>",
            HOST + path: f'<a href="{section}">II</a>',
            HOST + section: '<h3 class="organisme"><strong>AJUNTAMENT DE SÓLLER</strong></h3>'
                            '<p>Convocatòria de la borsa de treball</p><p class="registre">123</p>'
                            f'<a class="pdf" href="{pdf}">PDF</a>'
                            '<p>Obres al port</p><a class="pdf" href="https://invalid.example/doc">PDF</a>'
        }
        def read(url):
            return pages[url].encode()
        entries, checked = collect([], "", read, now)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0][1:], (HOST + pdf, "2026-12-03T07:30:00+00:00"))
        del pages[HOST + path]
        self.assertEqual(collect(checked, "", read, now), ([], checked))
        with self.assertRaises(ValueError):
            collect([], "", read, datetime(2026, 12, 1, tzinfo=timezone.utc))

    def test_same_notice_html_preferred_without_crossing_issue_or_document(self):
        from scripts.boib import Section
        issue = HOST + "/eboibfront/ca/2026/12376"
        pdf = HOST + "/eboibfront/pdf/ca/2026/162/1232376"
        page = issue + "/721920/informacio-publica-sobre-la-concessio-per-a-l-apro"
        heading = '<h3 class="organisme">Ajuntament de Fornalutx</h3><p>Informació pública sobre les obres</p>'
        start = heading + f'<ul class="documents"><li><a class="pdf" href="{pdf}">PDF</a></li>'
        for link, expected in [
            (page, page), (page.replace(HOST, ""), page),
            (page.replace(HOST, "https://example.org"), pdf),
            (page.replace("/12376/", "/12375/"), pdf),
            (page + "?redirect=1", pdf), ("javascript:void(0)", pdf),
        ]:
            with self.subTest(link=link):
                parser = Section(2026, "162", issue)
                parser.feed(start + f'<li><a rel="bookmark" aria-label="Exportar a HTML" href="{link}">HTML</a></li></ul>')
                self.assertEqual(list(parser.found), [expected])
                self.assertEqual(parser.documents, 1)
        parser = Section(2026, "162", issue)
        parser.feed(start + f'</ul><p>Un altre anunci</p><a class="html" href="{page}">HTML</a>')
        self.assertEqual(list(parser.found), [pdf])

    def test_collection_retains_posts_after_failure_and_deduplicates(self):
        import json
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        from scripts import update_sources as app
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = {"id": "boib-soller", "name": "BOIB", "type": "boib", "max_age_days": 60}
            (root / "sources.json").write_text(json.dumps({"sources": [src]}))
            row = ("Obres a Sóller", HOST + "/eboibfront/pdf/ca/2026/155/1234531",
                   datetime.now(timezone.utc).isoformat())
            with patch.multiple(app, SOURCES_FILE=root / "sources.json", OUTPUT_FILE=root / "posts.json",
                                JS_OUTPUT_FILE=root / "posts.js", MANUAL_POSTS_FILE=root / "manual.json",
                                MODERATION_FILE=root / "moderation.json", WATCH_ARCHIVE_FILE=root / "watch.json",
                                FREENEWSAPI_STATE_FILE=root / "api.json"), \
                 patch.object(app, "fetch_optional_meta_social_sources", return_value=([], [], [])), \
                 patch("scripts.boib.collect", side_effect=[([row, row], ["issue"]), TimeoutError("test")]) as read:
                for ok in (True, False):
                    app.main()
                    result = json.loads(app.OUTPUT_FILE.read_text())
                    self.assertEqual(len(result["posts"]), 1)
                    self.assertEqual(result["source_status"][0]["ok"], ok)
                    self.assertEqual(result["source_status"][0]["checked_issues"], ["issue"])
                read.assert_called_with(["issue"], app.USER_AGENT)
