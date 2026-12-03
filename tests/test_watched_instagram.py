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
            self.assertEqual(result[0]["rights_status"], "platform_embed")
            self.assertFalse(result[0]["image_allowed"])
            self.assertTrue(result[0]["watch_active"])
            self.assertEqual(apply(rows, then + timedelta(hours=1)), result)
            self.assertFalse(apply([], then, handles=())[0]["watch_active"])
            self.assertFalse(update_watch_archive(archive, None, [], [], [], then, None)[0]["watch_active"])

    def test_cross_source_social_duplicate_and_photo_gate(self):
        log = {"entries": [{"post_id": "old", "source_id": "automatic", "platform": "facebook",
                            "post_url": "https://www.instagram.com/p/ABC/?igsh=old", "status": "success"}]}
        link = "https://www.instagram.com/reel/ABC/"
        self.assertTrue(social_was_published(log, "new", "facebook", "watched", link))
        self.assertFalse(social_was_published(log, "new", "instagram", "watched", link))
        item = {"original_url": link}
        with patch.object(publish, "graph", return_value={"og_object": {"image": [{"url": "https://photo.example/image.jpg"}]}}) as graph:
            self.assertTrue(publish.confirm_facebook_preview(item, "mock"))
            self.assertEqual(graph.call_args.kwargs["params"]["id"], link)
        with patch.object(publish, "graph", return_value={"og_object": {}}):
            self.assertFalse(publish.confirm_facebook_preview(item, "mock"))
        with patch.object(publish, "graph", side_effect=OSError):
            self.assertFalse(publish.confirm_facebook_preview(item, "mock"))
