#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["opencc-python-reimplemented==0.1.7", "pyarrow>=18"]
# ///
"""Build the ranked SQLite search index from a catalog and its organized subtitles."""

import argparse
import hashlib
import json
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from dataclasses import asdict, astuple, dataclass
from importlib.resources import files
from itertools import batched
from multiprocessing import get_context
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory

import pyarrow.parquet as pq
from release_identity import ReleaseConflict, allocate_releases, release_folder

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
    collection: str | None
    release_id: str | None

    @classmethod
    def from_row(cls, row: dict) -> "Subtitle":
        raw = row["path"]
        path = Path(raw)
        if (
            path.is_absolute()
            or path.as_posix() != raw
            or any(part.startswith(".") for part in path.parts)
            or "\0" in raw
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
            row["collection"],
            release_folder(path, row["category"], row["collection"]),
        )

    @property
    def release_key(self) -> tuple:
        return (self.category, self.release_id or self.slug)

    @property
    def work_key(self) -> tuple:
        # Unnumbered specials and lecture recordings often share every other field.
        stem = None
        if (
            self.category not in ("movies", "_unidentified_md5", "other")
            and self.episode is None
        ):
            stem = LANG_SUFFIX.sub("", self.path.stem)
        return self.release_key, self.year, self.season, self.episode, stem

    @property
    def incomplete(self) -> bool:
        return any(
            marker in self.path.name.lower()
            for marker in (".blank-timeline.", ".broadcast-fragment.", ".fragment.")
        )

    @property
    def preference(self) -> tuple:
        lang = self.lang
        if lang == "zh-en":
            priority = 5
        elif lang.startswith("zh-"):
            priority = 4
        else:
            priority = {"zh": 3, "en": 2}.get(lang, 1)
        return (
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


def read_source(root: Path, subtitle: Subtitle) -> str:
    source = root / subtitle.path
    if source.resolve(strict=True) != source or not source.is_file():
        raise ValueError(f"Expected a regular subtitle file at {subtitle.path}")
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != subtitle.sha256:
        raise ValueError(f"Subtitle changed since catalog build at {subtitle.path}")
    return data.decode("utf-8-sig")


def read_dialogue(task: tuple[Path, Subtitle]) -> str:
    root, rep = task
    return clean_dialogue(read_source(root, rep), rep.ext)


@dataclass(frozen=True, slots=True)
class Coverage:
    usable_cues: int
    span_seconds: float | None
    outlier: bool = False


CLOCK = r"(\d{1,2}:[0-5]\d:[0-5]\d[.,]\d{1,3})"
SRT_TIME = re.compile(rf"{CLOCK}\s*-->\s*{CLOCK}")
ASS_TIME = re.compile(rf"Dialogue:[^,]*,{CLOCK},{CLOCK},")
SPLIT_OR_ALTERNATE = re.compile(
    r"\b(?:cd|disc|disk|part)[._ -]?\d|extended|director.?s.cut|theatrical",
    re.IGNORECASE,
)


def seconds(clock: str) -> float:
    hour, minute, second = clock.replace(",", ".").split(":")
    return int(hour) * 3600 + int(minute) * 60 + float(second)


def coverage(source: str, ext: str) -> Coverage:
    """Count each timed cue with usable dialogue once, even for bilingual SRT."""
    ass = ext in (".ass", ".ssa")
    times = []
    pending = None
    for line in source.splitlines():
        if ass:
            if not line.startswith("Dialogue:"):
                continue
            fields = line.split(",", 9)
            if len(fields) != 10 or DRAWING.search(fields[9]):
                continue
            pending = line
            line = fields[9]
        elif "-->" in line:
            pending = line.strip()
            continue
        elif pending is None or not line or line.isdigit():
            continue
        if not line.strip() or "空白时间轴" in line or CREDITS.search(line):
            continue
        if ("{" in line or "<" in line) and not FORMAT.sub("", line).strip():
            continue
        match = (ASS_TIME if ass else SRT_TIME).match(pending)
        pending = None
        if match:
            start, end = map(seconds, match.groups())
            if 0 < end - start <= 120:
                times.append((start, end))

    if not times:
        return Coverage(len(clean_dialogue(source, ext).split()), None)
    times.sort()
    # A single mis-timed credit or corrupted last cue must not set the standard
    # for every track. Retain genuine gaps in short, sparse recordings.
    outlier = False
    if len(times) >= 3 and times[-1][0] - times[-2][1] > max(
        300, times[-2][1] - times[0][0]
    ):
        times.pop()
        outlier = True
    return Coverage(
        len(times), round(max(t[1] for t in times) - times[0][0], 3), outlier
    )


def assess_group(task: tuple[Path, list[Subtitle]]) -> list[Coverage]:
    root, group = task
    return [coverage(read_source(root, r), r.ext) for r in group]


def select_variant(
    group: list[Subtitle], metrics: list[Coverage], report: bool
) -> Subtitle:
    usable = [
        m
        for r, m in zip(group, metrics, strict=True)
        if not r.incomplete and m.span_seconds
    ]
    # Sparse captions spanning the whole runtime should not define coverage.
    max_cues = max((m.usable_cues for m in usable), default=0)
    longest = max(
        (m.span_seconds for m in usable if m.usable_cues * 4 >= max_cues), default=0
    )
    baseline = longest
    # Combined broadcasts can run for several episodes. Require a majority
    # within 10% of the median and two regular tracks per double-length cut.
    # A narrow vote by several copies of a clip must not demote the full tracks.
    episodic = group[0].episode is not None
    if episodic and len(usable) >= 3:
        typical = median(m.span_seconds for m in usable)
        matching = sum(abs(m.span_seconds - typical) <= typical * 0.1 for m in usable)
        extended = sum(m.span_seconds > 2 * typical for m in usable)
        if (
            baseline > 2 * typical
            and matching * 2 > len(usable)
            and matching >= 2 * extended
        ):
            baseline = typical
    grades = []
    for row, m in zip(group, metrics, strict=True):
        if not m.usable_cues:
            grade = 0
        elif row.incomplete:
            grade = 1
        elif m.span_seconds is not None and m.span_seconds * 2 < baseline:
            # An episode with a comparable cue count may simply have a much
            # longer alternate recording. Require enough cues to check gaps.
            comparable = (
                episodic and m.usable_cues >= 3 and m.usable_cues * 2 >= max_cues
            )
            grade = 3 if comparable else 2
        else:
            grade = 3
        grades.append(grade)
    selected = min(
        range(len(group)),
        key=lambda i: (
            -grades[i],
            *(-n for n in group[i].preference),
            group[i].path,
        ),
    )
    if report:
        previous = max(
            range(len(group)),
            key=lambda i: (not group[i].incomplete, group[i].preference),
        )
        reasons = [
            "empty or template",
            "named fragment",
            "short timeline",
            "language, format or path",
        ]
        if (
            previous != selected
            or baseline != longest
            or any(
                m.outlier
                or m.span_seconds is None
                or (m.span_seconds or 0) < 300
                or SPLIT_OR_ALTERNATE.search(r.path.name)
                for r, m in zip(group, metrics, strict=True)
            )
        ):
            print(
                json.dumps(
                    {
                        "event": "variant",
                        "release_id": group[selected].release_id,
                        "old": group[previous].id,
                        "new": group[selected].id,
                        "reason": reasons[grades[previous]]
                        if previous != selected or baseline == longest
                        else "majority episode duration",
                        "baseline_seconds": baseline,
                        "variants": [
                            {
                                "path": r.path.as_posix(),
                                "id": r.id,
                                "grade": reasons[grade],
                                **asdict(m),
                            }
                            for r, m, grade in zip(group, metrics, grades, strict=True)
                        ],
                    },
                    ensure_ascii=False,
                )
            )
    return group[selected]


def report_release_splits(rows: list[Subtitle], reps: list[Subtitle]) -> None:
    """Identify extra documents that used to share a title, year and episode."""

    def title_key(row: Subtitle) -> tuple:
        return row.category, row.slug, *row.work_key[1:]

    previous = {}
    for row in rows:
        if row.binary:
            continue
        key = title_key(row)
        prior = previous.get(key)
        if prior is None or (not row.incomplete, row.preference) > (
            not prior.incomplete,
            prior.preference,
        ):
            previous[key] = row
    for rep in reps:
        prior = previous[title_key(rep)]
        if prior.release_id != rep.release_id:
            print(
                json.dumps(
                    {
                        "event": "release_split",
                        "old": prior.id,
                        "old_release_id": prior.release_id,
                        "new": rep.id,
                        "release_id": rep.release_id,
                        "reason": "previously grouped under another release",
                    },
                    ensure_ascii=False,
                )
            )


def rank_groups(
    rows: list[Subtitle],
    root: Path,
    report: bool = False,
    *,
    verified: dict[str, Coverage] | None = None,
) -> list[Subtitle]:
    sizes = Counter(r.release_key for r in rows)
    groups = defaultdict(list)
    for r in rows:
        if not r.binary:
            groups[r.work_key].append(r)
    reps = [group[0] for group in groups.values() if len(group) == 1]
    competitors = (group for group in groups.values() if len(group) > 1)
    with ProcessPoolExecutor(max_workers=7, mp_context=get_context("spawn")) as pool:
        for batch in batched(competitors, 1024):
            if verified is None:
                scores = pool.map(assess_group, ((root, g) for g in batch), chunksize=6)
            else:
                scores = ([verified[r.id] for r in group] for group in batch)
            for group, metrics in zip(batch, scores, strict=True):
                reps.append(select_variant(group, metrics, report))
            if len(batch) == 1024:
                print(
                    f"Ranked {len(reps):,} / {len(groups):,} works",
                    file=sys.stderr,
                    flush=True,
                )
    reps.sort(
        key=lambda r: (
            CATEGORY_TIER[r.category],
            not r.title_zh,
            -sizes[r.release_key],
            -len(groups[r.work_key]),
            -(r.year or 0),
            r.slug,
            r.season if r.season is not None else 9999,
            r.episode if r.episode is not None else 9999,
            r.path,
        )
    )
    # Spread long-running series across the engine's first 80 matching rows.
    counts = Counter()
    rounds = defaultdict(list)
    for r in reps:
        show = r.release_key
        rounds[CATEGORY_TIER[r.category], counts[show] // 2].append(r)
        counts[show] += 1
    ranked = [r for key in sorted(rounds) for r in rounds[key]]
    if report:
        report_release_splits(rows, ranked)
    return ranked


INDEX_FORMAT = "renren-dialogue-v2"


def snapshot_id(catalog_hash: str, rows: list[Subtitle], reps: list[Subtitle]) -> str:
    digest = hashlib.sha256(f"{INDEX_FORMAT}\n{catalog_hash}\n".encode())
    for row in sorted(rows, key=lambda r: r.id):
        digest.update(f"{row.id}\0{row.release_id or ''}\n".encode())
    for rep in reps:
        digest.update(rep.id.encode())
    return digest.hexdigest()


SCHEMA = """
CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE releases (
    release_id TEXT PRIMARY KEY, category TEXT NOT NULL, route_slug TEXT NOT NULL,
    title_en TEXT NOT NULL, title_zh TEXT NOT NULL, year INTEGER, tmdb_id INTEGER,
    UNIQUE(category, route_slug)
);
CREATE TABLE works (
    work_id INTEGER PRIMARY KEY, category TEXT NOT NULL, slug TEXT NOT NULL,
    title_en TEXT NOT NULL, title_zh TEXT NOT NULL, year INTEGER, season INTEGER,
    episode INTEGER, rep_file_id TEXT NOT NULL, release_id TEXT REFERENCES releases(release_id)
);
CREATE TABLE files (
    id TEXT PRIMARY KEY, path TEXT NOT NULL, category TEXT NOT NULL, slug TEXT NOT NULL,
    title_en TEXT NOT NULL, title_zh TEXT NOT NULL, tmdb_id INTEGER, year INTEGER,
    season INTEGER, episode INTEGER, lang TEXT NOT NULL, zh_script TEXT NOT NULL,
    ext TEXT NOT NULL, size_bytes INTEGER NOT NULL, line_count INTEGER NOT NULL,
    work_id INTEGER REFERENCES works(work_id), release_id TEXT REFERENCES releases(release_id)
);
CREATE VIRTUAL TABLE dialogue_fts USING fts5(
    work_id UNINDEXED, title_en, title_zh, dialogue, tokenize='trigram'
);
"""


def prepare(rows: list[Subtitle], root: Path, catalog_hash: str, report: bool):
    releases = allocate_releases(rows)
    if report:
        old = {r.release_id: r.slug for r in rows}
        for key, release in releases.items():
            print(
                json.dumps(
                    {"event": "route", "old": old[key], **asdict(release)},
                    ensure_ascii=False,
                )
            )
    reps = rank_groups(rows, root, report)
    snapshot = snapshot_id(catalog_hash, rows, reps)
    if report:
        print(
            json.dumps(
                {
                    "event": "summary",
                    "works": len(reps),
                    "releases": len(releases),
                    "snapshot_id": snapshot,
                }
            ),
            flush=True,
        )
    return releases, reps, snapshot


def populate(
    db: sqlite3.Connection,
    rows: list[Subtitle],
    root: Path,
    catalog_hash: str,
    report: bool = False,
) -> None:
    releases, reps, snapshot = prepare(rows, root, catalog_hash, report)
    ids = {r.work_key: i for i, r in enumerate(reps, 1)}
    print(
        f"Indexing {len(reps):,} representatives from {len(rows):,} files",
        file=sys.stderr,
        flush=True,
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
    db.execute("INSERT INTO metadata VALUES ('snapshot_id',?)", (snapshot,))
    db.executemany(
        "INSERT INTO releases VALUES (?,?,?,?,?,?,?)",
        (astuple(r) for r in releases.values()),
    )
    db.executemany(
        "INSERT INTO works VALUES (?,?,?,?,?,?,?,?,?,?)",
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
                r.release_id,
            )
            for i, r in enumerate(reps, 1)
        ),
    )
    db.executemany(
        "INSERT INTO files VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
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
                r.release_id,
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
            print(
                f"Indexed {batch[-1][0]:,} / {len(reps):,}", file=sys.stderr, flush=True
            )
    db.executescript("""
        CREATE INDEX idx_files_release ON files(release_id);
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
    parser.add_argument(
        "--report-only",
        action="store_true",
        help="Print JSON lines with routes and variant decisions, without writing SQLite",
    )
    parser.add_argument(
        "--report",
        action="store_true",
        help="Emit the same JSON lines during a normal build",
    )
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
    if not args.report_only and (args.output.is_symlink() or args.output.exists()):
        parser.error("Choose a new output path to avoid overwriting an existing index")
    try:
        with pq.ParquetFile(args.catalog) as catalog:
            rows = [
                Subtitle.from_row(row)
                for batch in catalog.iter_batches(batch_size=8192)
                for row in batch.to_pylist()
            ]
        if not rows:
            parser.error("The catalog is empty")
        catalog_hash = hashlib.sha256(args.catalog.read_bytes()).hexdigest()
        root = args.root.resolve(strict=True)
        if args.report_only:
            prepare(rows, root, catalog_hash, report=True)
            return
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=args.output.parent) as tmp:
            stage = Path(tmp) / "building.sqlite"
            with closing(sqlite3.connect(stage)) as db:
                populate(db, rows, root, catalog_hash, args.report)
            # Publish only a validated database without clobbering another build.
            args.output.hardlink_to(stage)
        print(
            f"Created {args.output} ({args.output.stat().st_size:,} bytes)",
            file=sys.stderr,
        )
    except ReleaseConflict as exc:
        if args.report or args.report_only:
            print(
                json.dumps({"event": "conflict", "error": str(exc)}, ensure_ascii=False)
            )
            raise SystemExit(1) from exc
        parser.error(str(exc))


if __name__ == "__main__":
    main()
