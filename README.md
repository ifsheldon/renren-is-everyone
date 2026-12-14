# Ren Ren is Everyone

Project website is [renren.alittlemagic.studio](https://renren.alittlemagic.studio).

## Download Subtitles

* Original subtitles can be downloaded with Resilio Sync with the key `BNMCIUVQAKGNAQITZOJSERISPZHZWA2X7`
* Cleaned subtitles can be downloaded with Resilio Sync with the key `BFPXVGTDY2PK5PPYKP4HCN6CYG5JYFQGE`

## Local subtitle search

The [CLI](./cli/README.md) searches titles and dialogue in Chinese and English and retrieves original subtitle bytes.
The [site](./renren/README.md) exposes the same archive through HTTP and MCP.
The dataset and CLI release are pending.
Run these examples from the repository root with the local snapshot in `data/`.

```bash
(cd cli && bun install --frozen-lockfile && bun run build)
bun cli/dist/index.js --offline --cache-dir "$PWD/data" search "絕命毒師" --season 3 --episode 1 --limit 3
bun cli/dist/index.js --offline --cache-dir "$PWD/data" quote "winter is coming" --limit 5
```

Title search reads `data/catalog.parquet`.
Offline file retrieval also needs the corresponding shard under `data/data/`.
Quote search and the server use `data/dialogue_fts.sqlite`.
The large files and the organized archive are excluded from Git.

To regenerate the SQLite index from a matching catalog and organized archive, choose an unused output path.
The builder checks representative file hashes and validates the database before placing it at the output path.

```bash
uv run --no-project scripts/build_dialogue_fts.py data/catalog.parquet --output data/dialogue_fts.sqlite
uv run --no-project scripts/test_build_dialogue_fts.py
uv run --no-project scripts/verify_search.py data
```

The verification command compares every shard entry with its source file and checks file IDs, work membership, representative ordering and FTS row IDs.
Keep all files from one snapshot together.
After moving subtitles, regenerate the catalog and shards, rebuild the index, and run `uv run --no-project python generate_sitemap.py`.
See the [dataset handoff](./docs/dataset-and-search-handoff.md) for the current local snapshot and release status.

## Frontend

Run Next.js under Bun for `bun:sqlite`.

```bash
cd renren
bun install --frozen-lockfile
export SUBTITLE_DB_PATH="$PWD/../data/dialogue_fts.sqlite"
bun --bun run dev
```

For a production build use `bun --bun run build` and `bun --bun run start` from the same directory.
Docker Compose mounts the organized subtitles, gallery data and SQLite database read-only.
See [local server and Docker setup](./renren/README.md) before starting the service.

## LICENSE
[MIT](LICENSE)
