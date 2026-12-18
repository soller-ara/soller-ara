#!/usr/bin/env python3
"""Publica a Facebook/Instagram la cua de contingut recopilat de Sóller Ara.

Principis:
- atribució clara de la font;
- enllaç al contingut original;
- cap imatge de tercers: Instagram usa targetes pròpies de Sóller Ara;
- per mitjans amb headline_date_link_only no reutilitza text de l'article;
- deduplicació persistent amb data/social_publish_log.json.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen


try:
    from social_text import compose_instagram_caption, prepare_summary
    from publication_state import alert_can_be_published, facebook_preview_needs_review, social_was_published
    from instagram_delivery import (InstagramPublishUncertain, InstagramVerificationUnavailable,
                                    matching_media, read_account_media, unconfirmed_container)
except ModuleNotFoundError:
    from scripts.social_text import compose_instagram_caption, prepare_summary
    from scripts.publication_state import alert_can_be_published, facebook_preview_needs_review, social_was_published
    from scripts.instagram_delivery import (InstagramPublishUncertain, InstagramVerificationUnavailable,
                                            matching_media, read_account_media, unconfirmed_container)

ROOT = Path(__file__).resolve().parents[1]
QUEUE_FILE = ROOT / "data" / "social_auto_queue.json"
LOG_FILE = ROOT / "data" / "social_publish_log.json"
CONFIG_FILE = ROOT / "social_distribution.json"
SOURCES_FILE = ROOT / "sources.json"
MODERATION_FILE = ROOT / "data" / "moderation.json"
POSTS_FILE = ROOT / "data" / "posts.json"

TOKEN = os.environ.get("META_ACCESS_TOKEN", "").strip()
GRAPH_VERSION = os.environ.get("META_GRAPH_VERSION", "v26.0").strip() or "v26.0"


def load_json(path: Path, fallback: dict) -> dict:
    if not path.exists():
        return fallback
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise ValueError(f"Format JSON no vàlid: {path.name}")
    for key in ("entries", "posts", "hidden_post_ids"):
        if key in payload and not isinstance(payload[key], list):
            raise ValueError(f"Format no vàlid: {path.name}/{key}")
    for key in ("entries", "posts"):
        if any(not isinstance(item, dict) for item in payload.get(key, [])):
            raise ValueError(f"Format no vàlid: {path.name}/{key}")
    if "entries" in fallback and "entries" not in payload:
        raise ValueError(f"Falta el registre d'entrades: {path.name}")
    return payload


def save_log(log: dict) -> None:
    entries = log.get("entries") or []
    retry_pairs = {(entry.get("post_id"), entry.get("platform")) for entry in entries if entry.get("retry_requested") is True}
    latest_retry = {(entry.get("post_id"), entry.get("platform")): index for index, entry in enumerate(entries)
                    if (entry.get("post_id"), entry.get("platform")) in retry_pairs}
    protected = set(latest_retry.values())
    successes = {(entry.get("post_id"), entry.get("platform")) for entry in entries if entry.get("status") == "success"}
    protected.update(index for index, entry in enumerate(entries)
                     if entry.get("status") in {"publishing", "verification_required"}
                     and (entry.get("post_id"), entry.get("platform")) not in successes)
    log["entries"] = [entry for index, entry in enumerate(entries)
                      if index >= len(entries) - 1000 or index in protected or entry.get("status") == "success"]
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    LOG_FILE.write_text(json.dumps(log, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")




INSTAGRAM_COOLDOWN_HOURS = 2


def instagram_cooldown_until(log: dict) -> datetime | None:
    value = str((log.get("cooldowns") or {}).get("instagram_until") or "").strip()
    if not value:
        return None
    try:
        until = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return until if until.tzinfo else until.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def instagram_is_paused(log: dict, now: datetime | None = None) -> bool:
    until = instagram_cooldown_until(log)
    return bool(until and (now or datetime.now(timezone.utc)) < until)


def defer_instagram(log: dict) -> datetime:
    until = datetime.now(timezone.utc) + timedelta(hours=INSTAGRAM_COOLDOWN_HOURS)
    log.setdefault("cooldowns", {})["instagram_until"] = until.isoformat()
    save_log(log)
    return until


def is_instagram_rate_limit(error: Exception) -> bool:
    message = str(error).casefold()
    return "application request limit" in message and "code=4" in message

def already_published(log: dict, post_id: str, platform: str, source_id: str = "", original_url: str = "") -> bool:
    return social_was_published(log, post_id, platform, source_id, original_url)


def record(log: dict, item: dict, platform: str, status: str, remote_id: str = "", error: str = "", remote_url: str = "", **receipt) -> None:
    log.setdefault("entries", []).append({
        "post_id": item.get("post_id"),
        "platform": platform,
        "status": status,
        "remote_id": remote_id,
        "remote_url": remote_url,
        "title": item.get("title"),
        "post_url": item.get("original_url"),
        "source": item.get("source"),
        "source_id": item.get("source_id"),
        "mode": "automatic_collected",
        "recorded_at": datetime.now(timezone.utc).isoformat(),
        "error": error,
        **({"retry_requested": True} if platform == "instagram" and status in
           {"deferred", "publishing", "verification_required"} else {}),
        **receipt,
    })
    save_log(log)


def graph(path: str, method: str = "GET", params: dict | None = None, token: str | None = None) -> dict:
    url = f"https://graph.facebook.com/{GRAPH_VERSION}/{path.lstrip('/')}"
    data = None
    if method == "GET" and params:
        url += "?" + urlencode(params)
    elif method == "POST":
        data = urlencode(params or {}).encode("utf-8")

    active_token = token or TOKEN
    request = Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {active_token}",
            "Accept": "application/json",
            "User-Agent": "SollerAra-AutoPublisher/0.50",
        },
    )
    try:
        with urlopen(request, timeout=45) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw)
            error = payload.get("error") or {}
            raise RuntimeError(
                f"{error.get('message') or f'HTTP {exc.code}'} "
                f"[code={error.get('code')}, subcode={error.get('error_subcode')}]"
            ) from exc
        except json.JSONDecodeError:
            raise RuntimeError(f"HTTP {exc.code}: resposta no interpretable") from exc


def discover_accounts() -> tuple[str, str, str, str]:
    payload = graph(
        "me/accounts",
        params={"fields": "id,name,access_token,tasks,instagram_business_account{id,username}"},
    )
    candidates = []
    for page in payload.get("data") or []:
        page_id = str(page.get("id") or "")
        page_name = str(page.get("name") or "")
        page_token = str(page.get("access_token") or "")
        instagram = page.get("instagram_business_account") or {}
        if page_id and page_token:
            candidates.append((
                page_name,
                page_id,
                page_token,
                str(instagram.get("id") or ""),
                str(instagram.get("username") or ""),
                page.get("tasks") or [],
            ))

    matches = [item for item in candidates if item[0].casefold() in {"soller ara", "sóller ara"}]
    if len(matches) != 1:
        raise RuntimeError("No s'ha pogut identificar de forma única la pàgina Sóller Ara.")

    page_name, page_id, page_token, ig_id, ig_username, tasks = matches[0]
    if "CREATE_CONTENT" not in tasks:
        raise RuntimeError("La pàgina Sóller Ara no retorna la tasca CREATE_CONTENT.")
    return page_id, page_token, ig_id, ig_username


def safe_summary(item: dict) -> str:
    if item.get("content_policy") == "headline_date_link_only":
        return ""
    value = str(item.get("summary") or "").strip()
    return value[:500]


def hashtag(category: str) -> str:
    mapping = {
        "alerts": "#Avisos",
        "services": "#Serveis",
        "agenda": "#Agenda",
        "culture": "#Cultura",
        "sports": "#Esports",
        "commerce": "#Comerç",
        "news": "#Actualitat",
    }
    return mapping.get(category, "#Actualitat")


def base_text(item: dict) -> str:
    parts = [
        f"Informació original: {item.get('original_url') or ''}",
        "",
        str(item.get("title") or "").strip(),
        "",
        f"Font: {item.get('source') or 'Font original'}",
    ]
    summary = safe_summary(item)
    if summary:
        parts.extend(["", summary])
    return "\n".join(parts).strip()


def publish_facebook(item: dict, page_id: str, page_token: str) -> str:
    result = graph(
        f"{page_id}/feed",
        method="POST",
        params={
            "message": base_text(item),
            "link": str(item.get("original_url") or ""),
        },
        token=page_token,
    )
    identifier = str(result.get("post_id") or result.get("id") or "")
    if not identifier:
        raise RuntimeError("Facebook no ha retornat identificador de publicació.")
    return identifier


def has_facebook_preview_image(image: object) -> bool:
    if isinstance(image, list):
        return any(has_facebook_preview_image(candidate) for candidate in image)
    if isinstance(image, dict):
        return any(has_facebook_preview_image(image.get(key)) for key in ("url", "src", "data"))
    if not isinstance(image, str) or any(character.isspace() for character in image.strip()):
        return False
    try:
        url = urlsplit(image.strip())
        return url.scheme == "https" and bool(url.hostname) and url.username is None and url.password is None
    except ValueError:
        return False


def facebook_preview_error(item: dict, page_token: str) -> str:
    """Return a review reason unless Meta provides an HTTPS preview image."""
    try:
        result = graph("", params={"id": item["original_url"], "fields": "og_object{image}"}, token=page_token)
    except (OSError, ValueError, RuntimeError) as exc:
        # Record only Meta's numeric error codes, never the response text or URL.
        code = re.search(r"\[code=\d+, subcode=(?:\d+|None)\]$", str(exc))
        detail = f" {code.group()}" if code else ""
        return f"No se pudo consultar la vista previa en Meta ({type(exc).__name__}){detail}."
    if not isinstance(result, dict):
        return "Meta devolvió una respuesta de vista previa no reconocida."
    profile = result.get("og_object")
    if profile is not None and not isinstance(profile, dict):
        return "Meta devolvió un formato de vista previa no reconocido."
    image = (profile or {}).get("image")
    if has_facebook_preview_image(image):
        return ""
    if not image:
        return "Meta no devolvió una imagen en la consulta de vista previa."
    return "Meta devolvió datos de imagen, pero sin una dirección HTTPS válida."


def instagram_caption(item: dict) -> str:
    # Summary preparation is optional: a local failure cannot stop an eligible send.
    try:
        summary = prepare_summary(item)
    except Exception:
        summary = safe_summary(item) if item.get("content_policy") in (
            "short_factual_excerpt", "generated_social_summary", "summary_allowed",
        ) else ""
    header = "\n\n".join((
        f"Informació original: {item.get('original_url') or ''}",
        str(item.get("title") or "").strip(),
        f"Font: {item.get('source') or 'Font original'}",
    ))
    return compose_instagram_caption(
        header, summary, "",
        f"{hashtag(str(item.get('category') or 'news'))} #Sóller #SollerAra",
    )


def wait_public_image(url: str) -> None:
    if not url:
        raise RuntimeError("Falta la targeta d'imatge per Instagram.")
    last_error = ""
    for _ in range(18):
        try:
            request = Request(url, headers={"User-Agent": "SollerAra-AutoPublisher/0.50"})
            with urlopen(request, timeout=20) as response:
                content_type = str(response.headers.get("Content-Type") or "")
                if response.status == 200 and "image" in content_type.lower():
                    return
        except (HTTPError, URLError, TimeoutError) as exc:
            last_error = str(exc)
        time.sleep(5)
    raise RuntimeError(f"La targeta d'Instagram encara no és pública. {last_error}".strip())


def publish_instagram(item: dict, ig_id: str, ig_username: str, page_token: str) -> str:
    if not ig_id:
        raise RuntimeError("No s'ha trobat el compte Instagram vinculat a Sóller Ara.")
    if ig_username.casefold() != "soller.ara":
        raise RuntimeError("El compte Instagram vinculat no és @soller.ara.")
    log = load_json(LOG_FILE, {"version": 1, "entries": []})
    previous = [entry for entry in log["entries"] if entry.get("platform") == "instagram"
                and (entry.get("post_id") == item.get("post_id")
                     or item.get("source_id") and item.get("original_url")
                     and entry.get("source_id") == item["source_id"]
                     and entry.get("post_url") == item["original_url"])]
    try:
        matches = matching_media(read_account_media(graph, ig_id, TOKEN), str(item.get("original_url") or ""),
                                 str(item.get("source") or "Font original"))
    except Exception as exc:
        raise InstagramVerificationUnavailable(str(exc)) from exc
    if matches:
        remote_id = str(matches[0]["id"])
        print(f"INSTAGRAM_RECONCILED post={item.get('post_id')} media_id={remote_id} copies={len(matches)}")
        return remote_id
    uncertain = unconfirmed_container(previous)
    if uncertain:
        raise InstagramPublishUncertain(
            "Enviament anterior pendent de confirmació; no es crea una altra publicació.",
            str(uncertain.get("container_id") or ""))
    image_url = str(item.get("image_url") or "")
    wait_public_image(image_url)

    caption = instagram_caption(item)
    container = graph(
        f"{ig_id}/media",
        method="POST",
        params={"image_url": image_url, "caption": caption},
        token=page_token,
    )
    container_id = str(container.get("id") or "")
    if not container_id:
        raise RuntimeError("Instagram no ha retornat identificador de contenidor.")

    for _ in range(12):
        state = graph(container_id, params={"fields": "status_code,status"}, token=page_token)
        status = str(state.get("status_code") or "").upper()
        if status == "FINISHED":
            break
        if status in {"ERROR", "EXPIRED"}:
            raise RuntimeError(f"El contenidor Instagram ha fallat: {status}")
        time.sleep(5)
    else:
        raise RuntimeError("El contenidor Instagram no ha quedat preparat.")

    record(log, item, "instagram", "publishing", container_id=container_id, stage="media_publish")
    try:
        result = graph(
            f"{ig_id}/media_publish",
            method="POST",
            params={"creation_id": container_id},
            token=page_token,
        )
    except Exception as exc:
        raise InstagramPublishUncertain(str(exc), container_id) from exc
    media_id = str(result.get("id") or "")
    if not media_id:
        raise InstagramPublishUncertain("Instagram no ha retornat identificador de publicació.", container_id)
    print(f"INSTAGRAM_OK account=@{ig_username or '?'} media_id={media_id}")
    return media_id


def eligible_entries(config: dict, entries: list[dict], log: dict) -> list[dict]:
    """Revalida la cua amb la configuració vigent just abans de publicar."""
    sources = load_json(SOURCES_FILE, {"sources": []})
    active_sources = {s.get("id") for s in sources.get("sources", []) if s.get("enabled", True)}
    watched_ids = {post.get("id") for post in load_json(POSTS_FILE, {"posts": []}).get("posts", [])
                   if post.get("watch_instagram") is True and post.get("watch_active") is True} if any(
                       entry.get("watch_instagram") is True for entry in entries) else set()
    hidden = set(load_json(MODERATION_FILE, {}).get("hidden_post_ids", []))
    now = datetime.now(timezone.utc)
    threshold = now - timedelta(hours=int(config.get("max_age_hours", 6)))
    selected = []
    used_sources = set()
    for entry in entries:
        source_id = entry.get("source_id")
        post_id = entry.get("post_id")
        watched = entry.get("watch_instagram") is True
        if not post_id or post_id in hidden or entry.get("source_type") == "own" or not alert_can_be_published(entry, now):
            continue
        if not (post_id in watched_ids if watched else source_id in active_sources):
            continue
        if config.get("categories", {}).get(entry.get("category") or "news", True) is False:
            continue
        try:
            published_at = datetime.fromisoformat(str(entry.get("published_at") or "").replace("Z", "+00:00"))
            if published_at.tzinfo is None:
                published_at = published_at.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
        if not (now - timedelta(hours=24) if watched else threshold) <= published_at <= now:
            continue
        rules = {"facebook": True} if watched else config.get("sources", {}).get(source_id, config.get("new_source_defaults")) or {}
        platforms = [p for p in ("facebook", "instagram") if p in entry.get("platforms", [])
                     and config.get("platforms", {}).get(p) and rules.get(p)
                     and not (watched and p == "facebook" and facebook_preview_needs_review(log, post_id))
                     and (p != "instagram" or not instagram_is_paused(log, now))
                     and not already_published(log, post_id, p, source_id, str(entry.get("original_url") or ""))]
        if not platforms or (config.get("one_post_per_source_per_run", True) and source_id in used_sources):
            continue
        selected.append({**entry, "platforms": platforms})
        used_sources.add(source_id)
        if len(selected) >= max(1, int(config.get("max_posts_per_run", 3))):
            break
    return selected


def main() -> int:
    config = load_json(CONFIG_FILE, {"enabled": False})
    queue = load_json(QUEUE_FILE, {"enabled": False, "entries": []})
    if not config.get("enabled") or not queue.get("enabled"):
        print("SOCIAL_AUTO: desactivat; no es publica res.")
        return 0

    log = load_json(LOG_FILE, {"version": 1, "entries": []})
    entries = eligible_entries(config, queue.get("entries") or [], log)
    if not entries:
        print("SOCIAL_AUTO: cua buida.")
        return 0
    if not TOKEN:
        print("SOCIAL_AUTO_ERROR: falta META_ACCESS_TOKEN.", file=sys.stderr)
        for item in entries:
            for platform in item["platforms"]:
                record(log, item, platform, "error", error="Falta META_ACCESS_TOKEN.")
        return 1

    try:
        page_id, page_token, ig_id, ig_username = discover_accounts()
    except Exception as exc:
        print(f"SOCIAL_AUTO_ERROR: {exc}", file=sys.stderr)
        for item in entries:
            for platform in item.get("platforms") or []:
                if not already_published(log, str(item.get("post_id") or ""), platform, str(item.get("source_id") or ""), str(item.get("original_url") or "")):
                    record(log, item, platform, "error", error=str(exc))
        return 1

    errors = 0
    instagram_paused = instagram_is_paused(log)
    if instagram_paused:
        until = instagram_cooldown_until(log)
        print(f"INSTAGRAM_DEFERRED until={until.isoformat() if until else '?'}")
    for item in entries:
        post_id = str(item.get("post_id") or "")
        for platform in item.get("platforms") or []:
            if not alert_can_be_published(item):
                print(f"ALERT_EXPIRED_OR_ARCHIVED post={post_id}; no es publica.")
                break
            if already_published(log, post_id, platform, str(item.get("source_id") or ""), str(item.get("original_url") or "")):
                print(f"{platform.upper()}_SKIP post={post_id}")
                continue
            if platform == "instagram" and instagram_paused:
                print(f"INSTAGRAM_DEFERRED post={post_id}")
                continue
            try:
                if platform == "facebook":
                    if item.get("watch_instagram"):
                        preview_error = facebook_preview_error(item, page_token)
                        if preview_error:
                            record(log, item, platform, "review_required", error=preview_error)
                            print(f"FACEBOOK_PREVIEW_REVIEW post={post_id}: {preview_error}", file=sys.stderr)
                            continue
                    remote_id = publish_facebook(item, page_id, page_token)
                    print(f"FACEBOOK_OK post={post_id} id={remote_id}")
                elif platform == "instagram":
                    remote_id = publish_instagram(item, ig_id, ig_username, page_token)
                    log = load_json(LOG_FILE, {"version": 1, "entries": []})
                else:
                    continue
                remote_url = f"https://www.facebook.com/{remote_id}" if platform == "facebook" else ""
                if platform == "instagram":
                    try:
                        remote_url = str(graph(remote_id, params={"fields": "permalink"}, token=page_token).get("permalink") or "")
                    except Exception:
                        pass  # Un error de lectura no convierte un envío confirmado en fallido.
                record(log, item, platform, "success", remote_id=remote_id, remote_url=remote_url)
            except Exception as exc:
                log = load_json(LOG_FILE, {"version": 1, "entries": []})
                if platform == "facebook" and item.get("watch_instagram"):
                    record(log, item, platform, "review_required",
                           error="Envío sin confirmar. Comprueba Facebook antes de compartir el enlace original.")
                    errors += 1
                    continue
                if platform == "instagram" and isinstance(exc, (InstagramPublishUncertain, InstagramVerificationUnavailable)):
                    rate_limited = is_instagram_rate_limit(exc)
                    if rate_limited:
                        defer_instagram(log)
                        instagram_paused = True
                    uncertain = isinstance(exc, InstagramPublishUncertain)
                    record(log, item, platform, "verification_required" if uncertain else "deferred", error=str(exc),
                           stage="media_publish" if uncertain else "verify",
                           **({"container_id": exc.container_id} if uncertain else {}))
                    errors += bool(uncertain and not rate_limited)
                    print(f"INSTAGRAM_VERIFY_PENDING post={post_id}: {exc}", file=sys.stderr)
                    continue
                if platform == "instagram" and is_instagram_rate_limit(exc):
                    until = defer_instagram(log)
                    instagram_paused = True
                    record(log, item, platform, "deferred", error=str(exc))
                    print(
                        f"INSTAGRAM_DEFERRED post={post_id} until={until.isoformat()} "
                        f"(límit temporal de Meta)",
                        file=sys.stderr,
                    )
                    continue
                errors += 1
                record(log, item, platform, "error", error=str(exc))
                print(f"{platform.upper()}_ERROR post={post_id}: {exc}", file=sys.stderr)

    print(f"SOCIAL_AUTO: procés acabat amb {errors} errors registrats.")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
