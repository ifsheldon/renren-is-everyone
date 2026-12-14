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

    def test_dense_episode_survives_one_long_sparse_recording(self):
        def recording(minutes):
            return "\n\n".join(
                f"{i}\n00:{m:02d}:01,000 --> 00:{m:02d}:03,000\nLine {i}"
                for i, m in enumerate(minutes, 1)
            )

        normal = self.subtitle("comedy", "episode.srt", recording([0, 5, 12, 21]))
        long = self.subtitle(
            "comedy", "broadcast.srt", recording([0, 11, 20, 31, 40, 50, 59]), "en"
        )
        rows = [replace(r, episode=1) for r in (normal, long)]
        self.assertEqual(rank_groups(rows, self.root), [rows[0]])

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
            stream = io.StringIO()
            with redirect_stdout(stream):
                populate(db, rows, self.root, "fixture", report=True)
            reports = [json.loads(line) for line in stream.getvalue().splitlines()]
            added = [r for r in reports if r["event"] == "release_split"]
            self.assertEqual([r["new"] for r in added], [rows[0].id])
            self.assertEqual(added[0]["old"], rows[1].id)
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

    def dataset(self):
        self.tmp = TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(self.tmp.cleanup)
        self.dataset_dir = Path(self.tmp.name)
        self.catalog = self.dataset_dir / "catalog.parquet"
        self.shard = self.dataset_dir / "data/tv-A.parquet"
        self.shard.parent.mkdir()
        self.index = self.dataset_dir / "dialogue_fts.sqlite"
        rows = [
            self.subtitle("alpha", "first.srt", "First dialogue"),
            self.subtitle("alpha", "first.英文.srt", "English dialogue", "en"),
            replace(self.subtitle("beta", "second.srt", "Second dialogue"), season=1),
        ]
        self.entries = [
            dict(
                asdict(row),
                path=row.path.as_posix(),
                shard="data/tv-A.parquet",
                row_group=0,
                row_in_shard=i,
            )
            for i, row in enumerate(rows)
        ]
        self.payloads = [
            {
                "id": row.id,
                "path": row.path.as_posix(),
                "content": (self.root / row.path).read_text(),
            }
            for row in rows
        ]
        pq.write_table(pa.Table.from_pylist(self.entries), self.catalog)
        pq.write_table(pa.Table.from_pylist(self.payloads), self.shard)
        with closing(sqlite3.connect(self.index)) as db:
            populate(
                db,
                rows,
                self.root,
                hashlib.sha256(self.catalog.read_bytes()).hexdigest(),
            )
            self.snapshot = db.execute(
                "SELECT value FROM metadata WHERE key='snapshot_id'"
            ).fetchone()[0]
        return rows

    def test_verifier_detects_stale_sqlite_fields_even_when_ids_match(self):
        first, _, second = self.dataset()
        verify(self.dataset_dir, self.root)
        good = self.index.read_bytes()
        for query, params, field in (
            (
                "UPDATE dialogue_fts SET dialogue='stale text' WHERE rowid=1",
                (),
                "dialogue",
            ),
            (
                "UPDATE dialogue_fts SET title_en='stale title' WHERE rowid=1",
                (),
                "title_en",
            ),
            (
                "UPDATE files SET title_zh='stale title' WHERE id=?",
                (first.id,),
                "title_zh",
            ),
            ("UPDATE files SET season=9 WHERE id=?", (first.id,), "season"),
            ("UPDATE files SET lang='en' WHERE id=?", (first.id,), "lang"),
            ("UPDATE files SET work_id=2 WHERE id=?", (first.id,), "work_id"),
            ("UPDATE files SET release_id=NULL WHERE id=?", (first.id,), "release_id"),
            (
                "UPDATE works SET rep_file_id=? WHERE work_id=1",
                (second.id,),
                "rep_file_id",
            ),
            ("UPDATE works SET release_id=NULL WHERE work_id=1", (), "release_id"),
            (
                "UPDATE releases SET route_slug='moved' WHERE release_id=?",
                (first.release_id,),
                "route_slug",
            ),
            ("UPDATE metadata SET value='wrong'", (), "snapshot_id"),
        ):
            with self.subTest(field=field, statement=query):
                self.index.write_bytes(good)
                with closing(sqlite3.connect(self.index)) as db:
                    db.execute(query, params)
                    db.commit()
                with self.assertRaisesRegex(ValueError, field) as caught:
                    verify(self.dataset_dir, self.root)
                self.assertNotIn("stale text", str(caught.exception))
                self.assertNotIn("First dialogue", str(caught.exception))
                if field == "dialogue":
                    self.assertIn(first.id, str(caught.exception))
                    self.assertIn(first.release_id, str(caught.exception))

    def test_verifier_detects_updated_source_and_shard_with_previous_fts(self):
        first, *_ = self.dataset()
        changed = "Fresh dialogue"
        (self.root / first.path).write_text(changed)
        self.payloads[0]["content"] = changed
        self.entries[0]["sha256"] = hashlib.sha256(changed.encode()).hexdigest()
        pq.write_table(pa.Table.from_pylist(self.entries), self.catalog)
        pq.write_table(pa.Table.from_pylist(self.payloads), self.shard)
        with self.assertRaisesRegex(ValueError, "dialogue"):
            verify(self.dataset_dir, self.root)

    def test_verifier_detects_shard_content_or_coordinate_changes(self):
        self.dataset()
        self.entries[0]["row_group"] = 1
        pq.write_table(pa.Table.from_pylist(self.entries), self.catalog)
        with self.assertRaisesRegex(ValueError, "coordinates"):
            verify(self.dataset_dir, self.root)
        self.entries[0]["row_group"] = 0
        pq.write_table(pa.Table.from_pylist(self.entries), self.catalog)
        self.payloads[1]["content"] = self.payloads[0]["content"]
        pq.write_table(pa.Table.from_pylist(self.payloads), self.shard)
        with self.assertRaisesRegex(ValueError, "Subtitle bytes differ"):
            verify(self.dataset_dir, self.root)

    def test_gallery_snapshot_routes_counts_and_quote_membership(self):
        first, _, second = self.dataset()
        gallery = self.dataset_dir / "gallery.json"
        works = [
            {
                "id": row.release_id,
                "relPath": row.release_id,
                "category": row.category,
                "slug": row.slug,
                "subtitleCount": count,
                "seasonCount": seasons,
                "featuredQuote": {"sourceFile": row.path.as_posix()},
            }
            for row, count, seasons in ((first, 2, 0), (second, 1, 1))
        ]
        document = {
            "snapshotId": self.snapshot,
            "totalArchiveWorks": 2,
            "totalArchiveSubtitles": 3,
            "works": works,
        }
        gallery.write_text(json.dumps(document))
        verify(self.dataset_dir, self.root, gallery)
        for target, field, value in (
            (document, "snapshotId", "wrong"),
            (document, "totalArchiveSubtitles", 2),
            (document, "works", works[:1]),
            (works[0], "slug", "beta"),
            (works[0], "relPath", second.release_id),
            (works[0], "subtitleCount", 1),
            (works[0], "seasonCount", 2),
            (works[0]["featuredQuote"], "sourceFile", second.path.as_posix()),
        ):
            with self.subTest(field=field):
                old = target[field]
                target[field] = value
                gallery.write_text(json.dumps(document))
                with self.assertRaisesRegex(ValueError, field):
                    verify(self.dataset_dir, self.root, gallery)
                target[field] = old


if __name__ == "__main__":
    unittest.main()
