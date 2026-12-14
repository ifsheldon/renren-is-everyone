#!/usr/bin/env -S uv run --no-project --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["opencc-python-reimplemented==0.1.7", "pyarrow>=18"]
# ///
"""Produce identical query helpers for independently built CLI and web packages."""

import argparse
import json
from pathlib import Path

from build_dialogue_fts import T2S

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent


def generate() -> str:
    keys = sorted(T2S)
    template = (SCRIPTS / "normalize.ts.in").read_text()
    sql = (SCRIPTS / "quote_ranking.sql").read_text().rstrip()
    traditional = "".join(map(chr, keys))
    simplified = traditional.translate(T2S)
    if len(traditional) != len(simplified):
        raise ValueError("Expected a one-to-one character conversion table")
    return (
        template.replace("@@TRAD@@", json.dumps(traditional, ensure_ascii=False))
        .replace("@@SIMP@@", json.dumps(simplified, ensure_ascii=False))
        .replace("@@SQL@@", sql)
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    source = generate()
    for folder in ["cli/src", "renren/src/lib"]:
        output = ROOT / folder / "normalize.ts"
        if args.check:
            if output.read_text() != source:
                raise SystemExit(f"Stale generated file: {output}")
        else:
            output.write_text(source)


if __name__ == "__main__":
    main()
