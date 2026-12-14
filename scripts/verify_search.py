#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["opencc-python-reimplemented==0.1.7", "pyarrow>=18"]
# ///
"""Verify the local subtitle archive, Parquet payloads and ranked SQLite index."""

import argparse
import hashlib
import os
import sqlite3
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

import pyarrow.parquet as pq
from build_dialogue_fts import Subtitle, rank_groups


@dataclass(frozen=True, slots=True)
class ShardEntry:
    subtitle: Subtitle
    group: int
    offset: int


def owned_file(root: Path, relative: Path) -> Path:
    target = root / relative
    if target.resolve(strict=True) != target or not target.is_file():
        raise ValueError(f"Expected a regular file without symlinks at {target}")
    return target


def check_shard(root: Path, shard: Path, entries: list[ShardEntry]) -> int:
    entries.sort(key=lambda entry: entry.offset)
    with pq.ParquetFile(shard) as parquet:
        if parquet.metadata.num_rows != len(entries):
            raise ValueError(f"Row count differs from catalog in {shard}")
        payload = "content_bytes" if shard.name == "binary-sup.parquet" else "content"
        index = 0
        for group in range(parquet.num_row_groups):
            table = parquet.read_row_group(
                group, columns=["id", "path", payload], use_threads=False
            )
            for row in table.to_pylist():
                position = entries[index]
                subtitle = position.subtitle
                if (
                    position.group != group
                    or position.offset != index
                    or row["id"] != subtitle.id
                    or row["path"] != subtitle.path.as_posix()
                ):
                    raise ValueError(
                        f"Wrong coordinates for {subtitle.path} in {shard}"
                    )
                data = row[payload]
                if isinstance(data, str):
                    data = data.encode()
                if (
                    len(data) != subtitle.size_bytes
                    or hashlib.sha256(data).hexdigest() != subtitle.sha256
                    or owned_file(root, subtitle.path).read_bytes() != data
                ):
                    raise ValueError(f"Subtitle bytes differ for {subtitle.path}")
                index += 1
    return index


def check_index(path: Path, rows: list[Subtitle], root: Path) -> int:
    reps = rank_groups(rows, root)
    work_ids = {r.work_key: i for i, r in enumerate(reps, 1)}
    expected = {r.id: (r.path.as_posix(), work_ids.get(r.work_key)) for r in rows}
    if len(expected) != len(rows):
        raise ValueError("Duplicate subtitle ID in catalog")
    with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)) as db:
        for file_id, name, work_id in db.execute("SELECT id, path, work_id FROM files"):
            if expected.pop(file_id, None) != (name, work_id):
                raise ValueError(f"Wrong file or work association for {name}")
        if expected:
            raise ValueError(f"Index is missing {len(expected)} catalog files")
        actual = db.execute("SELECT work_id, rep_file_id FROM works ORDER BY work_id")
        if list(actual) != [(i, r.id) for i, r in enumerate(reps, 1)]:
            raise ValueError("Representative files or ranking differ from the catalog")
        ids = db.execute("SELECT rowid, work_id FROM dialogue_fts ORDER BY rowid")
        if list(ids) != [(i, i) for i in range(1, len(reps) + 1)]:
            raise ValueError("FTS row IDs do not match the ranked works")
    return len(reps)


def verify(dataset: Path, root: Path) -> None:
    if dataset.is_symlink() or root.is_symlink():
        raise ValueError("Use real directories for the dataset and subtitle archive")
    dataset = dataset.resolve(strict=True)
    root = root.resolve(strict=True)
    shards: dict[Path, list[ShardEntry]] = defaultdict(list)
    rows = []
    with pq.ParquetFile(owned_file(dataset, Path("catalog.parquet"))) as catalog:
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
                    ShardEntry(subtitle, row["row_group"], row["row_in_shard"])
                )

    if not rows or set(shards) != {
        p.relative_to(dataset) for p in (dataset / "data").glob("*.parquet")
    }:
        raise ValueError("Shard set differs from catalog")
    # Every catalog path must be distinct and will be read below. Count all
    # archive files as well so new files cannot be silently missed.
    file_count = 0
    for directory, folders, filenames in os.walk(root):
        if any((Path(directory) / folder).is_symlink() for folder in folders):
            raise ValueError(f"Unexpected linked directory under {directory}")
        file_count += len(filenames)
    if len(rows) != file_count or len({r.path for r in rows}) != file_count:
        raise ValueError(
            f"Found {file_count} files on disk and {len(rows)} catalog rows"
        )
    works = check_index(owned_file(dataset, Path("dialogue_fts.sqlite")), rows, root)
    with ThreadPoolExecutor(max_workers=4) as pool:
        tasks = [
            pool.submit(check_shard, root, owned_file(dataset, name), entries)
            for name, entries in shards.items()
        ]
        verified = sum(task.result() for task in tasks)
    if verified != file_count:
        raise ValueError(f"Read only {verified} of {file_count} archive files")
    print(
        f"Verified {verified:,} files, {len(shards)} shards and {works:,} indexed texts"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--root", type=Path, default=Path("subtitle-backup-organized"))
    args = parser.parse_args()
    verify(args.dataset, args.root)
