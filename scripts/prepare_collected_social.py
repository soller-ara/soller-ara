#!/usr/bin/env python3
"""Prepara una cua segura de publicacions recopilades per a Facebook/Instagram.

- No publica res per si mateix.
- Només selecciona contingut recent i no publicat abans.
- Respecta moderació, fonts desactivades, categories i configuració social.
- Per Instagram genera una targeta pròpia de Sóller Ara; no reutilitza imatges de tercers.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


try:
    from publication_state import alert_can_be_published, facebook_preview_needs_review, instagram_is_paused, social_was_published
except ModuleNotFoundError:
    from scripts.publication_state import alert_can_be_published, facebook_preview_needs_review, instagram_is_paused, social_was_published

ROOT = Path(__file__).resolve().parents[1]
CONFIG_FILE = ROOT / "social_distribution.json"
POSTS_FILE = ROOT / "data" / "posts.json"
LOG_FILE = ROOT / "data" / "social_publish_log.json"
QUEUE_FILE = ROOT / "data" / "social_auto_queue.json"
MODERATION_FILE = ROOT / "data" / "moderation.json"
SOURCES_FILE = ROOT / "sources.json"
CARD_DIR = ROOT / "assets" / "generated" / "social"
LOGO_FILE = ROOT / "assets" / "brand" / "logo-soller-ara-web.png"
IMAGE_BASE = "https://soller-ara.github.io/soller-ara/assets/generated/social"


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


def parse_date(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def load_font(size: int, bold: bool = False):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
    ]
    for candidate in candidates:
        try:
            return ImageFont.truetype(candidate, size=size)
        except OSError:
            continue
    return ImageFont.load_default()


def wrap(draw: ImageDraw.ImageDraw, text: str, font, max_width: int) -> list[str]:
    words = str(text or "").split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = word if not current else f"{current} {word}"
        box = draw.textbbox((0, 0), candidate, font=font)
        if box[2] - box[0] <= max_width:
            current = candidate
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


CATEGORY_CARD_STYLES = {
    "news": ("NOTÍCIES", "#2563eb"),
    "agenda": ("AGENDA", "#b45309"),
    "alerts": ("AVISOS", "#b42318"),
    "services": ("SERVEIS", "#0f766e"),
    "culture": ("CULTURA", "#7e22ce"),
    "sports": ("ESPORTS", "#15803d"),
    "commerce": ("COMERÇ", "#c2410c"),
    "politics": ("POLÍTICA", "#334155"),
    "social": ("XARXES", "#be185d"),
}


def draw_category_icon(draw: ImageDraw.ImageDraw, category: str, box: tuple[int, int, int, int], color: str) -> None:
    """Dibuixa una icona vectorial simple i estable, sense dependre de fonts emoji."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    line = max(4, int(w * 0.055))
    inset = int(w * 0.20)

    if category == "agenda":
        draw.rounded_rectangle((x0 + inset, y0 + inset, x1 - inset, y1 - inset), radius=12, outline=color, width=line)
        draw.line((x0 + inset, y0 + int(h * .38), x1 - inset, y0 + int(h * .38)), fill=color, width=line)
        draw.line((x0 + int(w * .37), y0 + int(h * .16), x0 + int(w * .37), y0 + int(h * .30)), fill=color, width=line)
        draw.line((x0 + int(w * .63), y0 + int(h * .16), x0 + int(w * .63), y0 + int(h * .30)), fill=color, width=line)
        for dx in (-0.16, 0.16):
            for dy in (0.05, 0.25):
                r = int(w * .035)
                px, py = int(cx + w * dx), int(cy + h * dy)
                draw.ellipse((px-r, py-r, px+r, py+r), fill=color)
        return

    if category == "alerts":
        pts = [(cx, y0 + int(h * .16)), (x1 - int(w * .16), y1 - int(h * .18)), (x0 + int(w * .16), y1 - int(h * .18)), (cx, y0 + int(h * .16))]
        draw.line(pts, fill=color, width=line)
        draw.line((cx, y0 + int(h * .39), cx, y0 + int(h * .61)), fill=color, width=line)
        r = int(w * .035)
        draw.ellipse((cx-r, y0 + int(h * .70)-r, cx+r, y0 + int(h * .70)+r), fill=color)
        return

    if category == "services":
        draw.line((x0 + int(w * .30), y1 - int(h * .28), x1 - int(w * .29), y0 + int(h * .29)), fill=color, width=line + 5)
        r = int(w * .13)
        draw.ellipse((x1 - int(w * .39)-r, y0 + int(h * .29)-r, x1 - int(w * .39)+r, y0 + int(h * .29)+r), outline=color, width=line)
        draw.ellipse((x0 + int(w * .30)-int(w*.07), y1 - int(h * .28)-int(w*.07), x0 + int(w * .30)+int(w*.07), y1 - int(h * .28)+int(w*.07)), outline=color, width=line)
        return

    if category == "culture":
        left = (x0 + int(w*.16), y0 + int(h*.23), x0 + int(w*.57), y1 - int(h*.20))
        right = (x0 + int(w*.43), y0 + int(h*.29), x1 - int(w*.14), y1 - int(h*.15))
        draw.rounded_rectangle(left, radius=22, outline=color, width=line)
        draw.rounded_rectangle(right, radius=22, outline=color, width=line)
        for bx in (left, right):
            lx0, ly0, lx1, ly1 = bx
            ey = ly0 + int((ly1-ly0)*.38)
            er = int(w*.025)
            draw.ellipse((lx0+int((lx1-lx0)*.30)-er, ey-er, lx0+int((lx1-lx0)*.30)+er, ey+er), fill=color)
            draw.ellipse((lx0+int((lx1-lx0)*.70)-er, ey-er, lx0+int((lx1-lx0)*.70)+er, ey+er), fill=color)
            draw.arc((lx0+int((lx1-lx0)*.24), ly0+int((ly1-ly0)*.46), lx0+int((lx1-lx0)*.76), ly0+int((ly1-ly0)*.78)), 10, 170, fill=color, width=max(4,line//2))
        return

    if category == "sports":
        r = int(w * .22)
        draw.ellipse((cx-r, cy-r+int(h*.08), cx+r, cy+r+int(h*.08)), outline=color, width=line)
        draw.polygon([(cx-int(w*.16), y0+int(h*.18)), (cx-int(w*.03), cy-int(h*.08)), (cx-int(w*.24), cy-int(h*.02))], fill=color)
        draw.polygon([(cx+int(w*.16), y0+int(h*.18)), (cx+int(w*.03), cy-int(h*.08)), (cx+int(w*.24), cy-int(h*.02))], fill=color)
        star = [(cx, cy-int(h*.06)), (cx+int(w*.04), cy+int(h*.03)), (cx+int(w*.14), cy+int(h*.03)),
                (cx+int(w*.06), cy+int(h*.09)), (cx+int(w*.09), cy+int(h*.19)), (cx, cy+int(h*.13)),
                (cx-int(w*.09), cy+int(h*.19)), (cx-int(w*.06), cy+int(h*.09)), (cx-int(w*.14), cy+int(h*.03)),
                (cx-int(w*.04), cy+int(h*.03))]
        draw.polygon(star, fill=color)
        return

    if category == "commerce":
        draw.rectangle((x0+int(w*.20), y0+int(h*.39), x1-int(w*.20), y1-int(h*.18)), outline=color, width=line)
        draw.line((x0+int(w*.16), y0+int(h*.39), x1-int(w*.16), y0+int(h*.39)), fill=color, width=line)
        for i in range(4):
            sx0 = x0 + int(w*(.18 + i*.16))
            draw.polygon([(sx0, y0+int(h*.22)), (sx0+int(w*.12), y0+int(h*.22)), (sx0+int(w*.10), y0+int(h*.39)), (sx0+int(w*.02), y0+int(h*.39))], outline=color)
        draw.rectangle((cx-int(w*.07), y0+int(h*.58), cx+int(w*.07), y1-int(h*.18)), outline=color, width=max(4,line//2))
        return

    if category == "politics":
        draw.polygon([(cx, y0+int(h*.18)), (x1-int(w*.17), y0+int(h*.38)), (x0+int(w*.17), y0+int(h*.38))], outline=color)
        draw.line((x0+int(w*.20), y0+int(h*.42), x1-int(w*.20), y0+int(h*.42)), fill=color, width=line)
        for px in (0.31, 0.43, 0.57, 0.69):
            xx = x0 + int(w*px)
            draw.line((xx, y0+int(h*.45), xx, y1-int(h*.23)), fill=color, width=line)
        draw.line((x0+int(w*.17), y1-int(h*.20), x1-int(w*.17), y1-int(h*.20)), fill=color, width=line)
        draw.line((x0+int(w*.13), y1-int(h*.14), x1-int(w*.13), y1-int(h*.14)), fill=color, width=line)
        return

    if category == "social":
        phone = (x0+int(w*.29), y0+int(h*.15), x1-int(w*.29), y1-int(h*.15))
        draw.rounded_rectangle(phone, radius=20, outline=color, width=line)
        draw.line((x0+int(w*.40), y0+int(h*.25), x1-int(w*.40), y0+int(h*.25)), fill=color, width=max(4,line//2))
        rr = int(w*.025)
        draw.ellipse((cx-rr, y1-int(h*.24)-rr, cx+rr, y1-int(h*.24)+rr), fill=color)
        draw.rounded_rectangle((x0+int(w*.13), y0+int(h*.38), x0+int(w*.47), y0+int(h*.59)), radius=14, outline=color, width=max(4,line//2))
        draw.polygon([(x0+int(w*.24), y0+int(h*.59)), (x0+int(w*.20), y0+int(h*.68)), (x0+int(w*.32), y0+int(h*.59))], fill=color)
        return

    # Notícies: diari; també és el fallback.
    draw.rounded_rectangle((x0 + int(w*.17), y0 + int(h*.20), x1 - int(w*.17), y1 - int(h*.20)), radius=10, outline=color, width=line)
    draw.rectangle((x0+int(w*.26), y0+int(h*.32), x0+int(w*.47), y0+int(h*.51)), outline=color, width=max(4,line//2))
    for yy in (0.33, 0.43, 0.54, 0.64):
        draw.line((x0+int(w*.54), y0+int(h*yy), x1-int(w*.26), y0+int(h*yy)), fill=color, width=max(4,line//2))
    draw.line((x0+int(w*.26), y0+int(h*.62), x0+int(w*.47), y0+int(h*.62)), fill=color, width=max(4,line//2))
    draw.line((x0+int(w*.26), y0+int(h*.72), x1-int(w*.26), y0+int(h*.72)), fill=color, width=max(4,line//2))


def fit_block(draw, text, width, height, maximum, minimum):
    """Fit actual glyph bounds, including accents and long unbroken words."""
    for size in range(maximum, minimum - 1, -2):
        font = load_font(size, bold=True)
        step = round(size * 1.18)
        lines = wrap(draw, text, font, width)
        if len(lines) * step <= height and all(draw.textlength(line, font=font) <= width for line in lines):
            return font, lines, step
    # Keep unusually long tokens within the margins, too.
    rows = []
    limit = max(1, height // step)
    for line in lines:
        while line and len(rows) <= limit:
            end = min(len(line), 100)
            while end > 1 and draw.textlength(line[:end], font=font) > width:
                end -= 1
            rows.append(line[:end])
            line = line[end:]
        if len(rows) > limit:
            break
    if len(rows) > limit:
        rows = rows[:limit]
        while rows[-1] and draw.textlength(rows[-1] + "…", font=font) > width:
            rows[-1] = rows[-1][:-1]
        rows[-1] += "…"
    return font, rows, step


def draw_block(draw, text, top, height, largest, smallest, color):
    font, lines, step = fit_block(draw, text, 916, height, largest, smallest)
    y = top + (height - step * len(lines)) // 2
    for line in lines:
        draw.text((82, y + step // 2), line, anchor="lm", fill=color, font=font)
        y += step


def generate_card(post: dict) -> str:
    from zoneinfo import ZoneInfo
    CARD_DIR.mkdir(parents=True, exist_ok=True)
    post_id = str(post.get("id") or "")
    path = CARD_DIR / f"{post_id}.jpg"
    paper, ink, teal, mint = "#FAF9F3", "#112F33", "#05474B", "#ABF2D9"
    image = Image.new("RGB", (1080, 1350), paper)
    draw = ImageDraw.Draw(image)
    category = str(post.get("category") or "news")
    category_label, accent = CATEGORY_CARD_STYLES.get(category, CATEGORY_CARD_STYLES["news"])
    boib = post.get("source_id") == "boib-soller"
    if boib:
        category_label, accent = "BUTLLETÍ OFICIAL", "#16466b"

    # The masthead always identifies the publisher. Never infer the location
    # from feed area, headline keywords or the Sóller Ara brand.
    source = " ".join(str(post.get("source") or "").split()) or ("BOIB" if boib else "Font no indicada")
    draw.rectangle((0, 0, 1080, 510), fill=teal)
    draw.line((82, 98, 143, 98), fill=mint, width=5)
    draw.text((164, 98), "FONT ORIGINAL", anchor="lm", font=load_font(30, True), fill=mint)
    municipal = source.removesuffix(" · Agenda").removesuffix(" Instagram")
    if municipal in {"Ajuntament de Deià", "Ajuntament de Sóller", "Ajuntament de Fornalutx"}:
        draw.text((82, 184), "Ajuntament de", anchor="lm", font=load_font(60, True), fill="white")
        draw_block(draw, municipal.removeprefix("Ajuntament de ").upper(), 230, 178, 150, 88, mint)
    else:
        draw_block(draw, source, 135, 264, 96, 42, "white")

    # Tramuntana skyline and sunset.
    draw.ellipse((842, 405, 946, 509), fill="#FFBD65")
    draw.polygon([(0,464),(181,433),(300,457),(442,417),(597,461),(726,437),
                  (876,480),(996,424),(1080,445),(1080,511),(0,511)], fill="#127074")
    draw.polygon([(0,480),(126,465),(241,483),(385,449),(612,493),(786,458),
                  (898,487),(1080,457),(1080,511),(0,511)], fill="#41A399")
    draw.polygon([(0,493),(240,504),(465,480),(681,501),(939,491),(1080,477),
                  (1080,511),(0,511)], fill=mint)

    draw.rounded_rectangle((82, 569, 162, 649), radius=20, fill=accent)
    if boib:
        draw.text((122, 609), "BOIB", anchor="mm", fill="white", font=load_font(25, True))
    else:
        draw_category_icon(draw, category, (82, 569, 162, 649), "white")
    draw.text((185, 609), category_label, font=load_font(36, True), anchor="lm", fill=accent)
    stamp = parse_date(post.get("published_at"))
    if stamp:
        date = stamp.astimezone(ZoneInfo("Europe/Madrid")).strftime("%d.%m.%Y")
        draw.text((998, 609), date, anchor="rm", font=load_font(36), fill="#405C5B")
    draw_block(draw, str(post.get("title") or ""), 672, 428, 100, 44, ink)
    draw.line((82, 1140, 998, 1140), fill="#BACEC7", width=3)
    if LOGO_FILE.exists():
        with Image.open(LOGO_FILE) as source_logo:
            logo = source_logo.convert("RGBA").resize((100, 100), Image.Resampling.LANCZOS)
            image.paste(logo, (82, 1190), logo)
    draw.text((202, 1240), "Sóller Ara", anchor="lm", fill=teal, font=load_font(45, True))
    draw.text((998, 1240), "soller-ara.github.io/soller-ara/", anchor="rm", fill="#405C5B", font=load_font(29))
    image.save(path, "JPEG", quality=92, optimize=True)
    return f"{IMAGE_BASE}/{post_id}.jpg"


def success_pairs(log: dict) -> set[tuple[str, str]]:
    pairs: set[tuple[str, str]] = set()
    for entry in log.get("entries") or []:
        if entry.get("status") == "success" and entry.get("post_id") and entry.get("platform"):
            pairs.add((str(entry["post_id"]), str(entry["platform"])))
    return pairs


def save_queue(payload: dict) -> None:
    QUEUE_FILE.parent.mkdir(parents=True, exist_ok=True)
    QUEUE_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    config = load_json(CONFIG_FILE, {"enabled": False})
    if not config.get("enabled"):
        save_queue({"version": 1, "enabled": False, "entries": []})
        print("SOCIAL_AUTO: desactivat; cua buida.")
        return 0

    posts_payload = load_json(POSTS_FILE, {"posts": []})
    log = load_json(LOG_FILE, {"entries": []})
    moderation = load_json(MODERATION_FILE, {"hidden_post_ids": []})
    source_payload = load_json(SOURCES_FILE, {"sources": []})

    hidden = set(moderation.get("hidden_post_ids") or [])
    active_sources = {
        str(item.get("id"))
        for item in (source_payload.get("sources") or [])
        if item.get("id") and item.get("enabled", True) is not False
    }

    global_platforms = config.get("platforms") or {}
    categories = config.get("categories") or {}
    source_rules = config.get("sources") or {}
    max_age = int(config.get("max_age_hours", 6) or 6)
    max_posts = max(1, int(config.get("max_posts_per_run", 3) or 3))
    one_per_source = bool(config.get("one_post_per_source_per_run", True))
    now = datetime.now(timezone.utc)
    threshold = now - timedelta(hours=max_age)
    watch_threshold = now - timedelta(hours=24)

    candidates: list[dict] = []
    for post in posts_payload.get("posts") or []:
        post_id = str(post.get("id") or "")
        source_id = str(post.get("source_id") or "")
        category = str(post.get("category") or "news")
        watched = post.get("watch_instagram") is True
        if not post_id or post.get("source_type") == "own" or not alert_can_be_published(post, now):
            continue
        if post_id in hidden or not (post.get("watch_active") is True if watched else source_id in active_sources):
            continue
        if categories.get(category, True) is False:
            continue

        published_at = parse_date(post.get("published_at"))
        if published_at is None or not (watch_threshold if watched else threshold) <= published_at <= now:
            continue

        rules = {"facebook": True} if watched else source_rules.get(source_id, config.get("new_source_defaults"))
        if not isinstance(rules, dict):
            continue

        platforms: list[str] = []
        for platform in ("facebook", "instagram"):
            if platform == "instagram" and instagram_is_paused(log, now):
                continue
            if watched and platform == "facebook" and facebook_preview_needs_review(log, post_id):
                continue
            if global_platforms.get(platform, False) and rules.get(platform, False):
                if not social_was_published(log, post_id, platform, source_id, str(post.get("url") or "")):
                    platforms.append(platform)
        if not platforms:
            continue

        item = dict(post)
        item["_published_at"] = published_at
        item["_platforms"] = platforms
        candidates.append(item)

    candidates.sort(key=lambda x: x["_published_at"], reverse=True)

    selected: list[dict] = []
    used_sources: set[str] = set()
    for post in candidates:
        source_id = str(post.get("source_id") or "")
        if one_per_source and source_id in used_sources:
            continue
        used_sources.add(source_id)
        selected.append(post)
        if len(selected) >= max_posts:
            break

    queue_entries: list[dict] = []
    for post in selected:
        platforms = list(post.pop("_platforms"))
        post.pop("_published_at", None)
        image_url = generate_card(post) if "instagram" in platforms else ""
        queue_entries.append({
            "post_id": post.get("id"),
            "title": post.get("title"),
            "summary": post.get("summary") or "",
            "source": post.get("source"),
            "source_id": post.get("source_id"),
            "source_type": post.get("source_type"),
            "category": post.get("category"),
            "language": post.get("language"),
            "published_at": post.get("published_at"),
            **{key: post[key] for key in ("alert_status", "alert_valid_from", "alert_valid_until") if key in post},
            "original_url": post.get("url"),
            "content_policy": post.get("content_policy"),
            "rights_status": post.get("rights_status"),
            "platforms": platforms,
            "image_url": image_url,
            **({"watch_instagram": True} if post.get("watch_instagram") else {}),
        })

    payload = {
        "version": 1,
        "enabled": True,
        "generated_at": datetime.now(timezone.utc).isoformat() if queue_entries else None,
        "entries": queue_entries,
    }
    save_queue(payload)
    print(f"SOCIAL_AUTO: {len(queue_entries)} publicacions preparades.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
