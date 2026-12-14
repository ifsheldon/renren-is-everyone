# renren-sub-search

Search and fetch subtitles from the **RenRen is Everyone** (`renren-archive/renren-subtitles`) archive by title, season/episode, language, TMDB ID, or dialogue quote.

- Web & API: <https://renren.alittlemagic.studio>
- Stateless MCP endpoint: `https://renren.alittlemagic.studio/api/mcp`
- Hugging Face Dataset: <https://huggingface.co/datasets/renren-archive/renren-subtitles>

## Quickstart (`bunx` / `npx`)

Use **Bun** with SQLite FTS5 and Zstandard support or **Node.js** `^22.16.0 || >=24.0.0`.
The Node.js 22.15.0 Linux binary lacks FTS5 support.

```bash
# Search metadata catalog (~20 MiB catalog.parquet, prompts before downloading)
bunx renren-sub-search search "絕命毒師" --season 3 --episode 1 --limit 3
npx renren-sub-search search "Top Gear India Special" --limit 1

# Full-text dialogue search (~3.44 GiB compressed SQLite FTS5 index, expanded ~5.41 GiB)
bunx renren-sub-search quote "凜冬將至" --limit 5

# Fetch a subtitle file by catalog id, sha256 prefix, or archive path
bunx renren-sub-search fetch 522700513c1ca6a8 -o india-special.ass

# Inspect or clean the local renren-sub-search cache
bunx renren-sub-search pull --status
bunx renren-sub-search clean --fts
```

Interactive downloads and cache deletions prompt for confirmation. For non-interactive scripts or agents (with user consent), pass `--allow-download` for network downloads or `-y` / `--yes` for both downloads and `clean`.

## Upgrading from 0.1.0 to 0.2.0

- The CLI now keeps downloads separate by dataset commit and verifies the Hugging Face v1.1.0 release against bundled checksums.
  Existing flat caches still work with `--offline --cache-dir <directory>`.
  Use a separate directory for managed downloads and allow space for a fresh copy of the indexes.
- Scripts that parse `--json pull` now receive one object with `status`, `downloaded` and `reused`.
  Read cache details from `status` and replace uses of the old `pulled` field with the appropriate file list.
- Quote search distinguishes remakes and title search favors complete tracks over fragments.
  Node.js 22 users need at least 22.16.0 for SQLite full-text search.

## Local offline snapshot

When running against a local repository snapshot (with `catalog.parquet`, `dialogue_fts.sqlite`, and `data/*.parquet` already present):

```bash
(cd cli && bun install --frozen-lockfile && bun run build)
export RENREN_SUB_SEARCH_CACHE="$PWD/data"
bun cli/dist/index.js --offline pull --status
bun cli/dist/index.js --offline --json search "絕命毒師" --season 3 --episode 1 --limit 3
bun cli/dist/index.js --offline search "Top Gear India Special" --limit 1
bun cli/dist/index.js --offline quote "凜冬將至" --limit 5
bun cli/dist/index.js --offline fetch 522700513c1ca6a8 -o india-special.ass
```

## Commands and options

- `search` reads `catalog.parquet` and supports `--category`, `--year`, `--season`, `--episode`, `--lang`, `--script`, `--tmdb-id` and `--limit`.
  Supply a title or at least one metadata filter.
  The default limit is 20 and the maximum is 100.
  Season and episode numbers can be zero.
  `--refresh` requires online mode.
  Use `--lang zh-en` for bilingual Chinese and English or `--script chs` for Simplified Chinese.
  Within each title match tier, the CLI lists marked fragments and blank timelines after other variants.
- `quote` reads `dialogue_fts.sqlite` and returns ranked matches with snippets and file variants.
  Queries of at least three characters use FTS5 trigrams.
  Shorter phrases require a slower scan.
  The default limit is 10 and the maximum is 25.
- `pull` inspects the selected snapshot by default.
  With `--catalog`, `--fts` or both, it refreshes the requested files online or validates existing files offline.
  Add `--status` for a final summary.
- `clean` removes managed index files after confirmation.
  Select either `--catalog` or `--fts`, or omit both to remove both indexes.
- `fetch` accepts a file ID, a unique SHA-256 prefix or an exact archive path.
  Offline retrieval needs the matching `data/*.parquet` shard under the cache directory.
  The CLI checks the selected row and its SHA-256 digest before returning the original bytes.
  Use `-o` to save binary subtitles.
  An existing regular output file will be overwritten.
  JSON output includes metadata and text, with null content for binary files.

## JSON output

With `--json`, successful commands emit one JSON value on stdout.
Prompts and errors go to stderr.
Every `pull` response has three fields, including when `--status` is combined with downloads.

- `status` describes the final cache directory, source, verification policy, files, total bytes and directory existence.
  Managed sources contain `repo`, `requestedRef` and the resolved `commit`.
- `downloaded` lists absolute paths of files downloaded by this invocation.
- `reused` lists absolute paths of requested files already present and verified offline.

Status-only invocations leave both lists empty.

## Cache and network access

`--cache-dir` overrides `RENREN_SUB_SEARCH_CACHE` and the platform cache directory named `renren-sub-search`.
`--offline` prevents all network requests.
The remote defaults are `--repo renren-archive/renren-subtitles --revision main`.
The CLI resolves a branch or tag to one commit for the entire command and stores each repository and commit in its own directory under the cache root.
It rechecks a moving revision and refreshes an expired catalog after 24 hours.
Use a full 40-character commit ID with `--revision` to pin a snapshot.
The CLI reuses the SQLite index only for that commit.
An online refresh updates the saved revision after the requested operations succeed.
Use `--offline` to reuse the last successful revision without network access.
For a flat local directory, set `--cache-dir` or `RENREN_SUB_SEARCH_CACHE` and pass `--offline` without `--repo` or `--revision`.
Use a separate cache root for managed downloads.

With an available remote dataset, `pull --catalog` fetches the metadata index and `pull --fts` streams and decompresses the dialogue database.
Allow space for the expanded database and any existing copy during refresh.
A remote `fetch` reads the Parquet footer and the selected row group with HTTP Range requests.
The size depends on the shard and binary groups can be much larger than text groups.

`pull --status` reports the selected source and its download verification policy.
`trusted-lock` checks the exact repository and commit against the SHA-256 and size in the bundled release lock.
`publisher-only` checks available publisher lengths and SHA-256 headers without a locally trusted digest.
`local` means a flat offline directory, and `unresolved` means no cached reference exists.
The CLI checks the catalog schema and reads the SQLite schema and FTS index before accepting a download or using a cached index.
Quote search uses the representative subtitle path to group matches by release folder.
The bundled lock pins [v1.1.0](https://huggingface.co/datasets/renren-archive/renren-subtitles/tree/v1.1.0), which updates the index while keeping the v1.0.0 catalog and subtitle shards unchanged.
Use `--revision v1.1.0` to select this release immediately if the cached `main` reference still points to v1.0.0.
Managed downloads use a separate directory for each revision.
The CLI also supports v1.0.0 and local builds.
Downloads are limited to 64 MiB for the catalog, 4 GiB for compressed SQLite and 8 GiB after decompression.
The lock covers the compressed SQLite stream.

Interactive downloads and cache deletion require confirmation.
Use `--allow-download` to authorize downloads in a non-interactive process.
`--yes` also authorizes deletion with `clean`.
Use `pull --status` to inspect the selected cache before running `clean --catalog` or `clean --fts`.
Status and cleanup always use local information and apply to one selected snapshot.
Cleanup refuses flat local datasets.
Avoid cleanup in a directory used by a running server.

## Verification

Run `bun run lint`, `bun run typecheck`, `bun test` and `bun run build` in `cli/`.
To inspect a local package, use `bun pm pack --destination ../.search-work`.
The prepack hook rebuilds the executable with the release lock embedded.
The executable reads its version from `package.json` at build time.
Run `npm publish --dry-run` from `cli/` to inspect the public package before publishing.
