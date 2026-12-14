#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Exercise work folders and route allocation independently of ranking."""

import unittest
from pathlib import Path
from types import SimpleNamespace

from release_identity import ReleaseConflict, allocate_releases, release_folder


def file(path, slug, year=None, collection=None, tmdb=None):
    path = Path(path)
    category = path.parts[0]
    return SimpleNamespace(
        path=path,
        category=category,
        slug=slug,
        year=year,
        tmdb_id=tmdb,
        title_en=slug.title(),
        title_zh="",
        release_id=release_folder(path, category, collection),
    )


class ReleaseTest(unittest.TestCase):
    def test_collection_remakes_and_reserved_slugs(self):
        rows = [
            file("movies/A/animals/1994-lion/a.sup", "lion", 1994, "animals", 1),
            file("movies/A/animals/2019-lion/b.srt", "lion", 2019, "animals", 2),
            file("movies/L/lion-1994/c.ass", "lion-1994"),
            file("movies/L/lion/d.ass", "lion"),
        ]
        releases = allocate_releases(rows)
        self.assertEqual(releases, allocate_releases(reversed(rows)))
        self.assertEqual(len(releases), 4)
        self.assertEqual(len({r.route_slug for r in releases.values()}), 4)
        self.assertEqual(releases["movies/A/animals/2019-lion"].route_slug, "lion-2019")
        self.assertEqual(releases["movies/L/lion-1994"].route_slug, "lion-1994")
        self.assertRegex(
            releases["movies/A/animals/1994-lion"].route_slug, "^lion-1994-[a-f0-9]+$"
        )
        self.assertRegex(releases["movies/L/lion"].route_slug, "^lion-[a-f0-9]+$")

    def test_seasons_specials_courses_and_unknowns(self):
        rows = [
            file(f"tv/T/test/{part}", "test")
            for part in ("s01/a.ass", "season-00/b.srt", "specials/c.srt", "d.srt")
        ] + [
            file("courses/ted/a.ass", "ted", 2013),
            file("courses/ted/b.ass", "ted", 2015),
            file("other/other/e.srt", "other"),
        ]
        self.assertIsNone(rows[-1].release_id)
        releases = allocate_releases(rows)
        self.assertEqual(set(releases), {"tv/T/test", "courses/ted"})
        self.assertIsNone(releases["courses/ted"].year)

    def test_conflicting_release_or_layout_is_rejected(self):
        with self.assertRaisesRegex(ReleaseConflict, "tmdb_id") as ctx:
            allocate_releases(
                [
                    file("movies/A/a/one.srt", "a", tmdb=4),
                    file("movies/A/a/two.srt", "a", tmdb=2),
                ]
            )
        for name in ("one.srt", "two.srt"):
            self.assertIn(name, str(ctx.exception))
        with self.assertRaisesRegex(ReleaseConflict, "collection"):
            file("movies/A/animals/lion/foo.sup", "lion", collection="films")


if __name__ == "__main__":
    unittest.main()
