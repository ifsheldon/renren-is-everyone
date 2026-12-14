#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["opencc-python-reimplemented==0.1.7", "pyarrow>=18"]
# ///
"""Exercise the index with real FTS5 and synthetic subtitle files."""

import hashlib
import sqlite3
import unittest
from contextlib import closing
from dataclasses import asdict, replace
from pathlib import Path
from tempfile import TemporaryDirectory

import pyarrow as pa
import pyarrow.parquet as pq
from build_dialogue_fts import Subtitle, populate, rank_groups, read_dialogue
from verify_search import verify


class DialogueIndexTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def subtitle(
        self, slug: str, filename: str, content: str, lang: str = "zh-en"
    ) -> Subtitle:
        path = Path("tv") / slug / "specials" / filename
        target = self.root / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(content.encode())
        return Subtitle.from_row(
            {
                "id": hashlib.sha256(path.as_posix().encode()).hexdigest()[:16],
                "sha256": hashlib.sha256(content.encode()).hexdigest(),
                "path": path.as_posix(),
                "category": "tv",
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
            populate(db, rows, self.root)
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
        self.assertEqual(rank_groups(rows), [rows[-1]])
        self.assertEqual(read_dialogue((self.root, template)), "")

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
                populate(db, rows, self.root)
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
