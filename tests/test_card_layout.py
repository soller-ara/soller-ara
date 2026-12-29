import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from PIL import Image, ImageDraw
from scripts import prepare_collected_social as cards


class CardTests(unittest.TestCase):
    def test_publisher_names(self):
        draw = ImageDraw.Draw(Image.new("RGB", (1080, 1350)))
        sources = json.loads((cards.ROOT / "sources.json").read_text(encoding="utf-8"))
        for source in sources["sources"]:
            name = " ".join(source["name"].split())
            font, lines, step = cards.fit_block(draw, name, 916, 264, 96, 42)
            self.assertEqual(" ".join(lines), name)
            self.assertLessEqual(len(lines) * step, 264)
            self.assertTrue(all(draw.textlength(line, font=font) <= 916 for line in lines))

    def test_card_categories(self):
        with TemporaryDirectory() as directory, patch.object(cards, "CARD_DIR", Path(directory)):
            for kind in [*cards.CATEGORY_CARD_STYLES, "boib-soller"]:
                post = dict(id=kind, source_id=kind, category=kind, source="Ajuntament de Deià",
                            title="Biblioteca municipal " + "X"*200, published_at="2026-12-29T23:30:00Z")
                self.assertEqual(cards.generate_card(post), f"{cards.IMAGE_BASE}/{kind}.jpg")
                with Image.open(Path(directory) / f"{kind}.jpg") as image:
                    self.assertEqual(image.size, (1080, 1350))
                    self.assertEqual(image.format, "JPEG")
