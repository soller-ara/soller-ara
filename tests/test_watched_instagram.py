import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import publish_collected_social as publish
from scripts.publication_state import social_was_published
from scripts.watched_instagram import update_watch_archive


class WatchedInstagramTests(unittest.TestCase):
    def test_baseline_replay_dedup_and_archive_retention(self):
        with TemporaryDirectory() as directory:
            archive = Path(directory) / "archive.json"
            snapshot = Path(directory) / "snapshot.json"
            now = datetime.now(timezone.utc)
            def row(key, stamp, handle="local"):
                return {"url": f"https://www.instagram.com/reel/{key}/", "handle": handle,
                        "stamp": int(stamp.timestamp()*1000), "label": "Cuenta local", "brief": "Concert"}
            def apply(rows, when, existing=(), handles=("local",)):
                snapshot.write_text(json.dumps({"posts": rows, "handles": handles}))
                return update_watch_archive(archive, snapshot, existing, [], [], when,
                                            lambda label, brief: (label, "culture"))
            past = row("Past", now - timedelta(minutes=10))
            self.assertEqual(apply([past], now), [])
            then = now + timedelta(hours=1)
            rows = [past, row("New", then), row("Same", then), row("New", then), row("Own", then, "soller.ara")]
            result = apply(rows, then, [{"original_url": "https://instagram.com/p/Same/?igsh=abc"}])
            self.assertEqual(len(result), 1)
            self.assertEqual(result[0]["url"], rows[1]["url"])
            self.assertEqual(result[0]["collected_at"], then.isoformat())
            self.assertEqual(result[0]["rights_status"], "platform_embed")
            self.assertFalse(result[0]["image_allowed"])
            self.assertTrue(result[0]["watch_active"])
            self.assertEqual(apply(rows, then + timedelta(hours=1)), result)
            self.assertFalse(apply([], then, handles=())[0]["watch_active"])
            self.assertFalse(update_watch_archive(archive, None, [], [], [], then, None)[0]["watch_active"])

    def test_excerpts_preserve_identity_status_and_private_brief(self):
        from scripts.collect_watched_instagram import save_snapshot
        with TemporaryDirectory() as directory:
            archive = Path(directory) / "archive.json"
            snapshot = Path(directory) / "snapshot.json"
            now = datetime.now(timezone.utc)
            url = "https://www.instagram.com/p/First/"
            item = {"url": url, "handle": "local", "stamp": int(now.timestamp()*1000),
                    "label": "Museu", "brief": "Resum intern"}
            def apply(rows, captions):
                save_snapshot(json.dumps({"posts": rows, "handles": ["local", "other"],
                                          "excerpts": captions}), snapshot)
                return update_watch_archive(archive, snapshot, [], [], [], now, lambda label, brief: (label, "culture"))
            archive.write_text(json.dumps({"started_at": (now-timedelta(hours=2)).isoformat(),
                                           "posts": [], "seen": []}))
            caption = {"url": url, "handle": "local", "excerpt": "Taller de fang"}
            first = apply([item], [{**caption, "handle": "other"}, {**caption, "excerpt": "x"*500}])
            self.assertNotIn("instagram_caption", first[0])
            updated = apply([], [caption])
            self.assertEqual(updated, [{**first[0], "instagram_caption": "Taller de fang"}])
            self.assertEqual(apply([item], []), updated)
            self.assertEqual(json.loads(archive.read_text())["seen"], ["First"])

    def test_cross_source_social_duplicate(self):
        log = {"entries": [{"post_id": "old", "source_id": "automatic", "platform": "facebook",
                            "post_url": "https://www.instagram.com/p/ABC/?igsh=old", "status": "success"}]}
        link = "https://www.instagram.com/reel/ABC/"
        self.assertTrue(social_was_published(log, "new", "facebook", "watched", link))
        self.assertFalse(social_was_published(log, "new", "instagram", "watched", link))

    def test_facebook_preview_accepts_image_urls_in_supported_formats(self):
        item = {"original_url": "https://www.instagram.com/reel/ABC/"}
        url = "https://photo.example/image.jpg"
        for image in (url, {"url": url}, [{"url": url}], {"data": [{"src": url}]},
                      [{"url": "https://[malformed"}, url]):
            with self.subTest(image=image):
                with patch.object(publish, "graph", return_value={"og_object": {"image": image}}) as graph:
                    self.assertEqual(publish.facebook_preview_error(item, "mock"), "")
                    graph.assert_called_once_with("", params={"id": item["original_url"], "fields": "og_object{image}"},
                                                  token="mock")

    def test_facebook_preview_explains_why_publication_requires_review(self):
        item = {"original_url": "https://www.instagram.com/reel/ABC/"}
        for result, reason in (
            ({"og_object": {}}, "no devolvió una imagen"),
            ({"og_object": "unexpected"}, "formato de vista previa no reconocido"),
            ({"og_object": {"image": [{"unrelated": "https://photo.example/img.jpg"},
                                      "http://photo.example/image.jpg",
                                      "https://user:pass@photo.example/image.jpg"]}}, "sin una dirección HTTPS válida"),
        ):
            with self.subTest(result=result), patch.object(publish, "graph", return_value=result):
                self.assertIn(reason, publish.facebook_preview_error(item, "mock"))
        with patch.object(publish, "graph", side_effect=RuntimeError("private response [code=100, subcode=None]")):
            reason = publish.facebook_preview_error(item, "mock")
            self.assertIn("code=100", reason)
            self.assertNotIn("private response", reason)
