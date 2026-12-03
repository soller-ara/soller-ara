"""Publication state shared by the collector and social queue.

A source's alert lifetime is distinct from its publication date. Past alerts
remain in the website archive but must not become fresh social warnings.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit


def instagram_post_key(url: str) -> str:
    """Same Instagram item even when copied with tracking or a different media route."""
    if not isinstance(url, str):
        return ""
    try:
        parsed = urlsplit(url or "")
        if (parsed.scheme != "https" or parsed.netloc.lower() not in
                {"instagram.com", "www.instagram.com", "m.instagram.com"}):
            return ""
    except ValueError:
        return ""
    match = re.fullmatch(r"/(?:p|reels?|tv)/([A-Za-z0-9_-]+)/?", parsed.path)
    return match[1] if match else ""


def parse_timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def mark_feed_updated(payload: dict, *, source_review: bool = False,
                      now: datetime | None = None) -> None:
    """Keep source-review time independent from edits to the public feed."""
    at = (now or datetime.now(timezone.utc)).isoformat()
    if source_review:
        payload["sources_checked_at"] = at
    elif "sources_checked_at" not in payload and payload.get("source_status"):
        payload["sources_checked_at"] = payload.get("fetched_at")
    payload["fetched_at"] = at


def instagram_is_paused(log: dict, now: datetime | None = None) -> bool:
    until = parse_timestamp((log.get("cooldowns") or {}).get("instagram_until"))
    return bool(until and (now or datetime.now(timezone.utc)) < until)


def aemet_period(summary: str) -> dict[str, str]:
    """Read the explicit UTC offsets in the original AEMET RSS description."""
    pattern = r"(\d{2}:\d{2})\s+(\d{2}-\d{2}-\d{4})\s+(?:CEST|CET)\s*\(UTC([+-]\d{1,2})(?::(\d{2}))?\)"
    matches = list(re.finditer(pattern, str(summary)))
    if len(matches) != 2:
        return {}
    dates = []
    try:
        for match in matches:
            hour_offset = int(match[3])
            minute_offset = int(match[4] or 0) * (-1 if match[3].startswith("-") else 1)
            offset = timezone(timedelta(hours=hour_offset, minutes=minute_offset))
            date = datetime.strptime(f"{match[2]} {match[1]}", "%d-%m-%Y %H:%M").replace(tzinfo=offset)
            dates.append(date.astimezone(timezone.utc))
    except ValueError:
        return {}
    if dates[1] <= dates[0]:
        return {}
    return {"alert_valid_from": dates[0].isoformat(), "alert_valid_until": dates[1].isoformat()}


def aemet_post_state(post: dict, *, in_feed: bool, verified: bool = True,
                     now: datetime | None = None) -> dict:
    result = dict(post)
    result.update(aemet_period(result.get("summary") or ""))
    start = parse_timestamp(result.get("alert_valid_from"))
    end = parse_timestamp(result.get("alert_valid_until"))
    current = now or datetime.now(timezone.utc)
    if end and end <= current:
        state = "expired"
    elif not verified:
        state = "unverified"
    elif not in_feed:
        state = "archived"
    elif not end:
        state = "unverified"
    elif start and start > current:
        state = "scheduled"
    else:
        state = "active"
    result.update({"alert_status": state, "alert_in_feed": in_feed})
    return result


def alert_can_be_published(post: dict, now: datetime | None = None) -> bool:
    state = post.get("alert_status")
    if state and state not in {"active", "scheduled"}:
        return False
    end = parse_timestamp(post.get("alert_valid_until"))
    return not end or end > (now or datetime.now(timezone.utc))


def social_was_published(log: dict, post_id: str, platform: str,
                         source_id: str = "", original_url: str = "") -> bool:
    """A headline edit must not make the same source URL a new social send."""
    instagram_key = instagram_post_key(original_url)
    return any(entry.get("status") == "success" and entry.get("platform") == platform
               and (entry.get("post_id") == post_id
                    or (instagram_key and instagram_post_key(entry.get("post_url")) == instagram_key)
                    or (source_id and original_url and entry.get("source_id") == source_id
                        and entry.get("post_url") == original_url))
               for entry in log.get("entries", []))


def facebook_preview_needs_review(log: dict, post_id: str) -> bool:
    return any(entry.get("post_id") == post_id and entry.get("platform") == "facebook"
               and entry.get("status") == "review_required" for entry in log.get("entries", []))
