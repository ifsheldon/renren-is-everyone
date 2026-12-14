# Archive and search remediation implementation plan

> **Status** · Implemented and verified locally on 2026-12-15 against `d325000`.
> The [verification record](#local-verification-record) summarizes results and the decisions made during implementation.
> [Hugging Face v1.1.0](https://huggingface.co/datasets/renren-archive/renren-subtitles/tree/v1.1.0) is published.
> Website deployment and npm publication remain pending.

**Goal**

Make every result open the intended release, search complete dialogue where available, and keep each client on a consistent dataset while protecting the archive and its credentials.

**Architecture**

Use the Parquet catalog and organized subtitle bytes as build inputs.
Derive release membership once in SQLite, generate gallery metadata from those releases, and use the same identifiers in search, gallery routes and sitemaps.
Keep the HTTP server, MCP and CLI aligned through common fixtures and explicit snapshot identities.

**Technology**

Next.js 16, React, TypeScript, Bun, SQLite FTS5, Python 3.12+, PyArrow, OpenCC, Hyparquet and Docker Compose.

**Scope and references**

This document covers the repository review at `d325000`.
Read the [archive workflow](../../../README.md), [server contract](../../../renren/README.md), [CLI contract](../../../cli/README.md), [gallery design](../../gallery-design.md) and [release lock](../../../dataset-lock.json) alongside it.
The evidence below comes from the reviewed snapshot.
Checked items record verified work.
The deployment checklist applies only to a future rollout.

## Global constraints

- Leave both original backups and `subtitle-backup-organized/` read-only throughout this work.
- Preserve path-derived file IDs, original subtitle bytes, SHA-256 values and Parquet coordinates.
- Use `uv run --no-project` for Python and Bun for JavaScript and TypeScript tooling.
- Follow [the web application instructions](../../../renren/AGENTS.md) and read the relevant installed Next.js guides before changing application code.
- Keep temporary files, reports and generated data in ignored project-local directories.
- Keep credentials out of URLs, outputs, fixtures, JSON caches and logs.
- Update English and Chinese behavior together, including labels, error states and links.
- Run the targeted check for each task before implementing the fix, confirm the expected failure, then rerun it after the change.
- Use focused commits and keep website deployment and npm publication pending.

## Review focus

| Condition | Required outcome | Task |
|---|---|---|
| A collection contains several films, or a title has multiple remakes | One gallery page per release, with exactly its own file IDs | 4, 7 |
| A short bilingual clip competes with a full subtitle | A quote near the end of the complete version is searchable | 5 |
| A subtitle changes without changing its path | Verification detects stale dialogue even when all IDs match | 6 |
| A branch advances between catalog and shard requests | Every operation reads a single resolved revision | 8 |
| An earlier gallery request finishes after a new selection | Only the currently selected results and page counters survive | 11 |

## Execution order

| Work | Dependencies | Deliverable |
|---|---|---|
| 1–3 · Service boundaries, file access and TMDB | Independent, with gallery integration in 7 | Local security fixes with targeted regression tests |
| 4–6 · Release identity, dialogue and verification | 4 before 5, both before 6 | A tested builder and verifier using small fixtures |
| 7 · Gallery and routes | 2, 3, 4 and 6 | Consistent membership from SQLite through both locales |
| 8–10 · CLI cache, downloads and command behavior | 8 before 9, validate the schema from 4 in 9 | Isolated downloads and repeatable offline operation |
| 11 · Search and gallery interactions | Can start independently, integrate with 7 | Correct controls, pagination and error states |
| 12 · Search maintenance and performance | Stabilize the schema and result contracts first | Measured changes with equivalent results |
| 13 · Staged verification and handoff | Tasks 1–11 and the measurement tools from 12 | One verified local candidate and a rollback procedure |

Use fixtures for iteration.
Make the full SQLite build once the schema and selection rules have settled.
Performance work that leaves the schema unchanged can follow the correctness fixes independently.

## Task 1. Restrict origin access and validate MCP requests

**Files** · `docker-compose.yml`, `renren/src/lib/rate-limit.ts`, `renren/src/app/api/{search,mcp}/route.ts`, `renren/src/lib/search.test.ts`, `renren/README.md`.

- [x] Add tests for direct requests, a trusted proxy supplying a valid IP, invalid or absent forwarding information, and independent metadata, quote and MCP rate windows.
- [x] Bind the existing host port to `127.0.0.1:3006:3006` for a host-based tunnel.
- [x] Document the private-network deployment variant for a containerized tunnel.
- [x] Give `getClientIp` an explicit trust mode that defaults to direct access and accepts a validated client IP only from the configured ingress.
- [x] Require that ingress to replace incoming client IP headers and prevent direct access to the origin when proxy trust is enabled.
- [x] Validate any supplied MCP `Origin` against configured exact origins before body parsing, returning an uncached 403 on rejection and allowing native clients that omit the header.
- [x] Test allowed, unknown, malformed and null origins, plus the existing 32 KiB request and 100 KiB preview limits.
- [x] Return an empty 202 for accepted JSON-RPC notifications and keep request IDs on ordinary replies.
- [x] Keep per-client rate counters out of shared cached responses and preserve `Retry-After` on 429 and 503 responses.

**Check** · Run `docker compose config --quiet` and `(cd renren && bun test src/lib/search.test.ts)`.
Inspect the rendered port binding and verify that rejected origins never reach a search handler.
The deployment risk depends on actual network reachability.
See [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/), [forwarded client addresses](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For) and the [MCP transport specification](https://modelcontextprotocol.io/specification/2025-03-26/basic/transports).

## Task 2. Centralize subtitle access and binary handling

**Files** · Create `renren/src/lib/subtitle-path.ts` and `subtitle-path.test.ts` beside it.
Update `files.ts`, `gallery.ts`, `search.ts`, `subtitle-meta.ts`, the download route, both file pages, `FileExplorer.tsx` and `gallery/SubtitleArchiveBrowser.tsx`.

- [x] Exercise one valid nested file, a filename with literal percent signs and consecutive dots, a hidden entry, a non-regular file and symlinked files or directories inside and outside a temporary root.
- [x] Define a validated `ArchivePath` and a server-only resolver returning a discriminated union of directory, text subtitle or binary subtitle, with a distinct absent result.
- [x] Validate decoded segments once at each framework boundary, reject unsafe components and links, and verify containment under the real archive root before listing or opening files.
- [x] Inventory the existing extensions, including course materials, before narrowing allowed file types.
- [x] Share the client-safe URL builder and language prefix handling across search, gallery and directory links.
- [x] Send every `.sup` result to the original-byte download endpoint, omit the reader action and guard direct reader URLs in both locales.
- [x] Stream downloads from a checked regular file and close the handle on completion, cancellation or failure.
- [x] Compare bytes for a binary fixture and a text fixture with a BOM and CRLF endings, and confirm MCP still returns a download link for binary content.

**Check** · Run `(cd renren && bun test src/lib/subtitle-path.test.ts src/lib/gallery.test.ts src/lib/subtitle-preview.test.ts src/lib/search.test.ts)`.
The reviewed catalog contains 105 binary subtitles, with the largest measuring 28,827,466 bytes.
None should enter a UTF-8 reader, text cache or rendered page payload.

## Task 3. Make gallery metadata generation reproducible

**Files** · Create `scripts/tmdb_client.py` and `scripts/test_gallery_build.py`.
Update `scripts/build_gallery_catalog.py`, `scripts/build_gallery_pilot.py`, `README.md` and `renren/README.md`.

- [x] Use a fake HTTP transport to test successful metadata, 404, authentication failures, throttling, timeouts, malformed JSON and exhausted retries.
- [x] Replace both HTTP clients with one client using [TMDB bearer authentication](https://developer.themoviedb.org/docs/authentication-application), a shared request limiter and bounded retries.
- [x] Distinguish a confirmed missing record from transient failure and invalid credentials.
- [x] Cache only successful records and confirmed misses keyed by media type and TMDB ID, stop on authentication failures and leave transient failures retryable.
- [x] Start a fresh cache namespace because existing negative entries combine permanent and temporary failures.
- [x] Replace machine-specific directories with repository-relative defaults and explicit `--db`, `--root`, `--output` and `--cache-dir` paths.
- [x] Add `--offline` to prevent network calls and permit generation from SQLite and available local metadata without credentials.
- [x] Make the pilot an optional editorial input and allow an explicit `--metadata-input` pointing to local gallery JSON for offline enrichment in task 7.
- [x] Write a complete validated JSON file through a private temporary file in the destination directory, then atomically replace the candidate.

**Check** · Run `uv run --no-project scripts/test_gallery_build.py` using the same inline dependency declarations as the other Python tests.
An offline fixture build must work from a different checkout path with no personal scratch files.
A failed refresh must leave the previous good output intact.

## Task 4. Separate gallery releases from ranked search documents

**Files** · Create `scripts/release_identity.py` and `scripts/test_release_identity.py`.
Update `scripts/build_dialogue_fts.py`, `scripts/test_build_dialogue_fts.py`, `renren/src/lib/search.ts`, `cli/src/fts.ts` and the associated SQLite fixtures.

The reviewed gallery assigned 473 entries to 170 shared directories and merged 51 category/slug pairs with multiple TMDB IDs.
The following identifiers serve different purposes.

| Field | Meaning | Rule |
|---|---|---|
| `files.id` | One archived file | Preserve the existing path-derived value |
| `release_id` | One film, series, course or other gallery work | Use the validated archive-relative work directory including the individual film directory within a collection |
| `work_id` | One ranked dialogue document, often an episode | Local to a single SQLite build and unsuitable for public URLs |
| `route_slug` | Public detail-page segment within a category | Allocate once per release and enforce uniqueness in SQLite |
| `snapshot_id` | Matching SQLite and gallery artifacts | Derive from the catalog SHA-256, index format version and a digest of release membership and representative choices |

- [x] Add fixtures for two films under one collection, remakes with identical title slugs, one TV series with multiple seasons, season zero, loose specials, courses, missing TMDB IDs and a binary-only file.
- [x] Inspect a grouped report of category, collection, path depth, year, slug and TMDB ID before finalizing the folder rules.
- [x] Parse the catalog's `collection` field together with the category layout to locate the full work directory and keep TV seasons within one series.
- [x] Reject ambiguous associations with a report listing the affected paths and conflicting metadata for review.
- [x] Create `releases(release_id, category, route_slug, title_en, title_zh, year, tmdb_id)` with a primary key on `release_id` and a unique constraint on `(category, route_slug)`.
- [x] Choose the catalog slug when unique, append the release year for collisions and use a deterministic digest of the release path when the year is absent or still ambiguous.
- [x] Select coherent title metadata from a single release and keep optional TMDB enrichment separate from membership.
- [x] Add an indexed `files.release_id` and a corresponding `works.release_id` for gallery categories while keeping unclassified files available to search and download.
- [x] Include release identity in dialogue grouping and result diversity rules, retaining season, episode and the existing distinction between unnumbered recordings.
- [x] Preserve separate category and slug groups for unclassified works with no gallery release, so null release IDs cannot collapse them into one result group.
- [x] Emit the snapshot ID in a single SQLite metadata row and include it in gallery JSON in task 7.
- [x] Add a read-only `--report-only` mode to the builder that lists release conflicts, old and new routes, proposed representative changes and their reasons without producing an index.

**Check** · Run `uv run --no-project scripts/test_release_identity.py` and `uv run --no-project scripts/test_build_dialogue_fts.py`.
Reversing the fixture order must yield the same membership and route map.
Every gallery-eligible file must have exactly one release, including binary files that lack a dialogue document.

## Task 5. Prefer complete dialogue and usable subtitle variants

**Files** · Update `scripts/build_dialogue_fts.py`, `scripts/test_build_dialogue_fts.py`, `cli/src/catalog.ts`, `cli/src/catalog.test.ts`, `cli/src/fixtures/generate.py` and `renren/src/lib/search.ts`.

- [x] Add competing variants of one release with an unmarked short bilingual SRT, a complete bilingual ASS, a full single-language track, an empty timing template and a damaged broadcast fragment.
- [x] Assert that a unique line near the end of the complete track matches FTS and returns the correct representative first.
- [x] Derive coverage from usable dialogue cues and reliable start/end times for competing text variants, reusing validated source reads and bounding memory per group.
- [x] Classify named fragments, timing templates and tracks without usable dialogue separately from complete candidates.
- [x] Start by flagging a timed candidate spanning less than half the longest credible timeline in the same group and inspect the proposed changes before adopting that threshold.
- [x] Include short episodes, corrupt terminal timestamps, split discs, alternate cuts and untimed tracks in the comparison report to catch false positives.
- [x] Rank completeness ahead of language and format, use a stable path tie-breaker and preserve every variant for retrieval.
- [x] Use only catalog-visible evidence for CLI title searches and push marked fragments and templates behind usable equivalent hits before applying the limit.
- [x] Adjust web metadata ordering for the same marked variants and preserve existing category, language and episode filters.
- [x] Regenerate the synthetic CLI fixtures with `(cd cli && uv run --no-project --with pyarrow src/fixtures/generate.py)` and inspect the fixture changes.

**Check** · Run `uv run --no-project scripts/test_build_dialogue_fts.py`, `(cd cli && bun test src/catalog.test.ts)` and `(cd renren && bun test src/lib/search.test.ts)`.
Use the following reviewed cases as acceptance checks on the staged index.

| Case | Observed defect | Required result |
|---|---|---|
| *2012* | 27 cues ending at 00:01:41 | A late line from the 2,033-cue track ending at 02:33:11 matches |
| *J.T. LeRoy* | 293 cues ending at 00:16:39 | A late line from a 1,672-cue bilingual track ending at 01:48:34 matches |
| *The Vampire Diaries* S05E18 | A 6.30 KiB broadcast fragment ranks first | A complete matching track wins at limit 1 |
| *To Rome With Love* | Blank timelines occupy leading results | Complete matching tracks precede templates |

## Task 6. Verify the contents of the search index

**Files** · Update `scripts/verify_search.py` and `scripts/test_build_dialogue_fts.py`.
Extend `scripts/test_gallery_build.py` for the gallery checks in task 7.

- [x] Construct a valid synthetic dataset and change only the stored FTS dialogue while retaining every ID, path and representative association.
- [x] Add a second regression that updates the source, Parquet payload and catalog hash together while leaving the previous SQLite text in place.
- [x] Exercise stale title, season and language fields, a missing release association and an incorrect representative from another release.
- [x] Compare each file's searchable metadata with the normalized catalog row and verify release membership, foreign keys and unique routes.
- [x] Recompute each selected representative's cleaned dialogue from verified source bytes and compare it with the actual FTS title and dialogue columns in bounded batches.
- [x] Keep fixture expectations for the winning tracks independent of the production ranking function.
- [x] Preserve the current full archive walk, shard-coordinate, byte, hash and row-count checks.
- [x] Report failures by file ID, release and affected field without dumping dialogue or credentials.
- [x] Add an optional `--gallery PATH` argument that enables the SQLite-to-gallery comparisons defined in task 7.

**Check** · Run `uv run --no-project scripts/test_build_dialogue_fts.py`.
Every stale-content fixture must fail verification for its specific mismatch, and the unmodified fixture must pass.

## Task 7. Drive both gallery locales from indexed membership

**Files** · Update both gallery builders, `renren/src/lib/{gallery,gallery-types,search,sitemap}.ts`, corresponding tests, `components/gallery/`, `components/{DirectoryPageView,SearchExperience}.tsx`, both gallery detail routes, the gallery API and the core sitemap handler.
Update `docs/gallery-design.md` to reflect the final route and episode rules.

- [x] Build gallery records by release and derive the displayed subtitle count from all associated files, including download-only binaries.
- [x] Source pilot candidates from the release table and accept existing artwork and curated quotes only when the release identity matches and the quote source belongs to it.
- [x] Set `GalleryWork.id` and `relPath` from the release identity, use `GalleryWork.slug` for the public route and keep the original searchable title slug separate in search results.
- [x] Add a nullable `gallerySlug` to metadata and quote results and use it for links only when a gallery release exists.
- [x] Replace recursive directory walking in `getWorkSubtitleTree` with one indexed query for the selected release's files.
- [x] Group by the indexed season and episode, preserve season zero and use filename parsing only for missing information such as unnumbered course lectures.
- [x] Count distinct positive season numbers and display season-zero specials separately.
- [x] Resolve directory links, featured cards, related works, search results and both sitemap locales from the same route map.
- [x] Remove hard-coded archive totals from the directory and search pages, including the stale 317,906 figure, and read current totals from the loaded snapshot.
- [x] Check JSON shape, snapshot ID, unique routes, exact folders and aggregate counts before caching the catalog.
- [x] Return an uncached 503 from the gallery API and core sitemap on missing, invalid or mismatched data, and display a localized unavailable state on affected pages.
- [x] Load the pilot only when explicitly selected for development and prevent a missing full catalog from silently shrinking production results.
- [x] Extend `verify_search.py --gallery` to compare the complete release set, route uniqueness, counts and featured quote membership against SQLite.

**Check** · Run `uv run --no-project scripts/test_gallery_build.py` and `(cd renren && bun test src/lib/gallery.test.ts src/lib/search.test.ts src/lib/sitemap.test.ts)`.
Verify set equality of file IDs as well as the displayed counts.

| Reviewed case | Expected result on the unchanged archive |
|---|---|
| *Avengers Endgame* | Exactly 31 files and no sibling films |
| *The Lion King* | Separate 1994 and 2019 pages with eight and 16 files respectively |
| *Game of Thrones* | Eight numbered seasons |
| TV files with known episodes | Zero missing or differing episode assignments, covering the 5,065 missing and 27 conflicting text files observed across 115 shows |
| Gallery failure | No successful empty catalog, pilot substitution or cacheable incomplete core sitemap |

## Task 8. Isolate CLI caches by repository and immutable revision

**Files** · Create `cli/src/snapshot.ts` and `cli/src/snapshot.test.ts`.
Update `cli/src/{cache,download,catalog,index}.ts` and their existing tests.

- [x] Create two fake repositories with identically named files and two revisions of the same repository.
- [x] Define a validated `SnapshotRef` containing the repository, requested ref and resolved commit, plus a distinct local-directory source.
- [x] Resolve a moving ref such as `main` once per refresh and use that commit for the catalog, SQLite download and all remote shard ranges in the command.
- [x] Store managed artifacts below a snapshot-specific directory derived from the validated repository and commit, using a safe digest for filesystem keys.
- [x] Persist the requested-ref mapping atomically after the requested files pass verification, retaining the previous mapping on cancellation or failure.
- [x] Keep the documented 24-hour catalog refresh policy and show the selected revision in status output.
- [x] On a revision change, report a missing index for the new snapshot and request consent before downloading it.
- [x] Resolve managed offline operations entirely from local metadata and fail clearly when the requested identity is unavailable.
- [x] Treat an explicit flat `--offline --cache-dir` or `RENREN_SUB_SEARCH_CACHE` snapshot as local input when no remote selector was supplied.
- [x] Reject an explicit repository or revision against an unlabelled flat directory and keep managed cleanup away from local dataset inputs.
- [x] Scope `pull --status` and `clean` to the selected snapshot, preserve unrelated files and retain separate consent for deletion.

**Check** · Run `(cd cli && bun test src/snapshot.test.ts src/cache.test.ts src/catalog.test.ts src/cli.test.ts)`.
A mocked change of `main` between catalog and shard access must leave the current operation on the original commit.
Offline tests must record zero network calls.

## Task 9. Validate downloaded indexes before use

**Files** · Update `cli/src/download.ts`, `cli/src/sqlite.ts`, `cli/src/cache.test.ts`, `cli/src/catalog.test.ts` and the CLI build inputs for `dataset-lock.json`.

- [x] Replace the current success fixture containing only a `sample` table with a minimal searchable database and use the original fixture as a rejection case.
- [x] Test truncated streams, wrong digests, missing Parquet columns, invalid SQLite schemas, expansion over budget, interrupted refreshes and concurrent pulls.
- [x] Bundle the trusted manifest at build time and apply its expected sizes and SHA-256 values only to the matching repository and resolved commit.
- [x] Count and hash the catalog or compressed SQLite stream before decompression, then enforce a separate byte ceiling on expanded SQLite output.
- [x] For other revisions, distinguish publisher-supplied integrity information from locally trusted digests and show the source and verification level in status output.
- [x] Apply ceilings of 64 MiB for the catalog, 4 GiB for the compressed index and 8 GiB for expanded SQLite, including responses without content length.
- [x] Inject small limits for tests.
- [x] Confirm the final candidate fits the production limits before release.
- [x] Verify required Parquet fields and types, SQLite page length, required tables and columns, and a read-only FTS query before promotion.
- [x] Keep private temporary files, atomic promotion, the shard Range requirement and the existing per-subtitle SHA-256 verification.
- [x] Confirm that failed refreshes remove only their own partial files and leave the previous snapshot readable.

**Check** · Run `(cd cli && bun test src/cache.test.ts src/catalog.test.ts src/snapshot.test.ts)`.
Every malformed or oversized input must stop before cache activation.
The repository lock describes the compressed `.zst` bytes and the raw Parquet catalog.

## Task 10. Validate CLI commands early and package the tested executable

**Files** · Update `cli/src/index.ts`, `cli/src/cli.test.ts`, `cli/package.json`, `cli/README.md`, `cli/SKILL.md` and the root `README.md`.

- [x] Validate the query, numeric arguments, command combinations and source selectors before opening a cache or making any network calls.
- [x] Assert that an invalid limit or season triggers zero requests, including HEAD requests, even with download consent.
- [x] Emit one JSON value for combined `pull --status --catalog` and `pull --status --fts`, with final status and separate lists of downloaded and reused artifacts.
- [x] Keep prompts and diagnostics on stderr and document the resulting JSON contract.
- [x] Add a `prepack` build and ensure the package contains the current executable, necessary manifest data, README and skill.
- [x] Align the documented Node version with `cli/package.json`, explain the offline local source, and document download and cleanup consent separately.

**Check** · Run `(cd cli && bun test src/cli.test.ts && bun run typecheck && bun run build)`.
Pack into an ignored project-local directory with `bun pm pack --destination` from `cli/`.
Inspect the tarball, then run its installed executable against synthetic offline data under Bun and the supported Node versions.
Record any unavailable runtime explicitly and leave registry publication pending.

## Task 11. Correct search controls, navigation and gallery pagination

**Files** · Update `renren/src/components/SearchExperience.tsx`, `GlobalSearchModal.tsx`, `gallery/GalleryBrowser.tsx` and both `app/{,zh/}search/page.tsx` pages.
Create `renren/src/lib/search-params.ts`, `search-params.test.ts` and `gallery-pagination.test.ts` for shared parsing and request-state behavior.

- [x] Parse the framework's `string | string[] | undefined` query values once, consistently selecting the first value as the HTTP API does.
- [x] Validate mode, category and language using supported values and test repeated parameters in both locales.
- [x] Keep the existing metadata-only API contract and label filters as applying to titles and files in All mode.
- [x] Hide filters in Dialogue Quotes mode and omit them from quote-only requests and shareable URLs.
- [x] Replace the permanent `submitTick > 0` debounce bypass with an immediate action for one submission or sample selection.
- [x] Verify that the next ordinary input edit again waits 280 ms, including after submitting the same query twice.
- [x] Cancel requests for superseded query, category, sort or shuffle selections and guard every result, pagination and loading-state update by the current selection.
- [x] Disable Load More during page-one replacement and use a recoverable error state for failed page requests.
- [x] Exercise the race where page two of A returns after page one of B, followed by a successful page two of B.
- [x] Exercise the English and Chinese pages and modal in a browser with keyboard navigation, shared links, empty results and rate-limit responses.

**Check** · Run `(cd renren && bun test src/lib/search-params.test.ts src/lib/gallery-pagination.test.ts src/lib/search.test.ts)`.
Delayed or failed requests must leave the current items, total, page number and remaining count consistent.
Update `renren/README.md` and `docs/DESIGN.md` with the final filter behavior.

## Task 12. Remove search duplication and measure request blocking

**Files** · Review `cli/src/{fts,normalize}.ts`, `renren/src/lib/{search,normalize,sitemap}.ts`, the index builder and both test suites.
Create `scripts/benchmark_search.ts` for repeatable local measurements and `scripts/generate_search_assets.py` for shared generated inputs.

- [x] Add matching CLI and web fixtures for traditional Chinese, the archive's 著 mapping, phrases with quotes, a repeated series, remakes, specials and multiple track variants.
- [x] Generate the two TypeScript character maps from the builder's pinned OpenCC source and generate the shared ranking expression from `scripts/quote_ranking.sql`.
- [x] Keep generated runtime modules inside their package build contexts so the existing Docker context and standalone CLI bundle work independently.
- [x] Check generated files for drift and verify equivalent rankings at a common limit while preserving the CLI's short-phrase search and the web API's minimum length.
- [x] Benchmark warm and cold exact titles, partial titles, no matches and common quotations, including parallel metadata and quote requests.
- [x] Record median and p95 latency, event-loop delay, memory, query plans and returned IDs under identical conditions.
- [x] Compare the current wildcard fallback with indexed title and path candidates, preserving two-character searches, literal punctuation and existing result order.
- [x] If scans still delay unrelated requests, evaluate a bounded worker pool with read-only connections, bounded queueing and snapshot-aware cache invalidation.
- [x] Retain the four shared HTTP/MCP quote slots and confirm they are released on cancellation, exceptions and worker shutdown.
- [x] Reuse sitemap row counts for the active snapshot and check that replacing the database invalidates cached counts and query results.

**Check** · Run `uv run --no-project scripts/generate_search_assets.py --check` and the package tests in task 13.
Run `SUBTITLE_DB_PATH="$STAGE/dialogue_fts.sqlite" bun scripts/benchmark_search.ts` once the staged index exists.
The review measured individual metadata calls between 36 and 116 ms on one machine.
Use paired measurements on the same host to decide whether the extra index or workers justify their memory and build costs.
Keep the simpler implementation if the candidate fails to improve blocking or changes results.

## Task 13. Build one candidate, verify it and prepare rollback

**Files** · Use the builders, verifier and tests above.
Update the operational instructions in `README.md`, `renren/README.md` and `cli/README.md` during implementation.
Keep generated snapshots and local reports out of Git.

### 13.1. Run fixture checks first

- [x] Run the following commands from the repository root after implementing the preceding tasks.
- [x] Resolve failing checks before spending time on a full build.
- [x] Inspect the representative-change report and release collisions, including missing dates, alternate cuts and unresolved TMDB identities.
- [x] Confirm enough free space for the previous snapshot, staging copies, the expanded index and SQLite temporary files.

```bash
uv run --no-project scripts/test_release_identity.py
uv run --no-project scripts/test_build_dialogue_fts.py
uv run --no-project scripts/test_gallery_build.py
uv run --no-project scripts/generate_search_assets.py --check
(cd renren && bun run lint && bun test && bunx tsc --noEmit && bun --bun run build)
bun test --timeout 30000 scripts/search-parity.test.ts
(cd cli && bun run lint && bun run typecheck && bun test && bun run build)
docker compose config --quiet
uv run --no-project scripts/build_dialogue_fts.py data/catalog.parquet --report-only --root subtitle-backup-organized
```

### 13.2. Stage matching artifacts

The SQLite builder refuses to overwrite an existing output.
The verifier expects `catalog.parquet`, `data/*.parquet` and `dialogue_fts.sqlite` under one dataset directory.
The gallery builder and verifier share the snapshot ID and release membership defined in tasks 3, 6 and 7.

- [x] Record the source commit, catalog digest, input counts and existing deployment paths.
- [x] Confirm the input catalog and shard directory contain ordinary owned files and no links.
- [x] Create a fresh project-local staging directory and copy the unchanged catalog and shards without modifying the active dataset.
- [x] Build SQLite, generate gallery JSON against that exact database and run the full verifier.
- [x] Keep gallery metadata offline during this rehearsal and report artwork or quote coverage changes separately.

The example uses the existing local gallery JSON as an optional metadata source.
Omit the `--metadata-input` line for a fresh checkout without that file.

```bash
set -eu
mkdir -p .search-work
STAGE="$(mktemp -d "$PWD/.search-work/candidate.XXXXXXXX")"
export STAGE
cp --reflink=auto -P data/catalog.parquet "$STAGE/catalog.parquet"
cp --reflink=auto -RP data/data "$STAGE/data"
uv run --no-project scripts/build_dialogue_fts.py "$STAGE/catalog.parquet" \
  --root subtitle-backup-organized --output "$STAGE/dialogue_fts.sqlite"
uv run --no-project scripts/build_gallery_catalog.py --offline \
  --db "$STAGE/dialogue_fts.sqlite" --root subtitle-backup-organized \
  --metadata-input "$PWD/renren/data/gallery-catalog.json" \
  --cache-dir "$PWD/.search-work/tmdb-cache" --output "$STAGE/gallery-catalog.json"
uv run --no-project scripts/verify_search.py "$STAGE" \
  --root subtitle-backup-organized --gallery "$STAGE/gallery-catalog.json"
```

### 13.3. Check the entire candidate

- [x] For the reviewed snapshot, reconcile 317,940 distinct archive paths, 61 Parquet shards, 105 binary files and every SQLite file row.
- [x] Confirm whether the catalog changed before adopting revised baseline counts.
- [x] Require zero duplicate gallery routes, orphaned gallery members, mixed-release trees, stale dialogue rows or missing episode assignments for indexed episodes.
- [x] Compare release totals, representative changes, poster coverage and curated quote sources with the previous output.
- [x] Run the task 5 and task 7 cases through the staged website, HTTP API, MCP and offline CLI where applicable.
- [x] Check that title hits, quote variants, gallery pages and download links agree on file IDs and original bytes.
- [x] Validate both locales, the sitemap index, every generated file shard and the core sitemap against the staged route map.
- [x] Record the snapshot ID, artifact sizes and SHA-256 digests, test results, benchmark comparison and remaining exceptions in a local handoff report.

Use the same shell with `STAGE` set for these offline checks.

```bash
bun cli/dist/index.js --offline --cache-dir "$STAGE" --json pull --status
bun cli/dist/index.js --offline --cache-dir "$STAGE" --json search "The Vampire Diaries" --season 5 --episode 18 --limit 1
bun cli/dist/index.js --offline --cache-dir "$STAGE" --json quote "凜冬將至" --limit 5
SUBTITLE_DB_PATH="$STAGE/dialogue_fts.sqlite" bun scripts/benchmark_search.ts
```

Start an isolated local preview with `SUBTITLE_DB_PATH` and `GALLERY_DATA_PATH` pointing into `STAGE` and `SUBTITLE_DIR` pointing at the existing read-only organized archive.
Use a separate local port and leave the running service untouched.

### 13.4. Handoff and rollback

- [x] Hand back the local candidate, verification report, proposed configuration changes and any unresolved decisions.
- [x] Retain the previous SQLite file, gallery JSON and mount configuration.
- [ ] Record and retain the deployed image digest with its corresponding mounts before switching the live deployment.
- [x] Stop at local handoff until deployment or publication is explicitly requested.
- [ ] Confirm the actual tunnel topology and proxy header replacement before enabling forwarded client addresses.
- [ ] For an authorized deployment, switch the image and both data mounts together and recreate the container so its file bind mount sees the new database.
- [ ] Verify the live snapshot ID, release links, counts, search and downloads before retiring any previous artifacts.
- [ ] On a mismatch, elevated errors or missing data, restore the previous image and mount configuration together, recreate the container and repeat the same checks.
- [x] Verify the compressed artifact and remote digests, update `dataset-lock.json` using the published commit and package the CLI locally against the matching schema and lock.

## Local verification record

The application and builder revision is `19ba367`.
The reviewed source was `d325000`.
The final staging directory is `.search-work/final/`.
Its local `HANDOFF.md` records sizes, checksums, verification evidence and rollback instructions.
`SHA256SUMS` covers all 64 data artifacts.
The catalog and 61 Parquet shards have the same SHA-256 values as their original inputs.
The SQLite and gallery snapshot ID is `c7884f1112cf4455716af3aba6479978b165db5ac2f4dd460ad58abfdbdf895b`.

| Measurement | Previous snapshot | Local candidate |
|---|---:|---:|
| Archive files | 317,940 | 317,940 |
| Dialogue documents | 41,911 | 41,945 |
| Gallery cards | 5,749 | 5,861 |
| Distinct gallery folders | 5,446 | 5,861 |
| Posters | 5,234 | 5,250 |
| Backdrops | 5,129 | 5,143 |
| Featured quotes | 148 | 148 |

### Release and dialogue decisions

- The index separates 34 formerly merged movie folders and replaces 45 previous representatives.
- The duration rule considers usable cue counts and discounts multi-episode recordings when there is agreement on the ordinary episode length.
- The final ranking pass changed 11 selections from the first staging build with zero document reordering.
  The private staging copy received the revised work rows, FTS documents and snapshot ID.
- The gallery covers 317,902 files across six categories, including 105 binary tracks.
  The remaining 24 unidentified files and 14 other files are searchable and downloadable without a gallery route.
- The builder allocated 219 unique routes for 107 ambiguous title groups.
  Their old and new paths are in `.search-work/verification/release-routes.json`.
- 504 releases lack a TMDB ID.
  Offline enrichment skipped 15 conflicting artwork years and retained all curated quotes from verified source files.

### Local acceptance checks

The full verifier passed for all 317,940 source files, 61 shards, 41,945 cleaned dialogue documents and the complete gallery.
It independently derived the final representative order and snapshot ID from the verified archive.

- 48 web tests, 33 CLI tests, 21 Python tests and one cross-package parity test passed.
  Both packages passed lint, type checking and production builds.
  Python lint, formatting and generated asset checks passed.
- All 5,861 gallery trees matched their indexed membership.
  The TV checks covered 249,695 numbered tracks, including 5,065 formerly missing and 27 conflicting episode assignments.
- All 16 late-dialogue probes from the archive matched their intended indexed documents.
  The website and CLI agree on the four audited quote rankings.
  They can select different complete variants when the website breaks title ties by line count and the CLI keeps catalog order.
- The installed CLI completed 51 offline invocations across Bun 1.4.4 and Node.js 22.16.0, 24.0.0 and 26.15.0.
  A measured 3,698,360,974-byte Zstandard stream and the 5,804,617,728-byte expanded database fit the CLI limits.
  The separately compressed release artifact matched the measured size and SHA-256.
- Both languages and both themes passed desktop and mobile browser checks against the isolated production preview.
  External images, analytics, controlled empty results and rate-limit responses were simulated.
  The desktop category row fits at 1280, 1440, 1536 and 1920 pixels with the full catalog.
- The HTTP checks covered 11,744 core sitemap URLs, 317,835 text URLs in eight shards, 11 paired HTTP and MCP searches and 19 MCP calls overall.
  All 105 binary downloads and 10 text downloads matched their original files and catalog hashes.

### Search responsiveness

A trial trigram metadata index added 159,481,856 bytes and improved matching for longer words.
It still required scans for common two-character terms.
The server keeps the existing title indexes and uses two workers for uncached SQLite searches, with a bounded queue and a shared four-slot quote limit.
On the isolated server, 14 simultaneous metadata requests ran or queued and the four over capacity received a retry response.
The server recovered after cancellation, and the pool tests covered worker failure and shutdown.

A paired run on the full staged index compared direct queries with the pool.
All 33 comparisons returned identical results.
With the result cache bypassed, repeated query latency had a median of 125.0 ms inline and 128.1 ms with workers.
The p95 query latency was 476.4 ms inline and 391.4 ms with workers.
The p95 delay of an unrelated timer fell from 476.4 ms to 1.6 ms.
These are local measurements using the same query sequence.
The benchmark did not clear the operating system's file cache.

### Rollout boundary

Compose rendered the three read-only mounts and loopback port for both default and staged paths.
The isolated Docker Compose preview at `448b53f` passed browser, HTTP, MCP, sitemap, download and restart checks with the three read-only mounts.
The preview container and network were removed after verification.
The running website was unchanged.

The Hugging Face release [v1.1.0](https://huggingface.co/datasets/renren-archive/renren-subtitles/commit/da1720fd3ab5b4a5a4f80f4417e86518a18a6947) changed only `dialogue_fts.sqlite.zst` and the dataset card.
The remote catalog and every shard matched the verified inputs.
The local CLI package embeds the release lock.
No npm package was published.
The previous data checksums and mount configuration are in `.search-work/rollback/`.
Before any rollout, verify the ingress, retain the existing image, switch both mounted files with the application and refresh shared caches.

## Decisions to revisit before rollout

| Decision | Proposed default | Evidence needed to change it |
|---|---|---|
| Proxy topology | Loopback for a host tunnel | Use an internal network when the trusted ingress is another container |
| Colliding gallery URLs | Unique release routes and no arbitrary selection for ambiguous links | Review the generated old-to-new route list before deployment |
| Quote filters | Explicitly label metadata-only filters | Extend the API only after defining whether language applies to the indexed track or any variant |
| Incomplete subtitles | Review candidates below half the longest credible span | Tune against audited examples of cuts, clips, specials and split releases |
| Extra search infrastructure | Two workers and twelve queued searches | Compare another index only if real traffic warrants its storage and maintenance cost |
