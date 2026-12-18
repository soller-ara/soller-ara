"""Turn newly observed Instagram references into ordinary embed-enabled feed items."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re

try:
    from publication_state import instagram_post_key, parse_timestamp
except ModuleNotFoundError:
    from scripts.publication_state import instagram_post_key, parse_timestamp


def observed_keys(posts):
    return {key for post in posts for value in (post.get("url"), post.get("original_url"), post.get("post_url"))
            if (key := instagram_post_key(value))}


def update_watch_archive(archive, snapshot, posts, previous, log, now, describe):
    state = json.loads(archive.read_text(encoding="utf-8")) if archive.exists() else {"posts": [], "seen": []}
    kept = state["posts"]
    if not snapshot or not snapshot.is_file():
        return [{**post, "watch_active": False} for post in kept]
    feed = json.loads(snapshot.read_text(encoding="utf-8"))
    rows = feed["posts"]
    handles = set(feed["handles"])
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise ValueError("Invalid Instagram watch snapshot")
    old_timestamp = parse_timestamp(state.get("started_at"))
    if old_timestamp is None:
        # First successful contact establishes the starting line, even with archived posts present.
        state["started_at"] = now.isoformat()
    else:
        since = max(old_timestamp, now - timedelta(hours=36))
        existing = observed_keys([*posts, *previous, *kept, *log])
        seen = set(state["seen"])
        for row in rows:
            key = instagram_post_key(row.get("url"))
            handle = row.get("handle") or ""
            stamp = row.get("stamp")
            if not key or key in seen or not re.fullmatch(r"[a-z0-9._]{1,30}", handle) or handle not in handles or handle == "soller.ara":
                continue
            if type(stamp) is not int or not since.timestamp()*1000 < stamp <= now.timestamp()*1000:
                continue
            seen.add(key)
            if key in existing:
                continue
            published_at = datetime.fromtimestamp(stamp/1000, tz=timezone.utc)
            label = str(row.get("label") or f"@{handle}")[:90]
            summary = str(row.get("brief") or "")[:360]
            title, category = describe(label, summary)
            kept.append({
                "id": "watch-ig-" + hashlib.sha256(key.encode()).hexdigest()[:20],
                "source_id": "watched-instagram-" + handle, "source": label,
                "source_type": "social", "platform": "Instagram", "account": "@" + handle,
                "language": "es", "category": category, "locality": "Sóller",
                "published_at": published_at.isoformat(), "collected_at": now.isoformat(),
                "title": title, "summary": summary, "url": row["url"],
                "content_policy": "generated_social_summary", "rights_status": "platform_embed",
                "image_allowed": False, "watch_instagram": True,
            })
        state["seen"] = sorted(seen)
    # Backfill the display text only. An excerpt can never create or requeue a post.
    excerpts = {}
    for item in feed.get("excerpts") or []:
        if not isinstance(item, dict):
            continue
        handle = item.get("handle")
        key = instagram_post_key(item.get("url"))
        text = item.get("excerpt")
        if not key or not isinstance(handle, str) or handle not in handles or handle == "soller.ara":
            continue
        if isinstance(text, str) and 0 < len(text.strip()) <= 136:
            excerpts[("@" + handle, key)] = " ".join(text.split())
    for post in kept:
        if post.get("watch_instagram") and not post.get("instagram_caption"):
            caption = excerpts.get((post.get("account"), instagram_post_key(post.get("url"))))
            if caption:
                post["instagram_caption"] = caption
    data = json.dumps(state, ensure_ascii=False, indent=2) + "\n"
    if not archive.exists() or archive.read_text(encoding="utf-8") != data:
        archive.write_text(data, encoding="utf-8")
    return [{**post, "watch_active": post["account"][1:] in handles} for post in kept]
