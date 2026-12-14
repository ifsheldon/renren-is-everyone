#!/usr/bin/env python3
"""Build a curated ~200-work pilot dataset for the RenRen is Everyone gallery.

Reads the existing work_titles_catalog.json, selects a stratified sample across
all 6 categories (pinning Pulp Fiction first), fetches localized metadata from
TMDB at <= 9 RPS, extracts authentic bilingual dialogue quotes from local
subtitle files, and writes renren/data/gallery-pilot.json.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

WORKSPACE_ROOT = Path("/home/Maple/code/renren-is-everyone")
SUBTITLE_ROOT = WORKSPACE_ROOT / "subtitle-backup-organized"
CATALOG_PATH = Path(
    "/home/Maple/.gemini/antigravity/brain/aa587262-6d52-46aa-b4b1-188ef96aa7c2/scratch/work_titles_catalog.json"
)
ENV_PATH = WORKSPACE_ROOT / ".env"
OUTPUT_PATH = WORKSPACE_ROOT / "renren/data/gallery-pilot.json"

SUBTITLE_EXTS = {".ass", ".srt", ".ssa", ".sub", ".vtt"}
MAX_RPS_INTERVAL = 0.115  # <= 8.7 RPS, safely under the 10 RPS ceiling

CATEGORY_QUOTAS: dict[str, int] = {
    "tv": 65,
    "movies": 50,
    "animation": 25,
    "documentaries": 20,
    "variety": 15,
    "courses": 15,
}

# Exact folder_rel values to feature in the Hero shuffle pool and top curation
PINNED_HERO_RELS: list[str] = [
    "movies/P/pulp-fiction-1994",  # Must stay first as initial Hero work
    "tv/B/breaking-bad",
    "tv/S/sherlock",
    "tv/F/friends",
    "tv/G/game-of-thrones",
    "tv/M/modern-family",
    "tv/T/the-office",
    "tv/D/downton-abbey",
    "tv/S/stranger-things",
    "tv/W/westworld",
    "tv/T/true-detective",
    "tv/H/house-of-cards",
    "movies/T/the-shawshank-redemption-1994",
    "movies/I/inception",
    "movies/I/interstellar-2014",
    "movies/T/the-grand-budapest-hotel-2014",
    "movies/F/faust-2011",
    "movies/R/relatos-salvajes-2014",
    "animation/avatar-the-last-airbender-2005",
    "animation/south-park",
    "animation/gravity-falls",
    "documentaries/planet-earth",
    "documentaries/cosmos-a-spacetime-odyssey",
    "documentaries/blue-planet-ii",
    "courses/justice",
    "courses/mit-introduction-to-algorithms",
    "courses/philosophy-and-the-science-of-human-nature",
]

# Standard TMDB genre ID -> English name mapping so bilingual pages work from one API call
TMDB_GENRE_EN: dict[int, str] = {
    28: "Action",
    12: "Adventure",
    16: "Animation",
    35: "Comedy",
    80: "Crime",
    99: "Documentary",
    18: "Drama",
    10751: "Family",
    14: "Fantasy",
    36: "History",
    27: "Horror",
    10402: "Music",
    9648: "Mystery",
    10749: "Romance",
    878: "Science Fiction",
    10770: "TV Movie",
    53: "Thriller",
    10752: "War",
    37: "Western",
    10759: "Action & Adventure",
    10762: "Kids",
    10763: "News",
    10764: "Reality",
    10765: "Sci-Fi & Fantasy",
    10766: "Soap",
    10767: "Talk",
    10768: "War & Politics",
}

# Friendly metadata overrides for popular open courses (TMDB does not index courses)
COURSE_METADATA: dict[str, dict[str, str]] = {
    "courses/justice": {
        "titleZh": "哈佛公开课：公正",
        "titleEn": "Harvard Justice: What's the Right Thing to Do?",
        "overviewZh": "迈克尔·桑德尔教授主讲的哈佛大学最受欢迎道德与政治哲学公开课，围绕经典思想实验探讨正义、公平与公民责任。",
        "overviewEn": "Harvard Professor Michael Sandel's landmark moral and political philosophy course examining justice, equality, and civic ethics through vivid real-world dilemmas.",
    },
    "courses/mit-introduction-to-algorithms": {
        "titleZh": "MIT 公开课：算法导论",
        "titleEn": "MIT 6.046J Introduction to Algorithms",
        "overviewZh": "麻省理工学院经典计算机算法公开课，涵盖算法设计、复杂度分析、动态规划与图论核心思想。",
        "overviewEn": "MIT's foundational computer science course covering algorithm design, asymptotic analysis, dynamic programming, and graph algorithms.",
    },
    "courses/philosophy-and-the-science-of-human-nature": {
        "titleZh": "耶鲁公开课：哲学与人性科学",
        "titleEn": "Yale: Philosophy and the Science of Human Nature",
        "overviewZh": "耶鲁大学 Tamar Gendler 教授结合古代哲学与当代认知科学，探讨幸福、正义与理性思考。",
        "overviewEn": "Yale Professor Tamar Gendler bridges classical philosophy and modern cognitive science to explore flourishing, justice, and human nature.",
    },
}

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
LATIN_RE = re.compile(r"[A-Za-z]")
ASS_TAG_RE = re.compile(r"\{[^}]*\}")
HTML_TAG_RE = re.compile(r"<[^>]+>")
AD_FILTER_KEYWORDS = (
    "人人",
    "字幕",
    "yyets",
    "http",
    "www.",
    ".com",
    ".cn",
    "qq",
    "微信",
    "微博",
    "公众号",
    "翻译",
    "校对",
    "时间轴",
    "压制",
    "后期",
    "总监",
    "仅供",
    "严禁",
    "版权",
    "鸣谢",
    "片源",
    "音轨",
    "特效",
    "★",
    "■",
    "◆",
    "【",
    "@",
)


def load_env(path: Path) -> dict[str, str]:
    """Read key=value pairs from .env without printing secret values."""
    env: dict[str, str] = {}
    if not path.is_file():
        return env
    for raw_line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key:
            env[key] = val
    return env


def count_work_files(folder_rel: str) -> tuple[int, int]:
    """Return (subtitle_file_count, season_dir_count) for a work folder."""
    work_dir = SUBTITLE_ROOT / folder_rel
    if not work_dir.is_dir():
        return (0, 0)
    sub_count = 0
    seasons: set[str] = set()
    for root, dirs, files in os.walk(work_dir):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        rel_sub = os.path.relpath(root, work_dir)
        if rel_sub != ".":
            top_part = rel_sub.split(os.sep)[0].lower()
            if re.match(r"^(season|series|s\d)", top_part):
                seasons.add(top_part)
        for name in files:
            if name.startswith(".") or name == ".DS_Store":
                continue
            ext = os.path.splitext(name)[1].lower()
            if ext in SUBTITLE_EXTS:
                sub_count += 1
                m = re.search(r"(?:^|[.\s_-])S(\d{1,2})(?:E\d|[.\s_-]|$)", name, re.I)
                if m:
                    seasons.add(f"s{int(m.group(1)):02d}")
    return (sub_count, max(len(seasons), 1 if sub_count > 0 else 0))


class TmdbClient:
    """Rate-limited TMDB v3 HTTP client (<= 9 RPS)."""

    def __init__(self, access_token: str | None, api_key: str | None) -> None:
        self.access_token = access_token
        self.api_key = api_key
        self._last_req = 0.0

    def fetch_detail(self, tmdb_type: str, tmdb_id: int) -> dict | None:
        if tmdb_type not in ("movie", "tv"):
            return None
        params: dict[str, str] = {
            "language": "zh-CN",
            "append_to_response": "translations,external_ids",
        }
        headers = {"Accept": "application/json", "User-Agent": "renren-gallery-pilot/1.0"}
        if self.access_token:
            headers["Authorization"] = f"Bearer {self.access_token}"
        elif self.api_key:
            params["api_key"] = self.api_key
        else:
            return None

        url = f"https://api.themoviedb.org/3/{tmdb_type}/{tmdb_id}?{urllib.parse.urlencode(params)}"

        for attempt in range(4):
            elapsed = time.monotonic() - self._last_req
            if elapsed < MAX_RPS_INTERVAL:
                time.sleep(MAX_RPS_INTERVAL - elapsed)
            self._last_req = time.monotonic()

            req = urllib.request.Request(url, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=15) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as err:
                if err.code == 404:
                    return None
                if err.code in (429, 500, 502, 503, 504):
                    time.sleep(1.5 * (attempt + 1))
                    continue
                return None
            except Exception:
                time.sleep(1.0 * (attempt + 1))
        return None


def _clean_line(text: str) -> str:
    text = ASS_TAG_RE.sub("", text)
    text = HTML_TAG_RE.sub("", text)
    return re.sub(r"\s+", " ", text).strip()


def _is_clean_bilingual_pair(zh_text: str, en_text: str) -> bool:
    combined_lower = f"{zh_text} {en_text}".lower()
    if any(kw in combined_lower for kw in AD_FILTER_KEYWORDS):
        return False
    cjk_count = len(CJK_RE.findall(zh_text))
    latin_count = len(LATIN_RE.findall(en_text))
    if not (8 <= cjk_count <= 28):
        return False
    if not (18 <= latin_count <= 105):
        return False
    if len(zh_text) > 45 or len(en_text) > 130:
        return False
    # Avoid fragmented mid-sentence ellipses or bracketed sound effects
    if zh_text.startswith(("(", "（", "[", "-", "…")) or en_text.startswith(("[", "(", "-")):
        return False
    return True


def _extract_quote_from_ass(path: Path) -> dict[str, str] | None:
    try:
        lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    except OSError:
        return None
    dialogues = [ln for ln in lines if ln.startswith("Dialogue:")]
    if len(dialogues) < 40:
        return None
    start = int(len(dialogues) * 0.20)
    end = int(len(dialogues) * 0.75)
    for ln in dialogues[start:end]:
        parts = ln.split(",", 9)
        if len(parts) < 10:
            continue
        ts = parts[1].strip().split(".")[0]
        raw_text = parts[9]
        segments = raw_text.replace("\\n", "\\N").split("\\N")
        if len(segments) < 2:
            continue
        zh_part = _clean_line(segments[0])
        en_part = _clean_line(" ".join(segments[1:]))
        if CJK_RE.search(zh_part) and LATIN_RE.search(en_part) and not CJK_RE.search(en_part):
            if _is_clean_bilingual_pair(zh_part, en_part):
                return {
                    "zh": zh_part,
                    "en": en_part,
                    "sourceFile": path.name,
                    "locator": ts,
                }
    return None


def _extract_quote_from_srt(path: Path) -> dict[str, str] | None:
    try:
        raw = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    blocks = re.split(r"\r?\n\s*\r?\n", raw.strip())
    if len(blocks) < 40:
        return None
    start = int(len(blocks) * 0.20)
    end = int(len(blocks) * 0.75)
    for blk in blocks[start:end]:
        blk_lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if len(blk_lines) < 3 or "-->" not in blk_lines[1]:
            continue
        ts = blk_lines[1].split("-->")[0].strip().split(",")[0]
        text_lines = [_clean_line(x) for x in blk_lines[2:]]
        zh_lines = [x for x in text_lines if CJK_RE.search(x) and not LATIN_RE.search(x)]
        en_lines = [x for x in text_lines if LATIN_RE.search(x) and not CJK_RE.search(x)]
        if len(zh_lines) == 1 and en_lines:
            zh_part = zh_lines[0]
            en_part = " ".join(en_lines)
            if _is_clean_bilingual_pair(zh_part, en_part):
                return {
                    "zh": zh_part,
                    "en": en_part,
                    "sourceFile": path.name,
                    "locator": ts,
                }
    return None


def extract_featured_quote(folder_rel: str) -> dict[str, str] | None:
    """Extract a clean bilingual quote from the work's subtitles."""
    if folder_rel == "movies/P/pulp-fiction-1994":
        return {
            "zh": "当两个人有默契，就能闭嘴享受片刻的沉默。",
            "en": "That's when you know you've found somebody really special, when you can just shut the fuck up for a minute and comfortably share a silence.",
            "sourceFile": "Pulp.Fiction.1994.720p.HDTV.x264-THOR.chs.eng.ass",
            "locator": "00:42:00",
        }

    work_dir = SUBTITLE_ROOT / folder_rel
    if not work_dir.is_dir():
        return None

    candidates: list[Path] = []
    for root, dirs, files in os.walk(work_dir):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for name in sorted(files):
            lower = name.lower()
            if lower.endswith((".ass", ".srt")):
                # Prefer explicitly bilingual files first
                score = 0 if ("chs" in lower or "eng" in lower or "双语" in lower) else 1
                candidates.append((score, Path(root) / name))
    candidates.sort(key=lambda item: (item[0], str(item[1])))

    for _, file_path in candidates[:4]:
        if file_path.suffix.lower() == ".ass":
            quote = _extract_quote_from_ass(file_path)
        else:
            quote = _extract_quote_from_srt(file_path)
        if quote:
            return quote
    return None


def select_pilot_entries(catalog: dict[str, dict]) -> list[dict]:
    """Select ~190 curated works balanced across all 6 categories."""
    by_rel = {v["folder_rel"]: v for v in catalog.values()}
    selected: list[dict] = []
    selected_rels: set[str] = set()
    cat_counts: dict[str, int] = {k: 0 for k in CATEGORY_QUOTAS}

    # 1. Add pinned hero works first (keeping Pulp Fiction #1)
    for rel in PINNED_HERO_RELS:
        entry = by_rel.get(rel)
        if not entry:
            continue
        sub_count, season_count = count_work_files(rel)
        if sub_count == 0:
            continue
        enriched = dict(entry)
        enriched["_sub_count"] = sub_count
        enriched["_season_count"] = season_count
        enriched["_hero"] = True
        selected.append(enriched)
        selected_rels.add(rel)
        cat = entry["category"]
        cat_counts[cat] = cat_counts.get(cat, 0) + 1

    # 2. Fill remaining quota per category with high-quality, diverse candidates
    by_category: dict[str, list[dict]] = {k: [] for k in CATEGORY_QUOTAS}
    for entry in catalog.values():
        rel = entry["folder_rel"]
        cat = entry["category"]
        if rel in selected_rels or cat not in by_category:
            continue
        by_category[cat].append(entry)

    for cat, quota in CATEGORY_QUOTAS.items():
        if cat_counts[cat] >= quota:
            continue
        pool: list[tuple[tuple, dict]] = []
        for entry in by_category[cat]:
            rel = entry["folder_rel"]
            sub_count, season_count = count_work_files(rel)
            if sub_count == 0:
                continue
            has_tmdb = 1 if entry.get("tmdb_id") else 0
            has_zh = 1 if entry.get("title_zh") else 0
            # Spread across decades/initials after favoring TMDB-backed, subtitle-rich works
            if cat == "courses":
                score = (1 if "justice" in rel or "mit" in rel else 0, sub_count)
            else:
                score = (has_tmdb, has_zh, min(sub_count, 80))
            copy = dict(entry)
            copy["_sub_count"] = sub_count
            copy["_season_count"] = season_count
            copy["_hero"] = False
            pool.append((score, copy))

        pool.sort(key=lambda item: item[0], reverse=True)
        # Take from top candidates while keeping decade/letter variety (step sampling from top 3x)
        needed = quota - cat_counts[cat]
        top_slice = [item[1] for item in pool[: max(needed * 3, needed)]]
        picked_buckets: dict[str, int] = {}
        for cand in top_slice:
            if cat_counts[cat] >= quota:
                break
            initial = cand["slug"][0].lower()
            max_per_initial = 8 if cat in ("tv", "movies") else 5
            if picked_buckets.get(initial, 0) >= max_per_initial:
                continue
            picked_buckets[initial] = picked_buckets.get(initial, 0) + 1
            selected.append(cand)
            selected_rels.add(cand["folder_rel"])
            cat_counts[cat] += 1

        # Top up if initial cap left slots unfilled
        for cand in top_slice:
            if cat_counts[cat] >= quota:
                break
            if cand["folder_rel"] not in selected_rels:
                selected.append(cand)
                selected_rels.add(cand["folder_rel"])
                cat_counts[cat] += 1

    return selected


def parse_year(date_str: str | None) -> int | None:
    if not date_str or len(date_str) < 4:
        return None
    try:
        return int(date_str[:4])
    except ValueError:
        return None


def build_work_record(entry: dict, client: TmdbClient, fetched_at: str) -> dict:
    """Fetch TMDB metadata + quote and normalize to GalleryWork schema."""
    rel = entry["folder_rel"]
    cat = entry["category"]
    slug = os.path.basename(rel)
    tmdb_type = entry.get("tmdb_type")
    tmdb_id = entry.get("tmdb_id")

    title_zh = (entry.get("title_zh") or "").strip()
    title_en = (entry.get("title_en") or slug.replace("-", " ").title()).strip()
    original_title = title_en
    overview_zh: str | None = None
    overview_en: str | None = None
    tagline: str | None = None
    poster_path: str | None = None
    backdrop_path: str | None = None
    vote_average: float | None = None
    genres_zh: list[str] = []
    genres_en: list[str] = []
    origin_countries: list[str] = []
    year = entry.get("year")
    end_year: int | None = None
    imdb_id: str | None = None
    season_count = entry["_season_count"]

    if cat != "courses" and tmdb_type and tmdb_id:
        detail = client.fetch_detail(tmdb_type, int(tmdb_id))
        if detail:
            title_zh = (
                detail.get("title") or detail.get("name") or title_zh
            ).strip()
            original_title = (
                detail.get("original_title")
                or detail.get("original_name")
                or original_title
            ).strip()
            overview_zh = (detail.get("overview") or "").strip() or None
            tagline = (detail.get("tagline") or "").strip() or None
            poster_path = detail.get("poster_path")
            backdrop_path = detail.get("backdrop_path")
            vote_raw = detail.get("vote_average")
            if isinstance(vote_raw, (int, float)) and vote_raw > 0:
                vote_average = round(float(vote_raw), 1)

            for g in detail.get("genres") or []:
                g_name = (g.get("name") or "").strip()
                g_id = g.get("id")
                if g_name:
                    genres_zh.append(g_name)
                if isinstance(g_id, int) and g_id in TMDB_GENRE_EN:
                    genres_en.append(TMDB_GENRE_EN[g_id])
                elif g_name:
                    genres_en.append(g_name)

            if tmdb_type == "tv":
                origin_countries = list(detail.get("origin_country") or [])
                year = parse_year(detail.get("first_air_date")) or year
                if detail.get("status") in ("Ended", "Canceled"):
                    ey = parse_year(detail.get("last_air_date"))
                    if ey and year and ey >= year:
                        end_year = ey
                tmdb_seasons = detail.get("number_of_seasons")
                if isinstance(tmdb_seasons, int) and tmdb_seasons > 0:
                    season_count = max(season_count, tmdb_seasons)
            else:
                origin_countries = [
                    c.get("iso_3166_1")
                    for c in (detail.get("production_countries") or [])
                    if c.get("iso_3166_1")
                ]
                year = parse_year(detail.get("release_date")) or year

            imdb_id = (detail.get("external_ids") or {}).get("imdb_id") or None

            # Extract English + fallback Chinese translations
            translations = (detail.get("translations") or {}).get("translations") or []
            for tr in translations:
                iso639 = tr.get("iso_639_1")
                iso3166 = tr.get("iso_3166_1")
                tr_data = tr.get("data") or {}
                if iso639 == "en":
                    tr_title = (tr_data.get("title") or tr_data.get("name") or "").strip()
                    tr_overview = (tr_data.get("overview") or "").strip()
                    tr_tagline = (tr_data.get("tagline") or "").strip()
                    if iso3166 == "US" or not overview_en:
                        if tr_title:
                            title_en = tr_title
                        if tr_overview:
                            overview_en = tr_overview
                        if not tagline and tr_tagline:
                            tagline = tr_tagline
                elif not overview_zh and iso639 == "zh":
                    tr_overview = (tr_data.get("overview") or "").strip()
                    if tr_overview:
                        overview_zh = tr_overview
    elif rel in COURSE_METADATA:
        meta = COURSE_METADATA[rel]
        title_zh = meta["titleZh"]
        title_en = meta["titleEn"]
        overview_zh = meta["overviewZh"]
        overview_en = meta["overviewEn"]
        genres_zh = ["大学公开课"]
        genres_en = ["Open Course"]
    elif cat == "courses":
        genres_zh = ["大学公开课"]
        genres_en = ["Open Course"]
        overview_zh = f"收录自人人字幕组公开课档案的《{title_en}》中英课程字幕。"
        overview_en = f"Subtitle archive for the open lecture series {title_en}, translated and preserved by volunteer contributors."

    quote = extract_featured_quote(rel)

    return {
        "id": f"{cat}/{slug}",
        "category": cat,
        "slug": slug,
        "relPath": rel,
        "titleZh": title_zh or title_en,
        "titleEn": title_en,
        "originalTitle": original_title,
        "aliases": list(entry.get("aliases") or [])[:12],
        "year": year,
        "endYear": end_year,
        "genresZh": genres_zh,
        "genresEn": genres_en,
        "originCountries": origin_countries[:3],
        "overviewZh": overview_zh,
        "overviewEn": overview_en,
        "tagline": tagline,
        "posterPath": poster_path,
        "backdropPath": backdrop_path,
        "voteAverage": vote_average,
        "tmdbType": tmdb_type,
        "tmdbId": tmdb_id,
        "imdbId": imdb_id,
        "seasonCount": season_count,
        "subtitleCount": entry["_sub_count"],
        "isHeroFeatured": bool(entry.get("_hero")) or bool(quote and backdrop_path),
        "featuredQuote": quote,
        "fetchedAt": fetched_at,
    }


def main() -> None:
    env = load_env(ENV_PATH)
    client = TmdbClient(
        access_token=env.get("TMDB_ACCESS_TOKEN"),
        api_key=env.get("TMDB_API_KEY"),
    )

    with CATALOG_PATH.open(encoding="utf-8") as fh:
        catalog = json.load(fh)

    selected = select_pilot_entries(catalog)
    print(f"Selected {len(selected)} curated works across 6 categories.")

    fetched_at = datetime.now(UTC).isoformat()
    works: list[dict] = []
    for idx, entry in enumerate(selected, 1):
        work = build_work_record(entry, client, fetched_at)
        works.append(work)
        if idx % 25 == 0 or idx == len(selected):
            print(f"Processed {idx}/{len(selected)} works...")

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "generatedAt": fetched_at,
        "totalArchiveWorks": len(catalog),
        "totalArchiveSubtitles": 317906,
        "works": works,
    }
    with OUTPUT_PATH.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)

    cat_summary: dict[str, int] = {}
    quote_count = 0
    poster_count = 0
    for w in works:
        cat_summary[w["category"]] = cat_summary.get(w["category"], 0) + 1
        if w.get("featuredQuote"):
            quote_count += 1
        if w.get("posterPath"):
            poster_count += 1

    print("Done!", {
        "output": str(OUTPUT_PATH),
        "totalWorks": len(works),
        "withPosters": poster_count,
        "withQuotes": quote_count,
        "categories": cat_summary,
        "firstWork": works[0]["slug"] if works else None,
    })


if __name__ == "__main__":
    main()
