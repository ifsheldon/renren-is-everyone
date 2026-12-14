#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["opencc-python-reimplemented==0.1.7", "pyarrow>=18"]
# ///
"""Verify the local subtitle archive, Parquet payloads and ranked SQLite index."""

import argparse
import hashlib
import json
import os
import sqlite3
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
from contextlib import closing
from dataclasses import asdict, dataclass
from itertools import batched
from multiprocessing import get_context
from pathlib import Path

import pyarrow.parquet as pq
from build_dialogue_fts import (
    Coverage,
    Subtitle,
    clean_dialogue,
    coverage,
    rank_groups,
    snapshot_id,
)
from release_identity import allocate_releases


@dataclass(frozen=True, slots=True)
class ShardEntry:
    subtitle: Subtitle
    group: int
    offset: int
    representative: bool


def owned_file(root: Path, relative: Path) -> Path:
    target = root / relative
    if target.resolve(strict=True) != target or not target.is_file():
        raise ValueError(f"Expected a regular file without symlinks at {target}")
    return target


def mismatch(row: Subtitle, field: str) -> ValueError:
    return ValueError(
        f"Mismatch in {field} for file {row.id}, release {row.release_id or row.slug}"
    )


def check_shard(
    root: Path,
    shard: Path,
    groups: tuple[int, ...],
    start: int,
    entries: list[ShardEntry],
) -> tuple[int, dict[str, Coverage], dict[str, bytes]]:
    """Verify each payload once, retaining only timing scores and selected digests."""
    scores = {}
    digests = {}
    with pq.ParquetFile(shard) as parquet:
        payload = "content_bytes" if shard.name == "binary-sup.parquet" else "content"
        index = 0
        for group in groups:
            table = parquet.read_row_group(
                group, columns=["id", "path", payload], use_threads=False
            )
            for row in table.to_pylist():
                position = entries[index]
                subtitle = position.subtitle
                if (
                    position.group != group
                    or position.offset != start + index
                    or row["id"] != subtitle.id
                    or row["path"] != subtitle.path.as_posix()
                ):
                    raise mismatch(subtitle, f"coordinates in {shard.name}")
                data = row[payload]
                if isinstance(data, str):
                    data = data.encode()
                if (
                    not isinstance(data, bytes)
                    or len(data) != subtitle.size_bytes
                    or hashlib.sha256(data).hexdigest() != subtitle.sha256
                    or owned_file(root, subtitle.path).read_bytes() != data
                ):
                    raise mismatch(subtitle, "Subtitle bytes differ")
                if not subtitle.binary:
                    source = data.decode("utf-8-sig")
                    scores[subtitle.id] = coverage(source, subtitle.ext)
                    if position.representative:
                        text = clean_dialogue(source, subtitle.ext)
                        digests[subtitle.id] = hashlib.sha256(text.encode()).digest()
                index += 1
    return index, scores, digests


def check_payloads(
    dataset: Path, root: Path, shards: dict[Path, list[ShardEntry]], file_count: int
) -> tuple[dict[str, Coverage], dict[str, bytes]]:
    scores = {}
    digests = {}
    verified = 0
    with ProcessPoolExecutor(max_workers=7, mp_context=get_context("spawn")) as pool:
        tasks = []
        for name, entries in shards.items():
            shard = owned_file(dataset, name)
            entries.sort(key=lambda entry: entry.offset)
            with pq.ParquetFile(shard) as parquet:
                if parquet.metadata.num_rows != len(entries):
                    raise ValueError(f"Row count differs from catalog in {shard}")
                # Split very large TV shards at actual row group boundaries,
                # without trusting any coordinates supplied by the catalog.
                offset = 0
                for groups in batched(range(parquet.num_row_groups), 12):
                    count = sum(parquet.metadata.row_group(i).num_rows for i in groups)
                    tasks.append(
                        pool.submit(
                            check_shard,
                            root,
                            shard,
                            groups,
                            offset,
                            entries[offset : offset + count],
                        )
                    )
                    offset += count
        for task in as_completed(tasks):
            count, partial_scores, partial_digests = task.result()
            previous = verified
            verified += count
            scores.update(partial_scores)
            digests.update(partial_digests)
            if verified // 25000 > previous // 25000:
                print(f"Checked {verified:,} / {file_count:,} files", flush=True)
    if verified != file_count:
        raise ValueError(f"Read only {verified} of {file_count} archive files")
    return scores, digests


def check_metadata(
    db: sqlite3.Connection, rows: list[Subtitle], reps: list[Subtitle]
) -> None:
    releases = allocate_releases(rows)
    for actual in db.execute("SELECT * FROM releases"):
        key = actual["release_id"]
        release = releases.pop(key, None)
        if not release:
            raise ValueError(f"Unexpected release_id {key}")
        for field, value in asdict(release).items():
            if actual[field] != value:
                raise ValueError(f"Mismatch in {field} for release {key}")
    if releases:
        raise ValueError(f"Missing release_id {next(iter(releases))}")

    work_ids = {r.work_key: i for i, r in enumerate(reps, 1)}
    remaining = {r.id: r for r in rows}
    for actual in db.execute("SELECT * FROM files"):
        r = remaining.pop(actual["id"], None)
        if not r:
            raise ValueError(f"Unexpected file ID {actual['id']}")
        if actual["path"] != r.path.as_posix():
            raise mismatch(r, "files.path")
        if actual["work_id"] != work_ids.get(r.work_key):
            raise mismatch(r, "files.work_id")
        for field in (
            "category",
            "slug",
            "title_en",
            "title_zh",
            "tmdb_id",
            "year",
            "season",
            "episode",
            "lang",
            "zh_script",
            "ext",
            "size_bytes",
            "line_count",
            "release_id",
        ):
            if actual[field] != getattr(r, field):
                raise mismatch(r, f"files.{field}")
    if remaining:
        raise mismatch(next(iter(remaining.values())), "missing file")

    works = db.execute("SELECT * FROM works ORDER BY work_id")
    for i, r in enumerate(reps, 1):
        actual = works.fetchone()
        if actual is None or actual["work_id"] != i:
            raise mismatch(r, "works.work_id")
        if actual["rep_file_id"] != r.id:
            raise mismatch(r, "works.rep_file_id")
        for field in (
            "category",
            "slug",
            "title_en",
            "title_zh",
            "year",
            "season",
            "episode",
            "release_id",
        ):
            if actual[field] != getattr(r, field):
                raise mismatch(r, f"works.{field}")
    if works.fetchone() is not None:
        raise ValueError("Unexpected extra indexed work")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Invalid SQLite foreign key")


def check_dialogue(
    db: sqlite3.Connection, reps: list[Subtitle], digests: dict[str, bytes]
) -> None:
    # Stream a row at a time. Never retain the entire text column or include
    # subtitle text in errors.
    cursor = db.execute("SELECT rowid, * FROM dialogue_fts ORDER BY rowid")
    for i, r in enumerate(reps, 1):
        actual = cursor.fetchone()
        if actual is None or actual["rowid"] != i or actual["work_id"] != i:
            raise mismatch(r, "dialogue_fts.work_id")
        for field in ("title_en", "title_zh"):
            if actual[field] != getattr(r, field):
                raise mismatch(r, f"dialogue_fts.{field}")
        text = actual["dialogue"]
        digest = (
            hashlib.sha256(text.encode()).digest() if isinstance(text, str) else None
        )
        if digest is None or digest != digests.get(r.id):
            raise mismatch(r, "dialogue_fts.dialogue")
    if cursor.fetchone() is not None:
        raise ValueError("Unexpected extra FTS row")


def read_snapshot(db: sqlite3.Connection) -> str:
    rows = db.execute("SELECT key, value FROM metadata").fetchall()
    if len(rows) != 1 or rows[0][0] != "snapshot_id" or not rows[0][1]:
        raise ValueError("Expected one snapshot_id in metadata")
    return rows[0][1]


def check_gallery(db: sqlite3.Connection, path: Path) -> None:
    """Require a complete gallery from the same release and file set."""
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected a regular gallery file")
    data = json.loads(path.read_bytes())
    if not isinstance(data, dict) or data.get("snapshotId") != read_snapshot(db):
        raise ValueError("Gallery snapshotId does not match SQLite")
    expected = {
        key: {
            "relPath": key,
            "category": category,
            "slug": slug,
            "subtitleCount": count,
            "seasonCount": seasons,
        }
        for key, category, slug, count, seasons in db.execute("""
            SELECT r.release_id, r.category, r.route_slug, count(f.path),
                count(DISTINCT CASE WHEN f.season > 0 THEN f.season END)
            FROM releases r LEFT JOIN files f ON f.release_id = r.release_id
            GROUP BY r.release_id
        """)
    }
    totals = {
        "totalArchiveWorks": len(expected),
        "totalArchiveSubtitles": db.execute("SELECT count(*) FROM files").fetchone()[0],
    }
    for field, total in totals.items():
        if type(data.get(field)) is not int or data[field] != total:
            raise ValueError(f"Wrong gallery {field}")
    works = data.get("works")
    if not isinstance(works, list) or len(works) != len(expected):
        raise ValueError("Incomplete gallery works")
    routes = set()
    for work in works:
        key = work.get("id") if isinstance(work, dict) else None
        if not key or not isinstance(key, str):
            raise ValueError("Missing gallery work id")
        fields = expected.pop(key, None)
        if fields is None:
            raise ValueError(f"Unexpected or repeated gallery id {key}")
        for field, value in fields.items():
            if type(work.get(field)) is not type(value) or work[field] != value:
                raise ValueError(f"Wrong gallery {field} for {key}")
        route = work["category"], work["slug"]
        if route in routes:
            raise ValueError(f"Duplicate gallery slug for {key}")
        routes.add(route)
        quote = work.get("featuredQuote")
        if quote is not None:
            source = quote.get("sourceFile") if isinstance(quote, dict) else None
            if (
                not isinstance(source, str)
                or not db.execute(
                    "SELECT 1 FROM files WHERE release_id=? AND path=?", (key, source)
                ).fetchone()
            ):
                raise ValueError(f"Wrong featuredQuote.sourceFile for {key}")


def fail_unreadable(error: OSError) -> None:
    raise error


def verify(dataset: Path, root: Path, gallery: Path | None = None) -> None:
    if dataset.is_symlink() or root.is_symlink():
        raise ValueError("Use real directories for the dataset and subtitle archive")
    dataset = dataset.resolve(strict=True)
    root = root.resolve(strict=True)
    index_path = owned_file(dataset, Path("dialogue_fts.sqlite"))
    with closing(sqlite3.connect(f"{index_path.as_uri()}?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        representatives = {r[0] for r in db.execute("SELECT rep_file_id FROM works")}
        catalog_path = owned_file(dataset, Path("catalog.parquet"))
        shards: dict[Path, list[ShardEntry]] = defaultdict(list)
        rows = []
        with pq.ParquetFile(catalog_path) as catalog:
            for batch in catalog.iter_batches(batch_size=8192):
                for row in batch.to_pylist():
                    name = row["shard"]
                    relative = Path(name)
                    if (
                        relative.parent != Path("data")
                        or relative.as_posix() != name
                        or "\\" in name
                        or relative.suffix != ".parquet"
                        or relative.name.startswith(".")
                    ):
                        raise ValueError(f"Unexpected shard path {name!r}")
                    subtitle = Subtitle.from_row(row)
                    rows.append(subtitle)
                    shards[relative].append(
                        ShardEntry(
                            subtitle,
                            row["row_group"],
                            row["row_in_shard"],
                            subtitle.id in representatives,
                        )
                    )

        if not rows or set(shards) != {
            p.relative_to(dataset) for p in (dataset / "data").glob("*.parquet")
        }:
            raise ValueError("Shard set differs from catalog")
        if len({r.id for r in rows}) != len(rows):
            raise ValueError("Duplicate subtitle ID in catalog")
        file_count = 0
        for directory, folders, filenames in os.walk(root, onerror=fail_unreadable):
            if any((Path(directory) / folder).is_symlink() for folder in folders):
                raise ValueError(f"Unexpected linked directory under {directory}")
            file_count += len(filenames)
        if len(rows) != file_count or len({r.path for r in rows}) != file_count:
            raise ValueError(
                f"Found {file_count} files on disk and {len(rows)} catalog rows"
            )
        scores, digests = check_payloads(dataset, root, shards, file_count)
        reps = rank_groups(rows, root, verified=scores)
        check_metadata(db, rows, reps)
        check_dialogue(db, reps, digests)
        catalog_hash = hashlib.sha256(catalog_path.read_bytes()).hexdigest()
        snapshot = read_snapshot(db)
        if snapshot != snapshot_id(catalog_hash, rows, reps):
            raise ValueError("SQLite snapshot_id differs from the verified catalog")
        if gallery:
            check_gallery(db, gallery)
    print(
        f"Verified {file_count:,} files, {len(shards)} shards, {len(reps):,} indexed texts and snapshot {snapshot}"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--root", type=Path, default=Path("subtitle-backup-organized"))
    parser.add_argument(
        "--gallery", type=Path, help="Compare a complete gallery with SQLite"
    )
    parser.add_argument(
        "--gallery-only",
        action="store_true",
        help="Only compare gallery membership, counts and snapshot ID",
    )
    args = parser.parse_args()
    if args.gallery_only:
        if not args.gallery or args.dataset.is_symlink():
            parser.error(
                "--gallery-only requires --gallery and a real dataset directory"
            )
        index = owned_file(
            args.dataset.resolve(strict=True), Path("dialogue_fts.sqlite")
        )
        with closing(sqlite3.connect(f"{index.as_uri()}?mode=ro", uri=True)) as db:
            check_gallery(db, args.gallery)
            print(f"Verified gallery against SQLite snapshot {read_snapshot(db)}")
    else:
        verify(args.dataset, args.root, args.gallery)
