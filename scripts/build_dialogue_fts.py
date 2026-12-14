#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["opencc-python-reimplemented==0.1.7", "pyarrow>=18"]
# ///
"""Build the ranked SQLite search index from a catalog and its organized subtitles."""

import argparse
import hashlib
import re
import sqlite3
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from dataclasses import dataclass
from importlib.resources import files
from itertools import batched
from multiprocessing import get_context
from pathlib import Path
from tempfile import TemporaryDirectory

import pyarrow.parquet as pq

CATEGORY_TIER = {
    "tv": 0,
    "movies": 0,
    "animation": 1,
    "documentaries": 2,
    "variety": 2,
    "courses": 3,
    "other": 4,
    "_unidentified_md5": 5,
}

LANG_SUFFIX = re.compile(
    r"\.(?:简体&英文|繁体&英文|简英|繁英|双语|中英|简体|繁体|英文|chs&eng|cht&eng|chs|cht|eng|gb|big5|chi|chn)$",
    re.IGNORECASE,
)
CREDITS = re.compile(
    r"人人影视|yyets|字幕组|翻译[：:]|校对[：:]|时间轴[：:]|压制[：:]|总监[：:]|zmz|subhd|zimuku|本字幕",
    re.IGNORECASE,
)
DRAWING = re.compile(r"\\p[1-9]\b")
FORMAT = re.compile(r"\{[^}]*\}|<[^>]+>")
SPACE = re.compile(r"\s+")


def translation_table() -> dict[int, str]:
    # Match both TypeScript clients, including the archive's override for 著.
    table = {"著": "着"}
    source = files("opencc").joinpath("dictionary/TSCharacters.txt")
    for line in source.read_text(encoding="utf-8").splitlines():
        if line:
            traditional, simplified, *_ = line.split()
            if traditional != simplified:
                table.setdefault(traditional, simplified)
    return str.maketrans(table)


T2S = translation_table()


@dataclass(frozen=True, slots=True)
class Subtitle:
    id: str
    path: Path
    category: str
    slug: str
    title_en: str
    title_zh: str
    tmdb_id: int | None
    year: int | None
    season: int | None
    episode: int | None
    lang: str
    zh_script: str
    ext: str
    size_bytes: int
    line_count: int
    sha256: str
    binary: bool

    @classmethod
    def from_row(cls, row: dict) -> "Subtitle":
        raw = row["path"]
        path = Path(raw)
        if (
            path.is_absolute()
            or path.as_posix() != raw
            or ".." in path.parts
            or "\\" in raw
            or not path.name
            or path.parts[0] != row["category"]
        ):
            raise ValueError(f"Unsafe catalog path {raw!r}")
        if hashlib.sha256(raw.encode()).hexdigest()[:16] != row["id"]:
            raise ValueError(f"Invalid file ID for {path}")
        return cls(
            row["id"],
            path,
            row["category"],
            row["slug"],
            row["title_en"],
            row["title_zh"].translate(T2S),
            row["tmdb_id"],
            row["year"],
            row["season"],
            row["episode"],
            row["lang"],
            row["zh_script"],
            row["ext"],
            row["size_bytes"],
            row["line_count"],
            row["sha256"],
            row["shard"] == "data/binary-sup.parquet" or row["ext"] == ".sup",
        )

    @property
    def work_key(self) -> tuple:
        # Unnumbered specials and lecture recordings often share every other field.
        stem = None
        if (
            self.category not in ("movies", "_unidentified_md5", "other")
            and self.episode is None
        ):
            stem = LANG_SUFFIX.sub("", self.path.stem)
        return self.category, self.slug, self.year, self.season, self.episode, stem

    @property
    def preference(self) -> tuple:
        lang = self.lang
        if lang == "zh-en":
            priority = 5
        elif lang.startswith("zh-"):
            priority = 4
        else:
            priority = {"zh": 3, "en": 2}.get(lang, 1)
        # Preserve timing templates and damaged broadcast captures as variants.
        # They can have more cues than the complete, translated subtitle.
        incomplete = any(
            marker in self.path.name
            for marker in (".blank-timeline.", ".broadcast-fragment.", ".fragment.")
        )
        return (
            not incomplete,
            priority,
            {".srt": 4, ".ass": 3, ".ssa": 2, ".sub": 1}.get(self.ext, 0),
            self.line_count,
            self.size_bytes,
        )


def clean_dialogue(source: str, ext: str) -> str:
    lines = []
    for line in source.splitlines():
        line = line.strip()
        if not line:
            continue
        if ext in (".ass", ".ssa"):
            if not line.startswith("Dialogue:"):
                continue
            fields = line.split(",", 9)
            if len(fields) != 10 or DRAWING.search(fields[9]):
                continue
            line = fields[9].replace("\\N", " ").replace("\\n", " ").replace("\\h", " ")
        elif line.isdigit() or "-->" in line:
            continue
        elif ext == ".sub":
            line = line.replace("|", " ")
        clean = SPACE.sub(" ", FORMAT.sub("", line)).strip()
        if "空白时间轴" in clean:
            continue
        if clean and (not lines or lines[-1] != clean) and not CREDITS.search(clean):
            lines.append(clean)
    return " ".join(lines).translate(T2S)


def read_dialogue(task: tuple[Path, Subtitle]) -> str:
    root, rep = task
    source = root / rep.path
    if source.resolve(strict=True) != source or not source.is_file():
        raise ValueError(f"Expected a regular subtitle file at {rep.path}")
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != rep.sha256:
        raise ValueError(f"Subtitle changed since catalog build at {rep.path}")
    return clean_dialogue(data.decode("utf-8-sig"), rep.ext)


def rank_groups(rows: list[Subtitle]) -> list[Subtitle]:
    sizes = Counter((r.category, r.slug) for r in rows)
    groups = defaultdict(list)
    for r in rows:
        if not r.binary:
            groups[r.work_key].append(r)
    reps = [max(group, key=lambda r: r.preference) for group in groups.values()]
    reps.sort(
        key=lambda r: (
            CATEGORY_TIER[r.category],
            not r.title_zh,
            -sizes[r.category, r.slug],
            -len(groups[r.work_key]),
            -(r.year or 0),
            r.slug,
            r.season if r.season is not None else 9999,
            r.episode if r.episode is not None else 9999,
            r.path,
        )
    )
    # The engine reads at most 80 hits in rowid order. Spread long-running shows
    # across that order so a common phrase cannot exhaust the window on one show.
    counts = Counter()
    rounds = defaultdict(list)
    for r in reps:
        show = r.category, r.slug
        rounds[CATEGORY_TIER[r.category], counts[show] // 2].append(r)
        counts[show] += 1
    return [r for key in sorted(rounds) for r in rounds[key]]


SCHEMA = """
CREATE TABLE works (
    work_id INTEGER PRIMARY KEY, category TEXT NOT NULL, slug TEXT NOT NULL,
    title_en TEXT NOT NULL, title_zh TEXT NOT NULL, year INTEGER, season INTEGER,
    episode INTEGER, rep_file_id TEXT NOT NULL
);
CREATE TABLE files (
    id TEXT PRIMARY KEY, path TEXT NOT NULL, category TEXT NOT NULL, slug TEXT NOT NULL,
    title_en TEXT NOT NULL, title_zh TEXT NOT NULL, tmdb_id INTEGER, year INTEGER,
    season INTEGER, episode INTEGER, lang TEXT NOT NULL, zh_script TEXT NOT NULL,
    ext TEXT NOT NULL, size_bytes INTEGER NOT NULL, line_count INTEGER NOT NULL,
    work_id INTEGER REFERENCES works(work_id)
);
CREATE VIRTUAL TABLE dialogue_fts USING fts5(
    work_id UNINDEXED, title_en, title_zh, dialogue, tokenize='trigram'
);
"""


def populate(db: sqlite3.Connection, rows: list[Subtitle], root: Path) -> None:
    reps = rank_groups(rows)
    ids = {r.work_key: i for i, r in enumerate(reps, 1)}
    print(
        f"Indexing {len(reps):,} representatives from {len(rows):,} files", flush=True
    )
    db.executescript(
        """
        PRAGMA synchronous=OFF;
        PRAGMA journal_mode=OFF;
        PRAGMA temp_store=MEMORY;
        PRAGMA cache_size=-512000;
        PRAGMA foreign_keys=ON;
    """
        + SCHEMA
    )
    db.executemany(
        "INSERT INTO works VALUES (?,?,?,?,?,?,?,?,?)",
        (
            (
                i,
                r.category,
                r.slug,
                r.title_en,
                r.title_zh,
                r.year,
                r.season,
                r.episode,
                r.id,
            )
            for i, r in enumerate(reps, 1)
        ),
    )
    db.executemany(
        "INSERT INTO files VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            (
                r.id,
                r.path.as_posix(),
                r.category,
                r.slug,
                r.title_en,
                r.title_zh,
                r.tmdb_id,
                r.year,
                r.season,
                r.episode,
                r.lang,
                r.zh_script,
                r.ext,
                r.size_bytes,
                r.line_count,
                ids.get(r.work_key),
            )
            for r in rows
        ),
    )
    db.commit()
    # Workers must not inherit an open SQLite connection or PyArrow threads.
    with ProcessPoolExecutor(max_workers=5, mp_context=get_context("spawn")) as pool:
        for batch in batched(enumerate(reps, 1), 1000):
            texts = pool.map(read_dialogue, ((root, r) for _, r in batch), chunksize=16)
            db.executemany(
                "INSERT INTO dialogue_fts(rowid,work_id,title_en,title_zh,dialogue) VALUES (?,?,?,?,?)",
                (
                    (i, i, r.title_en, r.title_zh, text)
                    for (i, r), text in zip(batch, texts, strict=True)
                ),
            )
            db.commit()
            print(f"Indexed {batch[-1][0]:,} / {len(reps):,}", flush=True)
    db.executescript("""
        CREATE INDEX idx_files_work ON files(work_id,line_count DESC,size_bytes DESC);
        CREATE INDEX idx_files_slug ON files(slug);
        CREATE INDEX idx_files_title_en ON files(title_en COLLATE NOCASE);
        CREATE INDEX idx_files_title_zh ON files(title_zh);
        CREATE INDEX idx_files_year ON files(year);
        CREATE INDEX idx_files_category ON files(category,year,season,episode);
        INSERT INTO dialogue_fts(dialogue_fts) VALUES('optimize');
        VACUUM;
        ANALYZE;
    """)
    actual = db.execute(
        "SELECT (SELECT count(*) FROM files),(SELECT count(*) FROM works),(SELECT count(*) FROM dialogue_fts)"
    ).fetchone()
    if actual != (len(rows), len(reps), len(reps)) or db.execute(
        "PRAGMA quick_check"
    ).fetchall() != [("ok",)]:
        raise RuntimeError(f"SQLite validation failed with row counts {actual}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("--root", type=Path, default=Path("subtitle-backup-organized"))
    parser.add_argument("--output", type=Path, default=Path("data/dialogue_fts.sqlite"))
    args = parser.parse_args()
    if (
        args.catalog.is_symlink()
        or not args.catalog.is_file()
        or args.root.is_symlink()
        or not args.root.is_dir()
    ):
        parser.error(
            "Expected a catalog file and a subtitle directory without symlinks"
        )
    if args.output.is_symlink() or args.output.exists():
        parser.error("Choose a new output path to avoid overwriting an existing index")
    catalog = pq.ParquetFile(args.catalog)
    rows = [
        Subtitle.from_row(row)
        for batch in catalog.iter_batches(batch_size=8192)
        for row in batch.to_pylist()
    ]
    if not rows:
        parser.error("The catalog is empty")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as tmp:
        stage = Path(tmp) / "building.sqlite"
        with closing(sqlite3.connect(stage)) as db:
            populate(db, rows, args.root.resolve(strict=True))
        # Publish only the fully validated database without clobbering another build.
        args.output.hardlink_to(stage)
    print(f"Created {args.output} ({args.output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
