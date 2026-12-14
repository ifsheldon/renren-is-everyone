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
            "slug": slug,
            "title_en": title,
            "title_zh": chinese,
            "aliases": aliases,
            "season": episode,
            "episode": episode,
            "sha256": hashlib.sha256(data).hexdigest(),
            "shard": shard,
            "size_bytes": len(data),
            "row_group": index // 2,
            "row_in_shard": index,
            "ext": Path(name).suffix,
        }
    )
    column = "content_bytes" if shard == BINARY else "content"
    tables[shard].append({"id": file_id, column: content})

for name, rows in tables.items():
    pq.write_table(
        pa.Table.from_pylist(rows),
        ROOT / name,
        compression="zstd",
        row_group_size=2,
        use_dictionary=False,
        write_statistics=False,
        store_schema=False,
    )
