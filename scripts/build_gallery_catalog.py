#!/usr/bin/env python3
"""Build full or pilot gallery JSON from a release-indexed SQLite snapshot."""

from __future__ import annotations

import argparse
import json
import math
import re
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from gallery_editorial import (
    COURSE_METADATA,
    PINNED_HERO_RELS,
    TMDB_GENRE_EN,
    _extract_quote_from_ass,
    _extract_quote_from_srt,
    parse_year,
    select_pilot_entries,
)
from tmdb_client import Media, TmdbClient, owned_path, write_json

ROOT = Path(__file__).resolve().parents[1]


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


def make_work(row: dict, detail: dict | None, fetched_at: str) -> dict:
    cat = row["category"]
    rel = row["folder_rel"]
    title_en = row["title_en"] or row["slug"].replace("-", " ").title()
    title_zh = row["title_zh"]
    original_title = title_en
    tmdb_id = row["tmdb_id"]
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
    eff_type = None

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
            if detail.get("status") in ("Ended", "Canceled"):
                ey = parse_year(detail.get("last_air_date"))
                if ey and year and ey >= year:
                    end_year = ey
        else:
            origin_countries = list(detail.get("production_countries") or [])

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
        "id": rel,
        "category": cat,
        "slug": row["slug"],
        "relPath": rel,
        "titleZh": title_zh or title_en,
        "titleEn": title_en,
        "originalTitle": original_title,
        "aliases": [],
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
        "isHeroFeatured": rel in PINNED_HERO_RELS,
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


def _read_editorial(source: Path | None) -> tuple[dict, dict]:
    by_folder, by_media = {}, {}
    if source:
        for work in json.loads(owned_path(source).read_text(encoding="utf-8"))["works"]:
            if work.get("tmdbId") and work.get("tmdbType") in ("movie", "tv"):
                key = work["category"], work["tmdbType"], work["tmdbId"]
                by_media.setdefault(key, []).append(work)
            elif work.get("relPath"):
                by_folder[work["relPath"]] = work
    return by_folder, by_media


def _editorial_match(row: dict, by_folder: dict, by_media: dict) -> dict | None:
    """A collection's old folder may refer to several different films."""
    if not row["tmdb_id"]:
        work = by_folder.get(row["folder_rel"])
        if (
            work
            and work.get("category") == row["category"]
            and work.get("year") == row["year"]
        ):
            return work
        return None
    category = row["category"]
    # Some TV folders contain a film. Reuse a movie record there only for
    # the same folder, since a TV series may share that numeric ID.
    kinds = ("movie",) if category == "movies" else ("movie", "tv")
    matches = [
        work
        for kind in kinds
        for work in by_media.get((category, kind, row["tmdb_id"]), [])
        if (not row["year"] or not work.get("year") or row["year"] == work["year"])
        and (
            category != "tv" or kind == "tv" or work.get("relPath") == row["folder_rel"]
        )
    ]
    if len(matches) == 1:
        return matches[0]
    for key, target in (("relPath", row["folder_rel"]), ("slug", row["slug"])):
        exact = [work for work in matches if work.get(key) == target]
        if len(exact) == 1:
            return exact[0]
    return None


def _featured_quote(
    db: sqlite3.Connection, root: Path, work: dict, previous: dict | None, extract: bool
):
    quote = (previous or {}).get("featuredQuote")
    if not quote and not extract:
        return None
    members = [
        r[0]
        for r in db.execute(
            """
        SELECT path FROM files WHERE release_id=? AND ext IN ('.ass','.srt')
        ORDER BY lang='zh-en' DESC,path""",
            (work["id"],),
        )
    ]
    if quote:
        matches = [
            item for item in members if quote["sourceFile"] in (item, Path(item).name)
        ]
        if len(matches) == 1:
            return {**quote, "sourceFile": matches[0]}
    if extract:
        for member in members[:4]:
            path = owned_path(root / member)
            if not path.is_relative_to(root) or not path.is_file():
                raise ValueError(f"Invalid quote source: {member}")
            read = (
                _extract_quote_from_ass
                if path.suffix == ".ass"
                else _extract_quote_from_srt
            )
            if found := read(path):
                return {**found, "sourceFile": member}
    return None


def _apply_editorial(record: dict, source: dict) -> None:
    """Only presentation fields are reusable. Membership and dates come from SQLite."""
    for key in (
        "originalTitle",
        "aliases",
        "endYear",
        "genresZh",
        "genresEn",
        "originCountries",
        "overviewZh",
        "overviewEn",
        "tagline",
        "posterPath",
        "backdropPath",
        "voteAverage",
        "tmdbType",
        "imdbId",
    ):
        if key in source:
            record[key] = source[key]
    if source.get("isHeroFeatured") and source.get("relPath") == record["relPath"]:
        record["isHeroFeatured"] = True
    if not record["titleZh"] or record["titleZh"] == record["titleEn"]:
        record["titleZh"] = source.get("titleZh") or record["titleEn"]


def _validate_metadata(work: dict) -> None:
    """Refuse malformed editorial data before replacing the previous gallery."""
    for key in (
        "titleEn",
        "titleZh",
        "originalTitle",
        "tagline",
        "overviewZh",
        "overviewEn",
        "imdbId",
    ):
        if work.get(key) is not None and not isinstance(work[key], str):
            raise ValueError(f"Invalid {key} for {work['id']}")
    if work["endYear"] is not None and type(work["endYear"]) is not int:
        raise ValueError(f"Invalid endYear for {work['id']}")
    vote = work["voteAverage"]
    if vote is not None and (type(vote) not in (float, int) or not math.isfinite(vote)):
        raise ValueError(f"Invalid voteAverage for {work['id']}")
    quote = work["featuredQuote"]
    if quote and (
        not all(isinstance(quote.get(key), str) for key in ("zh", "en", "sourceFile"))
        or ("locator" in quote and not isinstance(quote["locator"], str))
    ):
        raise ValueError(f"Invalid featuredQuote for {work['id']}")
    for key in ("genresZh", "genresEn", "originCountries", "aliases"):
        if not isinstance(work[key], list) or not all(
            isinstance(value, str) for value in work[key]
        ):
            raise ValueError(f"Invalid {key} for {work['id']}")
    for key in ("posterPath", "backdropPath"):
        if work[key] is not None and not re.fullmatch(
            r"/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+", work[key]
        ):
            raise ValueError(f"Invalid {key} for {work['id']}")


def build_gallery(
    *,
    db_path: Path,
    root: Path,
    output: Path,
    metadata_input: Path | None,
    cache_dir: Path,
    offline: bool,
    pilot: bool = False,
) -> dict:
    root = owned_path(root)
    db_path = owned_path(db_path)
    if (
        owned_path(output) == db_path
        or output.suffix != ".json"
        or owned_path(output).is_relative_to(root)
    ):
        raise ValueError("Choose a JSON output outside the archive")
    if owned_path(cache_dir).is_relative_to(root):
        raise ValueError("Choose a cache directory outside the archive")
    client = TmdbClient(cache_dir, offline=offline)
    by_folder, by_media = _read_editorial(metadata_input)
    generated = datetime.now(UTC).isoformat()
    with closing(sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        snapshot = db.execute(
            "SELECT value FROM metadata WHERE key='snapshot_id'"
        ).fetchone()
        if not snapshot:
            raise ValueError("Missing snapshot ID")
        total_files = db.execute("SELECT count(*) FROM files").fetchone()[0]
        releases = {
            r["folder_rel"]: dict(r)
            for r in db.execute("""
            SELECT r.release_id AS folder_rel,r.route_slug AS slug,r.category,
                   r.title_en,r.title_zh,r.tmdb_id,r.year, count(*) AS subtitle_count,
                   count(DISTINCT CASE WHEN f.season>0 THEN f.season END) AS season_count
            FROM releases r JOIN files f ON f.release_id=r.release_id
            GROUP BY r.release_id ORDER BY r.release_id""")
        }
        if (
            not releases
            or len(releases)
            != db.execute("SELECT count(*) FROM releases").fetchone()[0]
        ):
            raise ValueError("Missing gallery releases or empty membership")
        candidates = select_pilot_entries(releases) if pilot else releases.values()
        works = []
        for row in candidates:
            previous = _editorial_match(row, by_folder, by_media)
            detail = None
            # Numeric movie and TV IDs can overlap. Mixed shelves require a
            # media type from matched editorial data before any lookup.
            if not previous and row["tmdb_id"] and row["category"] in ("movies", "tv"):
                kind = "movie" if row["category"] == "movies" else "tv"
                raw = client.fetch(Media(kind, row["tmdb_id"]))
                if raw:
                    date = "release_date" if kind == "movie" else "first_air_date"
                    year = parse_year(raw.get(date))
                    if not year or not row["year"] or year == row["year"]:
                        detail = _compact_detail(kind, raw)
            work = make_work(row, detail, generated)
            if previous:
                _apply_editorial(work, previous)
            work["featuredQuote"] = _featured_quote(db, root, work, previous, pilot)
            _validate_metadata(work)
            works.append(work)
    pinned = {rel: index for index, rel in enumerate(PINNED_HERO_RELS)}
    works.sort(key=lambda work: curation_sort_key(work, pinned))
    if not works or len({(w["category"], w["slug"]) for w in works}) != len(works):
        raise ValueError("Empty or ambiguous gallery")
    payload = {
        "snapshotId": snapshot[0],
        "generatedAt": generated,
        "totalArchiveWorks": len(releases),
        "totalArchiveSubtitles": total_files,
        "works": works,
    }
    write_json(output, payload)
    return payload


def main(pilot: bool = False) -> None:
    name = "gallery-pilot.json" if pilot else "gallery-catalog.json"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=ROOT / "data/dialogue_fts.sqlite")
    parser.add_argument("--root", type=Path, default=ROOT / "subtitle-backup-organized")
    parser.add_argument("--output", type=Path, default=ROOT / "renren/data" / name)
    parser.add_argument(
        "--metadata-input",
        type=Path,
        help="Optional local gallery with editorial metadata",
    )
    parser.add_argument(
        "--cache-dir", type=Path, default=ROOT / ".search-work/tmdb-cache"
    )
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    payload = build_gallery(
        db_path=args.db,
        root=args.root,
        output=args.output,
        metadata_input=args.metadata_input,
        cache_dir=args.cache_dir,
        offline=args.offline,
        pilot=pilot,
    )
    works = payload["works"]
    print(
        f"Wrote {len(works):,} works, {sum(bool(w['posterPath']) for w in works):,} posters, "
        f"{sum(bool(w['featuredQuote']) for w in works):,} quotes to {args.output}"
    )


if __name__ == "__main__":
    main()
