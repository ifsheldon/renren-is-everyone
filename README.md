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
| **Full-Text Corpus** | **41,911** deduplicated representative works/episodes indexed with SQLite FTS5 (`trigram`) & OpenCC Traditional ↔ Simplified normalization |
| **Hugging Face Release** | [`renren-archive/renren-subtitles`](https://huggingface.co/datasets/renren-archive/renren-subtitles) — `catalog.parquet` (**20.19 MiB**) + **61** Zstd `data/*.parquet` shards (**3.06 GiB**) + `dialogue_fts.sqlite.zst` (**3.07 GiB**) |

---

## 1. Zero-Download Online Web, HTTP API & Public MCP

Explore the bilingual poster gallery and directory online at **[renren.alittlemagic.studio](https://renren.alittlemagic.studio)** (`/en` & `/zh`, warm daylight & dark screening-room themes), or query the archive directly without downloading gigabytes of data:

- **HTTP Search API**:
  - Metadata & title/episode search: `GET https://renren.alittlemagic.studio/api/search?q=绝命毒师&mode=meta&limit=20`
  - Dialogue quote reverse lookup: `GET https://renren.alittlemagic.studio/api/search?q=winter+is+coming&mode=quote&limit=10`
- **Public Stateless Streamable HTTP MCP** (no API key required):
  - Endpoint: `POST https://renren.alittlemagic.studio/api/mcp`
  - Tools: `search_subtitles`, `search_quotes`, `get_subtitle` (paginated text preview up to 200 lines / 100 KiB, or direct `/file/...` URL for binary `.sup`)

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

`cli/` provides a zero-native-compile TypeScript CLI (`bunx` / `npx` on Node ≥ 22.5 or Bun) backed by Hugging Face Parquet + SQLite FTS5. It always prompts `[y/N]` (or requires `-y` / `--yes`) before downloading caches into `~/.cache/renren-sub-search`.

```bash
# Search titles, seasons, episodes, languages, or zh_script (chs/cht)
bunx renren-sub-search --yes search "絕命毒師" --season 3 --episode 1 --limit 3

# Reverse-lookup a work from a Chinese or English dialogue quote
bunx renren-sub-search --yes quote "winter is coming" --limit 5

# Fetch a single original subtitle via HTTP Range (~1–2 MiB Row Group only)
bunx renren-sub-search --yes fetch 522700513c1ca6a8 -o top-gear-india-special.ass

# Work offline against cached data or inspect/clean cache
bunx renren-sub-search pull --status
bunx renren-sub-search --offline quote "凛冬将至"
bunx renren-sub-search --yes clean
```

To run the CLI directly from this repository snapshot against `data/`:

```bash
(cd cli && bun install --frozen-lockfile && bun run build)
bun cli/dist/index.js --offline --cache-dir "$PWD/data" search "Top Gear India Special" --limit 1
```

See [cli/README.md](./cli/README.md) and [cli/SKILL.md](./cli/SKILL.md) for all flags and agent guidelines.

---

## 3. Hugging Face Dataset & DuckDB

Full lossless Parquet shards, catalog metadata, and the compressed SQLite full-text index are hosted on Hugging Face at **[`renren-archive/renren-subtitles`](https://huggingface.co/datasets/renren-archive/renren-subtitles)** (pinned in [`dataset-lock.json`](./dataset-lock.json)):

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

### Web App (`renren/`, Next.js 16 + Bun)

Run under Bun so built-in `bun:sqlite` is available:

```bash
cd renren
bun install --frozen-lockfile
export SUBTITLE_DIR="$PWD/../subtitle-backup-organized"
export SUBTITLE_DB_PATH="$PWD/../data/dialogue_fts.sqlite"
bun --bun run dev
```

Or deploy via Docker Compose (`./subtitle-backup-organized`, `./renren/data`, and `./data/dialogue_fts.sqlite` mounted `:ro`):

```bash
docker compose up -d --build
```

See [renren/README.md](./renren/README.md) and [docs/DESIGN.md](./docs/DESIGN.md) for architecture details and design guidelines.

### Shared search code

The CLI and server ship separately.
They use the same generated OpenCC character conversion, query helpers and SQL for ranking dialogue by release.
After editing `scripts/normalize.ts.in`, `scripts/quote_ranking.sql` or the indexer's OpenCC mapping, regenerate both packages and run the parity test.

```bash
uv run --no-project scripts/generate_search_assets.py
uv run --no-project scripts/generate_search_assets.py --check
bun test scripts/search-parity.test.ts
```

### Index Rebuild & End-to-End Verification

```bash
# Rebuild SQLite FTS5 from a matching catalog.parquet and subtitle-backup-organized/
uv run --no-project scripts/build_dialogue_fts.py data/catalog.parquet --output data/dialogue_fts.sqlite

# Run full archive, Parquet, and SQLite verification + test suites
uv run --no-project scripts/verify_search.py data
uv run --no-project scripts/test_build_dialogue_fts.py
(cd renren && bun run lint && bun test && bun --bun run build)
(cd cli && bun run lint && bun test)
```

---

## License

[MIT](LICENSE)
