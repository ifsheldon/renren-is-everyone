# Ren Ren is Everyone

## Run locally

First follow the [local build instructions](../README.md#5-self-hosting--local-development) and keep `STAGE` set to the absolute dataset directory.
Run these commands in `renren/`.
The server uses Bun's built-in SQLite driver.

```bash
bun install --frozen-lockfile
export SUBTITLE_DIR="$PWD/../subtitle-backup-organized"
# Use the matching pair built in the root README.
export SUBTITLE_DB_PATH="$STAGE/dialogue_fts.sqlite"
export GALLERY_DATA_PATH="$STAGE/gallery-catalog.json"
bun --bun run dev
```

Open [localhost:3000](http://localhost:3000) to browse the archive.
The organized files and the SQLite index must come from the same snapshot.
A missing database returns HTTP 503 on searches.
Run `bun run lint`, `bun test` and `bunx tsc --noEmit` to check changes.
For a local production server run `bun --bun run build` followed by `bun --bun run start`.

## Build a matching gallery

Run the following from the repository root after building the release-aware SQLite index.
The full site expects `renren/data/gallery-catalog.json` or an explicit `GALLERY_DATA_PATH`.
The gallery and SQLite snapshot IDs must match.

```bash
uv run --no-project scripts/build_gallery_catalog.py --offline --db "$STAGE/dialogue_fts.sqlite" --output "$STAGE/gallery-catalog.json"
uv run --no-project scripts/verify_search.py "$STAGE" --gallery "$STAGE/gallery-catalog.json" --gallery-only
```

The offline builder needs no credentials.
Supply `--metadata-input` with a previous local gallery JSON to reuse matching artwork, aliases and quotes.
Use a new output path when comparing candidates.
Release membership, counts, route slugs and seasons always come from the selected SQLite file.
A fresh offline build uses text covers when artwork is unavailable.
Use `scripts/build_gallery_pilot.py` with the same options to create a curated development sample.
Set `GALLERY_DATA_PATH` explicitly to that `gallery-pilot.json` for local development.

For optional online enrichment, supply `TMDB_ACCESS_TOKEN` through the environment and omit `--offline`.
The builder uses bearer authentication for missing metadata on movie and TV shelves and keeps mixed shelves on matched local metadata when the media type is uncertain.
It caches successful lookups and confirmed misses under `.search-work/tmdb-cache/details-v2/` by default.
Override the cache parent with `--cache-dir` and the archive directory with `--root`.
Authentication failures and exhausted retries abort the build without replacing the previous output.
Keep local metadata and credentials out of Git.

`GET /api/gallery` returns a `snapshotId`.
Use it as the `snapshot` query parameter on subsequent pages to avoid combining results from different builds.
Missing or mismatched data returns an uncached HTTP 503 on the gallery API and the core sitemap.

## Language and indexing

The server renders English pages with `lang="en"` and Chinese pages under `/zh` with `lang="zh-Hans"`.
The language switch loads the translated page and preserves the current search filters.
Indexable pages use a self-referencing canonical URL and link to both languages with `hreflang`, with English as `x-default`.
Canonical URLs and social previews use the public origin in [site.ts](src/lib/site.ts).
Set that origin before building a deployment for a different domain.

The search forms at `/search` and `/zh/search` can be indexed.
URLs containing `q`, `mode`, `category` or `lang` send `noindex, follow` and omit the query from preview metadata.

## Subtitle readers

Directory and reader pages include a breadcrumb trail in JSON-LD.
Text subtitles render as selectable, keyboard-scrollable text in the initial HTML.
The reader matches both the file ID and the exact archive path to show the title, year, episode, language and format when available.
If the index is missing or the path does not match, the reader uses the filename and still serves the original file.
Binary tracks redirect to the download endpoint.

## Gallery navigation and sitemaps

The homepage keeps its interactive filters and links to server-rendered listings for each populated category.
Each listing links to the titles on that page and all page numbers in its category.
The first page uses `/gallery/movies` and subsequent pages use URLs such as `/gallery/movies?page=2`.
The Chinese version adds the `/zh` prefix and preserves the page number.
The homepage identifies the site with `WebSite` JSON-LD.
Category and work pages include breadcrumb data, and work previews use gallery artwork when available.

Submit [sitemap.xml](https://renren.alittlemagic.studio/sitemap.xml) as the sitemap index.
It links to `/sitemap-core.xml` for both languages and `/sitemap-files-N.xml` for text subtitle readers.
The listings and core sitemap share a page size of 96 releases.
When refreshing cached sitemaps, purge the index and the root-level child URLs together.
API responses, including raw downloads, send `X-Robots-Tag: noindex`.

## HTTP search

```bash
curl -G http://localhost:3000/api/search --data-urlencode 'q=絕命毒師' -d mode=meta -d season=3 -d episode=1
curl -G http://localhost:3000/api/search --data-urlencode 'q=凜冬將至' -d mode=quote -d limit=5
```

`GET /api/search` returns `mode`, `query`, `meta` and `quotes`.
The required `q` accepts up to 80 characters.
Traditional Chinese is normalized for search.
The optional positive `limit` applies to each result set up to its cap.

| Mode            | Minimum query length | Results                                                                                           |
| --------------- | -------------------- | ------------------------------------------------------------------------------------------------- |
| `meta`          | 2                    | Up to 20 subtitle files, filtered by `category`, `year`, `season`, `episode`, `lang` and `script` |
| `quote`         | 3                    | Up to 10 dialogue matches, with a snippet and matching file variants                              |
| `all` (default) | 2                    | Metadata plus dialogue results for queries of at least 3 characters                               |

Search uses one representative text per release or episode and keeps at most two matches per series.
Each metadata and dialogue result includes a nullable `gallerySlug` for `/gallery/{category}/{gallerySlug}`.
The search `slug` identifies the title and can be shared by remakes.
Use the file links alone for results without a gallery release.
Category and language filters apply to the title and file list only.
The first file on a quote hit is the indexed subtitle.
Use the returned `fileUrl` directly for the reader or binary download.
Directory and gallery links send binary tracks directly to downloads.
The reader and directory listing check the current file identity and modification time before reusing cached content.
The archive accepts regular ASS, SSA, SRT, SUB, VTT and SUP files and rejects symlink aliases, hidden entries and unsupported extensions.
Use `/api/download/` followed by the individually URL-encoded path segments to retrieve an original file.

## MCP

Send JSON-RPC 2.0 requests to `POST /api/mcp` with `Content-Type: application/json`.
This stateless endpoint requires no API key.

```bash
curl http://localhost:3000/api/mcp -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_quotes","arguments":{"phrase":"winter is coming","limit":5}}}'
```

- `search_subtitles` takes `query` and the metadata filters shown above.
- `search_quotes` takes `phrase` and an optional `limit`.
- `get_subtitle` takes `path_or_id`, zero-based `offset_line` and `max_lines` up to 200.

The request body is limited to 32 KiB.
A subtitle preview response fits in 100 KiB including both MCP representations.
While `hasMore` is true, advance the offset by `returnedLines`.
A single oversized line can be truncated.
Binary `.sup` files return a download link and no text.

## Docker and access limits

Compose mounts the archive, the SQLite database and one gallery file read-only.
The default host paths are `subtitle-backup-organized/`, `data/dialogue_fts.sqlite` and `renren/data/gallery-catalog.json`.
Use the following settings from the repository root to select a verified pair in a separate staging directory.

```bash
export RENREN_INDEX_PATH="$STAGE/dialogue_fts.sqlite"
export RENREN_GALLERY_PATH="$STAGE/gallery-catalog.json"
docker compose config --quiet
```

The container reads the files at `/data/subtitles.sqlite` and `/app/data/gallery-catalog.json`.
Before deployment, retain the previous image, mount paths and proxy settings together.
For a planned rollout, use the same environment and run `docker compose up -d --build --force-recreate` so both file mounts change together.
Verify both locales, gallery counts, title search, quote search and a binary download before retiring the previous set.
To roll back, restore the prior image and Compose configuration including both paths and recreate the service with `--no-build`.

Expose the origin only through a trusted proxy that sets or replaces client IP headers.
Compose publishes only `127.0.0.1:3006` for a tunnel running on the host.
For a containerized tunnel, remove host port publishing and connect only the tunnel and app on a private Docker network.
The default `SUBTITLE_PROXY_MODE=direct` ignores forwarding headers and shares one local quota because route handlers lack a verified socket address.
After isolating the origin, set `SUBTITLE_PROXY_MODE=cloudflare` for a trusted tunnel setting `CF-Connecting-IP`, or `forwarded` for a trusted proxy replacing `X-Forwarded-For` with a single address.
Missing, invalid and multi-hop values share the local quota.
Set `MCP_ALLOWED_ORIGINS` to a comma-separated list of exact browser origins such as `https://renren.alittlemagic.studio`.
By default MCP denies requests carrying an Origin header and accepts native clients without one.
Accepted notifications receive an empty HTTP 202.
Each process permits 30 metadata requests, 10 requests including quote search and 30 MCP requests per IP per minute.
Excess requests return 429 and a `Retry-After` header.
HTTP and MCP share four quote-search slots, with 503 and a two-second retry when full.
Two Bun workers run uncached SQLite searches with at most twelve more jobs queued.
Concurrent identical queries share a job.
Each request retains its quote slot until its SQLite work settles, including after a disconnect.
Replacing the SQLite file retires the pool and invalidates cached searches.
The production build bundles the worker at `.next/search-worker.js`.
Run `SUBTITLE_DB_PATH="$STAGE/dialogue_fts.sqlite" bun scripts/benchmark_search.ts` from the repository root to compare response times, timer delays and result IDs with and without workers.
Successful HTTP searches allow one hour of browser caching and one day of shared caching.
MCP responses use `no-store`.
