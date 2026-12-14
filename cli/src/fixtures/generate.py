"""Rebuild the synthetic catalog fixtures with uv run --no-project --with pyarrow src/fixtures/generate.py."""

import hashlib
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parent
BINARY = "data/binary-sup.parquet"
TEXT = "data/tv-D.parquet"

# The unclassified file, title prefix, and unnumbered episode precede exact matches.
# The two intro strings have different SHA-256 digests with the same 8-digit prefix.
examples = [
    ("other/dark/a.srt", "Dark", "暗黑", ["夜"], None, "Intro 136715"),
    ("tv/darker/intro.srt", "Darker", "暗黑序曲", ["Dark"], 1, "Intro 133514"),
    ("tv/dark/unknown.srt", "Dark", "暗黑", [], None, "Unnumbered"),
    (
        "tv/dark/Dark.x....srt",
        "Dark",
        "暗黑",
        ["黑暗"],
        1,
        "\ufeff1\r\n00:00:01,000 --> 00:00:02,000\r\n你好\r\n",
    ),
    (
        "tv/dark/Dark.sup",
        "Dark",
        "暗黑",
        ["黑暗"],
        1,
        b"PG\x00\xff\xfe\x80\x01\xe0\x00",
    ),
    ("tv/drama/Drama.blank-timeline.srt", "Drama", "戏剧", ["Serie"], 1, "1"),
    ("tv/drama/Drama.broadcast-fragment.srt", "Drama", "戏剧", ["Serie"], 1, "Part"),
    ("tv/drama/Drama.fragment.ass", "Drama", "戏剧", ["Serie"], 1, "Sketch"),
    ("tv/drama/Drama.srt", "Drama", "戏剧", ["Serie"], 1, "Opening\nFinale"),
    ("tv/drama/Drama.ass", "Drama", "戏剧", ["Serie"], 1, "Opening\nFinale\nCredits"),
]
catalog = []
tables = {"catalog.parquet": catalog, BINARY: [], TEXT: []}

for path, title, chinese, aliases, episode, content in examples:
    category, slug, name = path.split("/")
    file_id = hashlib.sha256(path.encode()).hexdigest()[:16]
    shard = BINARY if isinstance(content, bytes) else TEXT
    data = content if isinstance(content, bytes) else content.encode()
    index = len(tables[shard])
    catalog.append(
        {
            "id": file_id,
            "path": path,
            "category": category,
            "collection": None,
            "slug": slug,
            "title_en": title,
            "title_zh": chinese,
            "aliases": aliases,
            "year": 2017,
            "tmdb_id": None,
            "season": episode,
            "episode": episode,
            "sha256": hashlib.sha256(data).hexdigest(),
            "shard": shard,
            "size_bytes": len(data),
            "line_count": len(data.splitlines()),
            "lang": "en" if name == "Drama.ass" else "zh-en",
            "zh_script": "none" if name == "Drama.ass" else "chs",
            "row_group": index // 2,
            "row_in_shard": index,
            "ext": Path(name).suffix,
        }
    )
    column = "content_bytes" if shard == BINARY else "content"
    tables[shard].append({"id": file_id, column: content})

for name, rows in tables.items():
    table = pa.Table.from_pylist(rows)
    if name == "catalog.parquet":
        for field, dtype in (("collection", pa.string()), ("tmdb_id", pa.int32())):
            table = table.set_column(
                table.schema.get_field_index(field), field, table[field].cast(dtype)
            )
    pq.write_table(
        table,
        ROOT / name,
        compression="zstd",
        row_group_size=2,
        use_dictionary=False,
        write_statistics=False,
        store_schema=False,
    )
