import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from update_sources import supplement_posts, same_supplement_story
from update_mobility import match_street


class LocalSupplements(unittest.TestCase):
    def test_only_new_original_links(self):
        source = dict(allowed_host="example.org", collect_from="2026-12-26T17:00:00+00:00")
        story = dict(title="Notícia de Sóller", url="https://example.org/news",
                     published_at="2026-12-27T09:00:00+01:00")
        candidates = [dict(story, published_at=None), dict(story, published_at="2026-12-22T11:00:00Z"),
                      dict(story, url="https://example.org.other.org/page"), story, story]
        self.assertEqual(supplement_posts(source, candidates, []), [story])
        self.assertEqual(supplement_posts(source, candidates, [story]), [])

    def test_bilingual(self):
        self.assertTrue(same_supplement_story(
            "El Consell premia les millors fotografies de la Serra de Tramuntana",
            "El Consell premia las mejores fotografías de la Serra de Tramuntana"))
        self.assertFalse(same_supplement_story("El Tren de Sóller", "Obres a Sóller"))

    def test_passeig(self):
        self.assertEqual(match_street("Passeig de sa Platja"), match_street("Passeig de la Platja"))
        self.assertNotEqual(match_street("Passeig de sa Platja"), match_street("Carrera de la Platja"))
