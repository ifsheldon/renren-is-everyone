"""Exercise the gallery builders with a temporary SQLite archive and fake TMDB replies."""

import io
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from build_gallery_catalog import build_gallery
from tmdb_client import Media, MetadataError, TmdbClient


class GalleryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.movie = Media("movie", 1)

    def gallery_inputs(self):
        db_path = self.root / "index.sqlite"
        with sqlite3.connect(db_path) as db:
            db.executescript("""
                CREATE TABLE metadata(key, value);
                INSERT INTO metadata VALUES ('snapshot_id','abc');
                CREATE TABLE releases(release_id,category,route_slug,title_en,title_zh,year,tmdb_id);
                INSERT INTO releases VALUES ('movies/L/lion-1994','movies','lion-1994','Lion','',1994,1),
                  ('movies/L/lion-2019','movies','lion-2019','Lion','',2019,2),
                  ('tv/A/show','tv','show','Show','',2000,NULL);
                CREATE TABLE files(release_id,path,season,ext,lang);
                INSERT INTO files VALUES ('movies/L/lion-1994','movies/L/lion-1994/full.ass',NULL,'.ass','zh'),
                  ('movies/L/lion-2019','movies/L/lion-2019/b.sup',NULL,'.sup','zh'),
                  ('tv/A/show','tv/A/show/season-01/S01E01.srt',1,'.srt','en'),
                  ('tv/A/show','tv/A/show/special.srt',0,'.srt','en');
            """)
        db.close()
        inputs = self.root / "previous.json"
        inputs.write_text(
            json.dumps(
                {
                    "works": [
                        {
                            "category": "movies",
                            "relPath": "movies/L/lion-1994",
                            "tmdbId": 2,
                            "tmdbType": "movie",
                            "posterPath": "/new.jpg",
                            "year": 2019,
                            "featuredQuote": {
                                "sourceFile": "full.ass",
                                "zh": "原文",
                                "en": "Line",
                            },
                        }
                    ]
                }
            )
        )
        target = self.root / "new.json"
        args = {
            "db_path": db_path,
            "root": self.root / "archive",
            "output": target,
            "metadata_input": inputs,
            "cache_dir": self.root,
        }
        return inputs, target, args

    def test_offline_membership_and_failed_refresh(self):
        _, target, args = self.gallery_inputs()
        with patch("tmdb_client.urllib.request.urlopen") as request:
            build_gallery(**args, offline=True)
            request.assert_not_called()
        payload = json.loads(target.read_text())
        self.assertEqual(payload["snapshotId"], "abc")
        works = {w["slug"]: w for w in payload["works"]}
        self.assertEqual(works["show"]["seasonCount"], 1)
        self.assertEqual(works["show"]["subtitleCount"], 2)
        self.assertEqual(works["lion-2019"]["subtitleCount"], 1)
        self.assertEqual(works["lion-2019"]["posterPath"], "/new.jpg")
        self.assertIsNone(works["lion-2019"]["featuredQuote"])
        self.assertIsNone(works["lion-1994"]["posterPath"])
        with (
            patch.dict(os.environ, TMDB_ACCESS_TOKEN=os.urandom(16).hex()),
            patch.object(TmdbClient, "fetch", side_effect=MetadataError("failed")),
            self.assertRaises(MetadataError),
        ):
            build_gallery(**args, offline=False)
        self.assertEqual(json.loads(target.read_text()), payload)

    def test_conflicting_years_and_invalid_editorial_fields(self):
        inputs, target, args = self.gallery_inputs()
        # Some remakes share a mistaken TMDB ID in legacy records.
        old = json.loads(inputs.read_text())
        movie = old["works"][0]
        movie["tmdbId"] = 1
        inputs.write_text(json.dumps(old))
        new = build_gallery(**args, offline=True)
        self.assertTrue(all(not w["posterPath"] for w in new["works"]))
        with patch.object(
            TmdbClient,
            "fetch",
            side_effect=lambda media: {
                "id": media.id,
                "poster_path": "/remake.jpg",
                "release_date": "2019-07-01",
            },
        ):
            online = build_gallery(**args, offline=True)
        self.assertIsNone(
            next(w for w in online["works"] if w["year"] == 1994)["posterPath"]
        )
        movie["year"] = 1994
        movie["overviewEn"] = ["invalid"]
        inputs.write_text(json.dumps(old))
        with self.assertRaises(ValueError):
            build_gallery(**args, offline=True)
        self.assertEqual(json.loads(target.read_text()), online)

    @patch("tmdb_client.time.sleep")
    @patch("tmdb_client.urllib.request.urlopen")
    def test_only_cache_success_and_confirmed_misses(self, request, _sleep):
        def failure(code):
            return HTTPError("https://example.org", code, "failure", {}, None)

        with patch.dict(os.environ, TMDB_ACCESS_TOKEN=os.urandom(16).hex()):
            client = TmdbClient(self.root, offline=False)
        for failure_mode in (
            failure(401),
            failure(403),
            failure(429),
            failure(503),
            TimeoutError(),
        ):
            request.side_effect = failure_mode
            with self.assertRaises(MetadataError):
                client.fetch(self.movie)
        request.side_effect = lambda *a, **kw: io.BytesIO(b"invalid")
        with self.assertRaises(MetadataError):
            client.fetch(self.movie)
        request.side_effect = lambda *a, **kw: io.BytesIO(b'{"id":1,"title":"first"}')
        self.assertEqual(client.fetch(self.movie)["title"], "first")
        req = request.call_args.args[0]
        self.assertNotIn("api_key", req.full_url)
        self.assertTrue(req.has_header("Authorization"))
        self.assertNotIn("Bearer", repr(client))
        request.side_effect = failure(404)
        self.assertIsNone(client.fetch(Media("tv", 1)))
        request.reset_mock()
        self.assertIsNone(client.fetch(Media("tv", 1)))
        self.assertEqual(client.fetch(self.movie)["title"], "first")
        offline = TmdbClient(self.root, offline=True)
        self.assertEqual(offline.fetch(self.movie)["title"], "first")
        self.assertIsNone(offline.fetch(Media("movie", 2)))
        request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
