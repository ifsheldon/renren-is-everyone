# Ren Ren is Everyone

## Run locally

Run these commands in `renren/`.
The server uses Bun's built-in SQLite driver.

```bash
bun install --frozen-lockfile
export SUBTITLE_DIR="$PWD/../subtitle-backup-organized"
export SUBTITLE_DB_PATH="$PWD/../data/dialogue_fts.sqlite"
bun --bun run dev
```

Open [localhost:3000](http://localhost:3000) to browse the archive.
The organized files and the SQLite index must come from the same snapshot.
A missing database returns HTTP 503 on searches.
Run `bun run lint`, `bun test` and `bunx tsc --noEmit` to check changes.
For a local production server run `bun --bun run build` followed by `bun --bun run start`.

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
The first file on a quote hit is the indexed subtitle.
Use the returned `fileUrl` directly for the reader or binary download.
Directory and gallery links send binary tracks directly to downloads.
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

From the repository root, check that `subtitle-backup-organized/`, `renren/data/gallery-pilot.json` and `data/dialogue_fts.sqlite` exist.
Run `docker compose config --quiet` to validate configuration.
When deploying, `docker compose up -d --build` serves the site on port 3006.
The raw SQLite file is mounted read-only at `/data/subtitles.sqlite`.
Recreate the container after replacing a bind-mounted database file.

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
Successful HTTP searches allow one hour of browser caching and one day of shared caching.
MCP responses use `no-store`.
