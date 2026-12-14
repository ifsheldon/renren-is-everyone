# RenRen is Everyone

[![Website](https://img.shields.io/badge/Website-renren.alittlemagic.studio-E0632B?style=flat-square)](https://renren.alittlemagic.studio)
[![Hugging Face Dataset](https://img.shields.io/badge/Hugging%20Face-renren--archive%2Frenren--subtitles-FFD21E?style=flat-square&logo=huggingface&logoColor=000)](https://huggingface.co/datasets/renren-archive/renren-subtitles)
[![License: MIT](https://img.shields.io/badge/License-MIT-3B7A57?style=flat-square)](LICENSE)

> A warm memorial archive, full-text search engine, and open dataset honoring the volunteer translators, timers, proofreaders, and encoders of **RenRen YingShi (人人影视)** — preserving **317,940** bilingual and multilingual subtitles so great stories stay searchable forever.

![RenRen is Everyone Gallery](./docs/assets/gallery-teaser.png)

---

## Archive Overview

| Metric | Value |
| :--- | :--- |
| **Total Subtitle Files** | **317,940** (`25.69 GiB` raw) across TV, Movies, Animation, Documentaries, Variety, and Open Courses |
| **Formats** | `.srt`, `.ass`, `.ssa`, `.sub` (100% clean UTF-8) + **105** lossless Blu-ray PGS `.sup` (with **34** transcribed `.ass` companions for text-less `.sup` episodes) |
| **Published v1.1.0 full-text corpus** | **41,945** searchable dialogue documents indexed with SQLite FTS5 (`trigram`) and OpenCC Traditional-to-Simplified normalization |
| **Hugging Face Release** | [`renren-archive/renren-subtitles`](https://huggingface.co/datasets/renren-archive/renren-subtitles) — `catalog.parquet` (**20.19 MiB**) + **61** Zstd `data/*.parquet` shards (**3.06 GiB**) + `dialogue_fts.sqlite.zst` (**3.44 GiB** compressed, **5.41 GiB** expanded) |

---

## 1. Zero-Download Online Web, HTTP API & Public MCP

Explore the poster gallery in [English](https://renren.alittlemagic.studio/) or [Chinese](https://renren.alittlemagic.studio/zh).
The category links below the gallery open numbered pages you can bookmark or share, including [Movies](https://renren.alittlemagic.studio/gallery/movies) and [TV Series](https://renren.alittlemagic.studio/gallery/tv).
You can also query the archive directly without downloading the dataset.

- **HTTP Search API**:
  - Metadata & title/episode search: `GET https://renren.alittlemagic.studio/api/search?q=绝命毒师&mode=meta&limit=20`
  - Dialogue quote reverse lookup: `GET https://renren.alittlemagic.studio/api/search?q=winter+is+coming&mode=quote&limit=10`
- **Public Stateless Streamable HTTP MCP** (no API key required):
  - Endpoint: `POST https://renren.alittlemagic.studio/api/mcp`
  - Tools: `search_subtitles`, `search_quotes`, `get_subtitle` (paginated text preview up to 200 lines / 100 KiB, or direct `/api/download/...` URL for binary `.sup`)

```json
{
  "mcpServers": {
    "renren-subtitles": {
      "type": "http",
      "url": "https://renren.alittlemagic.studio/api/mcp"
    }
  }
}
```

---

## 2. Agent & Terminal CLI (`renren-sub-search`)

Use Bun or Node.js `^22.16.0 || >=24.0.0` with SQLite FTS5 and Zstandard support.
The CLI resolves one dataset commit per command and keeps managed snapshots separate by repository and revision.
Interactive downloads require confirmation.
Use `--allow-download` for unattended downloads or `--yes` to authorize downloads and cache deletion.
Use `pull --status` to check the current snapshot and its verification policy.
An explicit flat directory with `--offline --cache-dir` is local input and is protected from `clean`.

```bash
# Search titles, seasons, episodes, languages, or zh_script (chs/cht)
bunx renren-sub-search --yes search "絕命毒師" --season 3 --episode 1 --limit 3

# Reverse-lookup a work from a Chinese or English dialogue quote
bunx renren-sub-search --yes quote "winter is coming" --limit 5

# Fetch one original subtitle using the relevant Parquet row group
bunx renren-sub-search --yes fetch 522700513c1ca6a8 -o top-gear-india-special.ass

# Work offline against cached data or inspect/clean cache
bunx renren-sub-search pull --status
bunx renren-sub-search --offline quote "凛冬将至"
bunx renren-sub-search clean --fts
```

To run the CLI directly from this repository snapshot against `data/`:

```bash
(cd cli && bun install --frozen-lockfile && bun run build)
bun cli/dist/index.js --offline --cache-dir "$PWD/data" search "Top Gear India Special" --limit 1
```

See [cli/README.md](./cli/README.md) and [cli/SKILL.md](./cli/SKILL.md) for all flags and agent guidelines.

---

## 3. Hugging Face Dataset & DuckDB

[Hugging Face release v1.1.0](https://huggingface.co/datasets/renren-archive/renren-subtitles/tree/v1.1.0) updates the dialogue index and dataset card.
The catalog, all 61 Parquet shards and all 317,940 subtitle files are unchanged from v1.0.0.
The index separates 34 previously merged movie folders and selects longer dialogue tracks for 45 existing documents.
If you already have the v1.0.0 archive, only the index needs updating.
[`dataset-lock.json`](./dataset-lock.json) records the exact commit, sizes and SHA-256 digests.

```bash
set -eu
hf download renren-archive/renren-subtitles dialogue_fts.sqlite.zst --type dataset --revision v1.1.0 --local-dir renren-v1.1.0
(
  cd renren-v1.1.0
  echo 'f4975769c7846e98f96965af30df17816df7a323058207f6acab0fc7953fb80e  dialogue_fts.sqlite.zst' | sha256sum --check -
  zstd -d dialogue_fts.sqlite.zst -o dialogue_fts.sqlite
)
```

DuckDB can query the catalog directly.

```sql
SELECT id, path, title_zh, title_en, season, episode, lang, zh_script
FROM 'hf://datasets/renren-archive/renren-subtitles/catalog.parquet'
WHERE title_zh LIKE '%绝命毒师%'
ORDER BY season, episode;
```

---

## 4. Resilio Sync Bulk Download

Prefer full peer-to-peer folder sync of the raw subtitle files?

- **Cleaned & Organized Subtitles (Recommended)**: `BFPXVGTDY2PK5PPYKP4HCN6CYG5JYFQGE`
- **Original Raw Backup**: `BNMCIUVQAKGNAQITZOJSERISPZHZWA2X7`

---

## 5. Self-Hosting & Local Development

### Build a matching web snapshot

The CLI can read both v1.0.0 and v1.1.0.
The website needs a release-aware SQLite index and a gallery built from the same snapshot.
To use the verified v1.1.0 download, replace the SQLite build command below with `cp --reflink=auto -P renren-v1.1.0/dialogue_fts.sqlite "$STAGE/dialogue_fts.sqlite"`.
Generate the gallery against that database and run the same verification.
Build from the matching `data/catalog.parquet`, `data/data/*.parquet` shards and `subtitle-backup-organized/` archive.
Keep the previous index and gallery in place while preparing a new pair.

Run these commands from the repository root on Linux.
The builder refuses to overwrite an existing SQLite file.
The optional ranking report lists route changes, split releases and proposed track changes without building SQLite.

```bash
set -eu
mkdir -p .search-work
STAGE="$(mktemp -d "$PWD/.search-work/candidate.XXXXXXXX")"
export STAGE
cp --reflink=auto -P data/catalog.parquet "$STAGE/catalog.parquet"
cp --reflink=auto -RP data/data "$STAGE/data"

# Optional review before building
uv run --no-project scripts/build_dialogue_fts.py "$STAGE/catalog.parquet" --report-only \
  --root subtitle-backup-organized > "$STAGE/ranking.jsonl"

uv run --no-project scripts/build_dialogue_fts.py "$STAGE/catalog.parquet" \
  --root subtitle-backup-organized --output "$STAGE/dialogue_fts.sqlite"
uv run --no-project scripts/build_gallery_catalog.py --offline \
  --db "$STAGE/dialogue_fts.sqlite" --root subtitle-backup-organized \
  --output "$STAGE/gallery-catalog.json"
uv run --no-project scripts/verify_search.py "$STAGE" \
  --root subtitle-backup-organized --gallery "$STAGE/gallery-catalog.json"
```

To reuse existing artwork and quotes offline, add `--metadata-input "$PWD/renren/data/gallery-catalog.json"` to the gallery command.
The builder skips conflicting release years and checks that each quote belongs to the selected folder.
The verifier compares archive bytes, catalog metadata, Parquet contents, cleaned dialogue, release membership and gallery counts.
The v1.1.0 snapshot contains 41,945 dialogue documents and 5,861 gallery releases.

### Start the website

Use the same shell with `STAGE` set to the absolute snapshot directory.
Bun runs SQLite and the search workers.

```bash
export SUBTITLE_DIR="$PWD/subtitle-backup-organized"
export SUBTITLE_DB_PATH="$STAGE/dialogue_fts.sqlite"
export GALLERY_DATA_PATH="$STAGE/gallery-catalog.json"
(cd renren && bun install --frozen-lockfile && bun --bun run dev)
```

For Docker Compose, select the same two files with `RENREN_INDEX_PATH` and `RENREN_GALLERY_PATH`.
The default origin listens on host loopback and ignores forwarded IP headers.
See the [server guide](./renren/README.md) for the proxy trust modes, MCP browser origins and instructions for switching or rolling back both mounts.

### Shared search code

The CLI and server ship separately.
They use the same generated OpenCC character conversion, query helpers and SQL for ranking dialogue by release.
After editing `scripts/normalize.ts.in`, `scripts/quote_ranking.sql` or the indexer's OpenCC mapping, regenerate both packages and run the parity test.

```bash
uv run --no-project scripts/generate_search_assets.py
uv run --no-project scripts/generate_search_assets.py --check
bun test --timeout 30000 scripts/search-parity.test.ts
```

### Local checks

```bash
uv run --no-project scripts/test_release_identity.py
uv run --no-project scripts/test_build_dialogue_fts.py
uv run --no-project scripts/test_gallery_build.py
(cd renren && bun run lint && bunx tsc --noEmit && bun test && bun --bun run build)
(cd cli && bun run lint && bun run typecheck && bun test && bun run build)
docker compose config --quiet
```

---

## License

[MIT](LICENSE)
