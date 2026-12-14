#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["opencc-python-reimplemented==0.1.7", "pyarrow>=18"]
# ///
"""Exercise the index with real FTS5 and synthetic subtitle files."""

import hashlib
import io
import json
import sqlite3
import unittest
from contextlib import closing, redirect_stdout
from dataclasses import asdict, replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pyarrow as pa
import pyarrow.parquet as pq
from build_dialogue_fts import Subtitle, main, populate, rank_groups, read_dialogue
from verify_search import verify


class DialogueIndexTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def subtitle(
        self,
        slug: str,
        filename: str,
        content: str,
        lang: str = "zh-en",
        *,
        category: str = "tv",
        folder: Path | None = None,
    ) -> Subtitle:
        if folder is None:
            folder = (
                Path("tv/T") / slug / "specials"
                if category == "tv"
                else Path(category) / slug
            )
        path = folder / filename
        target = self.root / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(content.encode())
        return Subtitle.from_row(
            {
                "id": hashlib.sha256(path.as_posix().encode()).hexdigest()[:16],
                "sha256": hashlib.sha256(content.encode()).hexdigest(),
                "path": path.as_posix(),
                "category": category,
                "collection": None,
                "slug": slug,
                "title_en": slug,
                "title_zh": "",
                "tmdb_id": None,
                "year": 2013,
                "season": 0,
                "episode": None,
                "lang": lang,
                "zh_script": "chs",
                "ext": path.suffix,
                "size_bytes": target.stat().st_size,
                "line_count": len(content.splitlines()),
                "shard": "data/tv-A.parquet",
            }
        )

    def test_variant_links_and_ranking(self):
        rows = [
            self.subtitle(
                "alpha",
                "india.简体&英文.ass",
                r"Dialogue: 0,0,0,Default,,0,0,0,,{\pos(0,0)}凜冬將至\NWinter is coming",
            ),
            self.subtitle("alpha", "india.英文.srt", "Winter is coming", "en"),
            self.subtitle(
                "alpha",
                "second.srt",
                "1\n00:00:00,001 --> 00:00:01,000\nSecond recording",
            ),
            self.subtitle("alpha", "third.srt", "Third recording"),
            self.subtitle("bravo", "one.srt", "Another programme"),
        ]
        with closing(sqlite3.connect(":memory:")) as db:
            populate(db, rows, self.root, "fixture")
            hits = db.execute("""
                SELECT path FROM files
                JOIN dialogue_fts USING (work_id)
                WHERE dialogue MATCH '"凛冬将至"' ORDER BY path
            """).fetchall()
            self.assertEqual(
                {p for (p,) in hits}, {r.path.as_posix() for r in rows[:2]}
            )
            self.assertEqual(
                db.execute("SELECT slug FROM works ORDER BY work_id").fetchall(),
                [("alpha",), ("alpha",), ("bravo",), ("alpha",)],
            )
            times = db.execute(
                "SELECT count(*) FROM dialogue_fts WHERE dialogue MATCH ?",
                ('"00:00:01"',),
            ).fetchone()
            self.assertEqual(times[0], 0)

    def test_timing_and_broadcast_fragments_cannot_displace_dialogue(self):
        complete = self.subtitle(
            "show", "complete.ass", "Dialogue: 0,,,,,,,,,Hello", "en"
        )
        template = self.subtitle(
            "show", "part.blank-timeline.md5_123.srt", "1空白时间轴\n2空白时间轴"
        )
        fragment = self.subtitle(
            "show", "part.broadcast-fragment.md5_456.srt", "Two\ncommercials"
        )
        rows = [replace(row, episode=1) for row in (template, fragment, complete)]
        self.assertEqual(rank_groups(rows, self.root), [rows[-1]])
        self.assertEqual(read_dialogue((self.root, template)), "")

    def test_short_untagged_clip_and_damaged_timestamps(self):
        rows = [
            self.subtitle(
                "movie",
                "clip.srt",
                "1\n00:00:01,000 --> 00:00:03,000\nOpening\n\n2\n00:00:21,000 --> 00:00:23,000\nMore\n\n3\n18:00:00,000 --> 18:00:04,000\nCorrupt",
            ),
            self.subtitle(
                "movie",
                "full.ass",
                "Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Opening\nDialogue: 0,0:03:00.00,0:03:02.00,Default,,0,0,0,,The unique ending",
            ),
            self.subtitle(
                "movie",
                "english.srt",
                "1\n00:00:01,000 --> 00:00:03,000\nOpening\n\n2\n00:03:05,000 --> 00:03:07,000\nEnglish ending",
                "en",
            ),
            self.subtitle(
                "movie", "template.srt", "1\n00:00:01,000 --> 00:00:03,000\n空白时间轴"
            ),
        ]
        rows = [replace(row, episode=1) for row in rows]
        with closing(sqlite3.connect(":memory:")) as db:
            populate(db, rows, self.root, "fixture")
            self.assertEqual(
                db.execute("""SELECT rep_file_id FROM works JOIN dialogue_fts USING(work_id)
                WHERE dialogue MATCH '"unique ending"'""").fetchall(),
                [(rows[1].id,)],
            )
            self.assertEqual(
                db.execute(
                    "SELECT count(*) FROM files WHERE release_id='tv/T/movie'"
                ).fetchone(),
                (4,),
            )

    def test_binary_release_and_distinct_unclassified_works(self):
        binary = self.subtitle("binary", "image.sup", "pretend binary")
        docs = [
            self.subtitle(name, "loose.srt", name, category="other")
            for name in ("one", "two")
        ]
        with closing(sqlite3.connect(":memory:")) as db:
            populate(db, [binary, *docs], self.root, "fixture")
            self.assertEqual(
                db.execute("SELECT release_id FROM releases").fetchall(),
                [("tv/T/binary",)],
            )
            self.assertEqual(
                db.execute(
                    "SELECT count(*) FROM works WHERE release_id IS NULL"
                ).fetchone(),
                (2,),
            )

    def test_tied_variants_do_not_depend_on_input_order(self):
        rows = [
            replace(self.subtitle("show", name, "No timing information"), episode=3)
            for name in ("b.srt", "a.srt")
        ]
        self.assertEqual(rank_groups(rows, self.root), [rows[1]])
        self.assertEqual(rank_groups(rows[::-1], self.root), [rows[1]])

    def test_report_only_preserves_short_episode_alongside_combined_broadcast(self):
        normal = "1\n00:00:00,000 --> 00:00:02,000\nHello\n\n2\n00:02:00,000 --> 00:02:01,000\nGoodbye"
        combined = normal + "\n\n3\n00:04:10,000 --> 00:04:12,000\nDouble length"
        rows = [
            self.subtitle("show", "one.srt", normal),
            self.subtitle("show", "two.srt", normal, "zh"),
            self.subtitle("show", "combined.srt", combined, "en"),
        ]
        with TemporaryDirectory(dir=Path.cwd()) as tmp:
            catalog = Path(tmp) / "catalog.parquet"
            output = Path(tmp) / "index.sqlite"
            entries = [
                dict(
                    asdict(row),
                    path=row.path.as_posix(),
                    episode=1,
                    shard="data/tv-A.parquet",
                )
                for row in rows
            ]
            pq.write_table(pa.Table.from_pylist(entries), catalog)
            stream = io.StringIO()
            with (
                patch(
                    "sys.argv",
                    [
                        "builder",
                        str(catalog),
                        "--root",
                        str(self.root),
                        "--output",
                        str(output),
                        "--report-only",
                    ],
                ),
                redirect_stdout(stream),
            ):
                main()
            self.assertFalse(output.exists())
            route, decision, summary = map(json.loads, stream.getvalue().splitlines())
            self.assertEqual(route["route_slug"], "show")
            self.assertEqual(decision["new"], rows[0].id)
            self.assertEqual(decision["reason"], "majority episode duration")
            self.assertEqual(summary["works"], 1)

    def test_multiple_long_broadcasts_do_not_outvote_episode_duration(self):
        normal = "1\n00:00:00,000 --> 00:00:02,000\nHello\n\n2\n00:21:00,000 --> 00:21:01,000\nGoodbye"
        combined = (
            normal
            + "\n\n3\n00:37:10,000 --> 00:37:12,000\nContinuation\n\n4\n00:58:10,000 --> 00:58:12,000\nLast"
        )
        episode = self.subtitle("show", "episode.srt", normal)
        rows = [
            episode,
            self.subtitle("show", "translated.srt", normal, "zh"),
            self.subtitle("show", "traditional.srt", normal, "zh"),
            self.subtitle("show", "original.srt", normal, "en"),
            self.subtitle("show", "long.srt", combined, "en"),
            self.subtitle("show", "combined.srt", combined, "zh"),
        ]
        rows = [replace(row, episode=4) for row in rows]
        self.assertEqual(rank_groups(rows, self.root), [rows[0]])

    def test_several_short_clips_cannot_outvote_two_full_tracks(self):
        short = "1\n00:00:00,000 --> 00:00:02,000\nHello\n\n2\n00:07:00,000 --> 00:07:01,000\nClip"
        full = (
            short
            + "\n\n3\n00:30:10,000 --> 00:30:12,000\nMiddle\n\n4\n00:50:10,000 --> 00:50:12,000\nLast"
        )
        rows = [self.subtitle("show", f"clip{i}.srt", short) for i in range(3)]
        rows += [
            self.subtitle("show", "translated.srt", full, "zh"),
            self.subtitle("show", "original.srt", full, "en"),
        ]
        rows = [replace(row, episode=4) for row in rows]
        self.assertEqual(rank_groups(rows, self.root), [rows[3]])

    def test_same_year_same_slug_remakes_have_distinct_documents(self):
        rows = [
            self.subtitle(
                "lion",
                "first.srt",
                text,
                category="movies",
                folder=Path(f"movies/L/lion-{suffix}"),
            )
            for suffix, text in (("one", "first film"), ("two", "second film"))
        ]
        with closing(sqlite3.connect(":memory:")) as db:
            populate(db, rows, self.root, "fixture")
            self.assertEqual(
                db.execute("SELECT count(DISTINCT work_id) FROM files").fetchone(), (2,)
            )
            self.assertEqual(
                db.execute("""SELECT f.id FROM dialogue_fts d JOIN files f USING(work_id)
                        WHERE d.dialogue MATCH '"second film"'""").fetchall(),
                [(rows[1].id,)],
            )

    def test_refuses_changed_or_linked_sources(self):
        rep = self.subtitle("alpha", "recording.srt", "Original dialogue")
        path = self.root / rep.path
        path.write_text("Different content")
        with self.assertRaisesRegex(ValueError, "changed"):
            read_dialogue((self.root, rep))
        original = self.root / "original.srt"
        original.write_text("Original dialogue")
        path.unlink()
        path.symlink_to(original)
        with self.assertRaisesRegex(ValueError, "regular subtitle"):
            read_dialogue((self.root, rep))

    def test_verifier_detects_wrong_variants_and_stale_shard_payloads(self):
        first = self.subtitle("alpha", "first.srt", "First dialogue")
        second = self.subtitle("alpha", "second.srt", "Second dialogue")
        rows = [first, second]
        with TemporaryDirectory(dir=Path.cwd()) as tmp:
            dataset = Path(tmp)
            shard = dataset / "data/tv-A.parquet"
            shard.parent.mkdir()
            entries = [
                dict(
                    asdict(row),
                    path=row.path.as_posix(),
                    shard="data/tv-A.parquet",
                    row_group=0,
                    row_in_shard=i,
                )
                for i, row in enumerate(rows)
            ]
            pq.write_table(pa.Table.from_pylist(entries), dataset / "catalog.parquet")
            payloads = [
                {
                    "id": row.id,
                    "path": row.path.as_posix(),
                    "content": (self.root / row.path).read_text(),
                }
                for row in rows
            ]
            pq.write_table(pa.Table.from_pylist(payloads), shard)
            with closing(sqlite3.connect(dataset / "dialogue_fts.sqlite")) as db:
                populate(db, rows, self.root, "fixture")
                verify(dataset, self.root)
                db.execute("UPDATE files SET work_id=1 WHERE id=?", (second.id,))
                db.commit()
                with self.assertRaisesRegex(ValueError, "work association"):
                    verify(dataset, self.root)
                db.execute("UPDATE files SET work_id=2 WHERE id=?", (second.id,))
                db.commit()
            payloads[1]["content"] = payloads[0]["content"]
            pq.write_table(pa.Table.from_pylist(payloads), shard)
            with self.assertRaisesRegex(ValueError, "Subtitle bytes differ"):
                verify(dataset, self.root)


if __name__ == "__main__":
    unittest.main()
