#!/usr/bin/env python3
"""Build the full-archive gallery catalog (~5,749 works) from SQLite + TMDB.

Reads all gallery-eligible works (`tv`, `movies`, `animation`, `documentaries`,
`variety`, `courses`) from `data/dialogue_fts.sqlite`, reuses curated works &
quotes from `renren/data/gallery-pilot.json` plus local caches under scratch,
fetches missing TMDB details behind a strict <= 9.0 RPS global rate limiter
into a resumable JSONL cache, and writes `renren/data/gallery-catalog.json`.
"""

from __future__ import annotations

import json
import math
import os
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_gallery_pilot import (
    CATALOG_PATH,
    COURSE_METADATA,
    ENV_PATH,
    PINNED_HERO_RELS,
    TMDB_GENRE_EN,
    load_env,
    parse_year,
)

WORKSPACE_ROOT = Path("/home/Maple/code/renren-is-everyone")
DB_PATH = WORKSPACE_ROOT / "data/dialogue_fts.sqlite"
PILOT_PATH = WORKSPACE_ROOT / "renren/data/gallery-pilot.json"
OUTPUT_PATH = WORKSPACE_ROOT / "renren/data/gallery-catalog.json"

TMDB_CACHE_DIR = Path(
    "/home/Maple/.gemini/antigravity/brain/aa587262-6d52-46aa-b4b1-188ef96aa7c2/scratch/tmdb_cache"
)
ZH_TITLES_CACHE = TMDB_CACHE_DIR / "zh_titles.jsonl"
GALLERY_DETAILS_CACHE = TMDB_CACHE_DIR / "gallery_details.jsonl"

GALLERY_CATEGORIES = ("tv", "movies", "animation", "documentaries", "variety", "courses")
DEFAULT_RPS = 9.0
MAX_WORKERS = 6


class GlobalRateLimiter:
    """Thread-safe token-spacing rate limiter capped strictly below 10 RPS."""

    def __init__(self, rps: float = DEFAULT_RPS) -> None:
        self._interval = 1.0 / max(rps, 0.1)
        self._lock = threading.Lock()
        self._next_time = 0.0

    def acquire(self) -> None:
        with self._lock:
            now = time.monotonic()
            if now < self._next_time:
                sleep_for = self._next_time - now
                self._next_time += self._interval
            else:
                sleep_for = 0.0
                self._next_time = now + self._interval
        if sleep_for > 0:
            time.sleep(sleep_for)


class PooledTmdbClient:
    """Thread-safe rate-limited TMDB v3 detail fetcher."""

    def __init__(
        self,
        access_token: str | None,
        api_key: str | None,
        rps: float = DEFAULT_RPS,
    ) -> None:
        self.access_token = access_token
        self.api_key = api_key
        self.limiter = GlobalRateLimiter(rps=rps)
        self.enabled = bool(access_token or api_key)

    def fetch_compact_detail(
        self, tmdb_type: str, tmdb_id: int, allow_fallback: bool
    ) -> tuple[str, dict | None]:
        """Fetch compact TMDB detail dict. Retries alternate media type on 404 if allowed."""
        order = [tmdb_type]
        if allow_fallback:
            order.append("movie" if tmdb_type == "tv" else "tv")

        for cur_type in order:
            raw = self._request_detail(cur_type, tmdb_id)
            if raw is not None:
                return cur_type, _compact_detail(cur_type, raw)
        return tmdb_type, None

    def _request_detail(self, tmdb_type: str, tmdb_id: int) -> dict | None:
        if not self.enabled or tmdb_type not in ("movie", "tv"):
            return None

        params: dict[str, str] = {
            "language": "zh-CN",
            "append_to_response": "translations,external_ids",
        }
        headers = {
            "Accept": "application/json",
            "User-Agent": "renren-gallery-catalog/1.0",
        }
        if self.access_token:
            headers["Authorization"] = f"Bearer {self.access_token}"
        elif self.api_key:
            params["api_key"] = self.api_key

        url = f"https://api.themoviedb.org/3/{tmdb_type}/{tmdb_id}?{urllib.parse.urlencode(params)}"
        for attempt in range(4):
            self.limiter.acquire()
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


def _compact_detail(tmdb_type: str, detail: dict) -> dict:
    """Keep only normalized metadata fields needed for GalleryWork in cache."""
    en_title = ""
    en_overview = None
    en_tagline = None
    zh_overview_fallback = None

    translations = (detail.get("translations") or {}).get("translations") or []
    for tr in translations:
        iso639 = tr.get("iso_639_1")
        iso3166 = tr.get("iso_3166_1")
        tr_data = tr.get("data") or {}
        if iso639 == "en":
            tr_title = (tr_data.get("title") or tr_data.get("name") or "").strip()
            tr_overview = (tr_data.get("overview") or "").strip()
            tr_tagline = (tr_data.get("tagline") or "").strip()
            if iso3166 == "US" or not en_overview:
                if tr_title:
                    en_title = tr_title
                if tr_overview:
                    en_overview = tr_overview
                if not en_tagline and tr_tagline:
                    en_tagline = tr_tagline
        elif not zh_overview_fallback and iso639 == "zh":
            tr_overview = (tr_data.get("overview") or "").strip()
            if tr_overview:
                zh_overview_fallback = tr_overview

    genres = [
        {"id": g.get("id"), "name": (g.get("name") or "").strip()}
        for g in (detail.get("genres") or [])
        if (g.get("name") or "").strip()
    ]

    return {
        "tmdb_type": tmdb_type,
        "tmdb_id": int(detail.get("id") or 0),
        "title": (detail.get("title") or "").strip() or None,
        "name": (detail.get("name") or "").strip() or None,
        "original_title": (detail.get("original_title") or "").strip() or None,
        "original_name": (detail.get("original_name") or "").strip() or None,
        "overview": (detail.get("overview") or "").strip() or None,
        "tagline": (detail.get("tagline") or "").strip() or None,
        "poster_path": detail.get("poster_path"),
        "backdrop_path": detail.get("backdrop_path"),
        "vote_average": detail.get("vote_average"),
        "genres": genres,
        "origin_country": list(detail.get("origin_country") or []),
        "production_countries": [
            c.get("iso_3166_1")
            for c in (detail.get("production_countries") or [])
            if c.get("iso_3166_1")
        ],
        "first_air_date": detail.get("first_air_date"),
        "last_air_date": detail.get("last_air_date"),
        "release_date": detail.get("release_date"),
        "status": detail.get("status"),
        "number_of_seasons": detail.get("number_of_seasons"),
        "imdb_id": (detail.get("external_ids") or {}).get("imdb_id") or None,
        "en_title": en_title or None,
        "en_overview": en_overview,
        "en_tagline": en_tagline,
        "zh_overview_fallback": zh_overview_fallback,
    }


def derive_folder_rel(category: str, min_path: str) -> str:
    """Derive work directory relative to SUBTITLE_DIR from a sample file path."""
    parts = min_path.split("/")
    if (
        category in ("tv", "movies")
        and len(parts) >= 3
        and (parts[1] == "0-9" or (len(parts[1]) == 1 and parts[1].isalpha()))
    ):
        return "/".join(parts[:3])
    return "/".join(parts[:2])


def load_sqlite_works() -> tuple[list[dict], int]:
    """Read all gallery-eligible works and total subtitle file count from SQLite."""
    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    try:
        total_files = int(con.execute("SELECT COUNT(*) FROM files").fetchone()[0])
        rows = con.execute(
            """
            SELECT
              category,
              slug,
              MAX(tmdb_id) AS tmdb_id,
              MAX(title_en) AS title_en,
              MAX(title_zh) AS title_zh,
              MAX(year) AS year,
              COUNT(*) AS file_count,
              COUNT(DISTINCT season) AS season_count,
              MIN(path) AS sample_path
            FROM files
            WHERE category IN ('tv', 'movies', 'animation', 'documentaries', 'variety', 'courses')
            GROUP BY category, slug
            """
        ).fetchall()
    finally:
        con.close()

    works = []
    for cat, slug, tmdb_id, title_en, title_zh, year, file_count, season_count, sample_path in rows:
        works.append(
            {
                "category": cat,
                "slug": slug,
                "tmdb_id": int(tmdb_id) if tmdb_id is not None else None,
                "title_en": (title_en or "").strip() or slug.replace("-", " ").title(),
                "title_zh": (title_zh or "").strip(),
                "year": int(year) if year is not None else None,
                "subtitle_count": int(file_count),
                "season_count": max(int(season_count or 0), 1 if file_count > 0 else 0),
                "folder_rel": derive_folder_rel(cat, sample_path),
            }
        )
    return works, total_files


def load_auxiliary_caches() -> tuple[
    dict[tuple[str, str], dict],
    dict[tuple[str, int], dict],
    dict[str, dict],
    dict[str, dict],
]:
    """Load work_titles_catalog, zh_titles, pilot works, and gallery_details cache."""
    cat_by_cs: dict[tuple[str, str], dict] = {}
    if CATALOG_PATH.is_file():
        raw_cat = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
        for entry in raw_cat.values():
            cat_by_cs[(entry["category"], entry["slug"])] = entry

    zh_by_tmdb: dict[tuple[str, int], dict] = {}
    if ZH_TITLES_CACHE.is_file():
        with ZH_TITLES_CACHE.open(encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                obj = json.loads(line)
                ttype = obj.get("tmdb_type")
                tid = obj.get("tmdb_id")
                if ttype and tid:
                    zh_by_tmdb[(ttype, int(tid))] = obj

    pilot_by_rel: dict[str, dict] = {}
    if PILOT_PATH.is_file():
        pilot_data = json.loads(PILOT_PATH.read_text(encoding="utf-8"))
        for w in pilot_data.get("works") or []:
            if w.get("relPath"):
                pilot_by_rel[w["relPath"]] = w

    details_cache: dict[str, dict] = {}
    if GALLERY_DETAILS_CACHE.is_file():
        with GALLERY_DETAILS_CACHE.open(encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                key = obj.get("cache_key")
                if key:
                    details_cache[key] = obj

    return cat_by_cs, zh_by_tmdb, pilot_by_rel, details_cache


def resolve_tmdb_target(row: dict, cat_entry: dict | None, pilot: dict | None) -> tuple[str | None, int | None, bool]:
    """Determine (tmdb_type, tmdb_id, allow_fallback) for a work row."""
    if row["category"] == "courses":
        return None, None, False
    tmdb_id = row["tmdb_id"] or (cat_entry.get("tmdb_id") if cat_entry else None) or (pilot.get("tmdbId") if pilot else None)
    if not tmdb_id:
        return None, None, False

    tmdb_type = (
        (pilot.get("tmdbType") if pilot else None)
        or (cat_entry.get("tmdb_type") if cat_entry else None)
    )
    allow_fallback = False
    if tmdb_type not in ("movie", "tv"):
        tmdb_type = "movie" if row["category"] == "movies" else "tv"
        allow_fallback = row["category"] in ("documentaries", "variety", "animation")
    return tmdb_type, int(tmdb_id), allow_fallback


def build_work_from_sources(
    row: dict,
    cat_entry: dict | None,
    zh_entry: dict | None,
    pilot: dict | None,
    detail: dict | None,
    tmdb_type: str | None,
    tmdb_id: int | None,
    fetched_at: str,
) -> dict:
    """Assemble a normalized GalleryWork record matching renren/src/lib/gallery-types.ts."""
    cat = row["category"]
    slug = row["slug"]
    wid = f"{cat}/{slug}"
    rel = row["folder_rel"]

    if pilot:
        work = dict(pilot)
        work["id"] = wid
        work["slug"] = slug
        work["subtitleCount"] = row["subtitle_count"]
        work["seasonCount"] = max(int(pilot.get("seasonCount") or 1), row["season_count"])
        work["relPath"] = rel
        return work

    aliases_seen: list[str] = []
    aliases_set: set[str] = set()
    for src in (
        (cat_entry or {}).get("aliases") or [],
        (zh_entry or {}).get("aliases_zh") or [],
        (zh_entry or {}).get("aliases_en") or [],
    ):
        for a in src:
            s = str(a).strip()
            if s and s not in aliases_set:
                aliases_set.add(s)
                aliases_seen.append(s)

    title_zh = row["title_zh"] or ((cat_entry or {}).get("title_zh") or "").strip()
    title_en = row["title_en"]
    original_title = (
        (zh_entry or {}).get("original_title")
        or (cat_entry or {}).get("original_title")
        or title_en
    )
    overview_zh: str | None = None
    overview_en: str | None = None
    tagline: str | None = None
    poster_path: str | None = None
    backdrop_path: str | None = None
    vote_average: float | None = None
    genres_zh: list[str] = []
    genres_en: list[str] = []
    origin_countries: list[str] = []
    year = row["year"]
    end_year: int | None = None
    imdb_id: str | None = None
    season_count = row["season_count"]
    eff_type = tmdb_type

    if detail and not detail.get("not_found"):
        eff_type = detail.get("tmdb_type") or eff_type
        title_zh = (detail.get("title") or detail.get("name") or title_zh).strip()
        original_title = (
            detail.get("original_title")
            or detail.get("original_name")
            or original_title
        ).strip()
        overview_zh = detail.get("overview") or detail.get("zh_overview_fallback")
        overview_en = detail.get("en_overview")
        tagline = detail.get("tagline") or detail.get("en_tagline")
        poster_path = detail.get("poster_path")
        backdrop_path = detail.get("backdrop_path")
        vote_raw = detail.get("vote_average")
        if isinstance(vote_raw, (int, float)) and vote_raw > 0:
            vote_average = round(float(vote_raw), 1)

        if detail.get("en_title"):
            title_en = str(detail["en_title"]).strip()

        for g in detail.get("genres") or []:
            g_name = (g.get("name") or "").strip()
            g_id = g.get("id")
            if g_name:
                genres_zh.append(g_name)
            if isinstance(g_id, int) and g_id in TMDB_GENRE_EN:
                genres_en.append(TMDB_GENRE_EN[g_id])
            elif g_name:
                genres_en.append(g_name)

        if eff_type == "tv":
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
            origin_countries = list(detail.get("production_countries") or [])
            year = parse_year(detail.get("release_date")) or year

        imdb_id = detail.get("imdb_id")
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
        display_title = title_zh or title_en
        overview_zh = f"收录自人人字幕组公开课档案的《{display_title}》中英课程字幕。"
        overview_en = f"Subtitle archive for the open lecture series {title_en}, translated and preserved by volunteer contributors."

    record = {
        "id": wid,
        "category": cat,
        "slug": slug,
        "relPath": rel,
        "titleZh": title_zh or title_en,
        "titleEn": title_en,
        "originalTitle": original_title,
        "aliases": aliases_seen[:12],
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
        "seasonCount": season_count,
        "subtitleCount": row["subtitle_count"],
        "isHeroFeatured": False,
        "featuredQuote": None,
        "fetchedAt": fetched_at,
    }
    if eff_type:
        record["tmdbType"] = eff_type
    if tmdb_id:
        record["tmdbId"] = tmdb_id
    if imdb_id:
        record["imdbId"] = imdb_id
    return record


def curation_sort_key(work: dict, pinned_rank: dict[str, int]) -> tuple:
    """Sort pinned hero works first, then postered/rated/subtitle-rich works."""
    rel = work["relPath"]
    if rel in pinned_rank:
        return (0, pinned_rank[rel], 0, 0, 0.0, 0, "")
    has_poster = 1 if work.get("posterPath") else 0
    has_backdrop = 1 if work.get("backdropPath") else 0
    vote = float(work.get("voteAverage") or 0.0)
    subs = int(work.get("subtitleCount") or 0)
    score = vote * math.log1p(subs)
    return (1, 0, -has_poster, -has_backdrop, -score, -subs, work["slug"])


def main() -> None:
    env = load_env(ENV_PATH)
    client = PooledTmdbClient(
        access_token=env.get("TMDB_ACCESS_TOKEN"),
        api_key=env.get("TMDB_API_KEY"),
        rps=DEFAULT_RPS,
    )
    if not client.enabled:
        raise RuntimeError("Missing TMDB credentials in .env; cannot fetch missing metadata.")

    sqlite_works, total_files = load_sqlite_works()
    cat_by_cs, zh_by_tmdb, pilot_by_rel, details_cache = load_auxiliary_caches()
    print(
        f"Loaded {len(sqlite_works)} works from SQLite ({total_files} files), "
        f"{len(pilot_by_rel)} pilot works, {len(details_cache)} cached TMDB details."
    )

    to_fetch: dict[str, tuple[str, int, bool]] = {}
    targets: list[tuple[dict, str | None, int | None, dict | None, dict | None, dict | None]] = []

    for row in sqlite_works:
        cat_entry = cat_by_cs.get((row["category"], row["slug"]))
        pilot = pilot_by_rel.get(row["folder_rel"])
        ttype, tid, allow_fb = resolve_tmdb_target(row, cat_entry, pilot)
        zh_entry = zh_by_tmdb.get((ttype, tid)) if (ttype and tid) else None
        if not pilot and ttype and tid:
            ckey = f"{ttype}:{tid}"
            alt_key = f"{'movie' if ttype == 'tv' else 'tv'}:{tid}"
            if ckey not in details_cache and not (allow_fb and alt_key in details_cache):
                to_fetch[ckey] = (ttype, tid, allow_fb)
        targets.append((row, ttype, tid, cat_entry, zh_entry, pilot))

    print(f"Fetching {len(to_fetch)} missing TMDB details at <= {DEFAULT_RPS} RPS...")
    TMDB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_lock = threading.Lock()
    if to_fetch:
        completed = 0
        with GALLERY_DETAILS_CACHE.open("a", encoding="utf-8") as cache_fh:
            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
                futures = {
                    pool.submit(client.fetch_compact_detail, ttype, tid, allow_fb): (ckey, ttype, tid)
                    for ckey, (ttype, tid, allow_fb) in to_fetch.items()
                }
                for fut in as_completed(futures):
                    orig_ckey, orig_type, orig_id = futures[fut]
                    try:
                        eff_type, compact = fut.result()
                    except Exception:
                        eff_type, compact = orig_type, None
                    entry = (
                        {"cache_key": orig_ckey, **compact}
                        if compact is not None
                        else {"cache_key": orig_ckey, "tmdb_type": eff_type, "tmdb_id": orig_id, "not_found": True}
                    )
                    with cache_lock:
                        details_cache[orig_ckey] = entry
                        cache_fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
                        completed += 1
                        if completed % 250 == 0 or completed == len(to_fetch):
                            cache_fh.flush()
                            print(f"TMDB progress: {completed}/{len(to_fetch)}")

    fetched_at = datetime.now(UTC).isoformat()
    works: list[dict] = []
    for row, ttype, tid, cat_entry, zh_entry, pilot in targets:
        ckey = f"{ttype}:{tid}" if (ttype and tid) else None
        alt_key = f"{'movie' if ttype == 'tv' else 'tv'}:{tid}" if tid else None
        detail = details_cache.get(ckey) if ckey else None
        if detail is None and alt_key:
            detail = details_cache.get(alt_key)
        works.append(
            build_work_from_sources(row, cat_entry, zh_entry, pilot, detail, ttype, tid, fetched_at)
        )

    pinned_rank = {rel: idx for idx, rel in enumerate(PINNED_HERO_RELS)}
    works.sort(key=lambda w: curation_sort_key(w, pinned_rank))

    assert works and works[0]["relPath"] == "movies/P/pulp-fiction-1994", "Expected Pulp Fiction #1"

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = OUTPUT_PATH.with_suffix(".json.tmp")
    payload = {
        "generatedAt": fetched_at,
        "totalArchiveWorks": len(works),
        "totalArchiveSubtitles": total_files,
        "works": works,
    }
    tmp_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp_path, OUTPUT_PATH)

    posters = sum(1 for w in works if w.get("posterPath"))
    backdrops = sum(1 for w in works if w.get("backdropPath"))
    print(
        f"Wrote {OUTPUT_PATH} ({OUTPUT_PATH.stat().st_size / (1024 * 1024):.2f} MiB): "
        f"{len(works)} works, {posters} posters, {backdrops} backdrops, {total_files} subtitles."
    )


if __name__ == "__main__":
    main()
