import { createHash } from "node:crypto";
import path from "node:path";
import {
  asyncBufferFromFile,
  asyncBufferFromUrl,
  type ParquetRowRange,
  parquetReadObjects,
  parquetScan,
} from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { cachedFileStat, checkCacheDirectory, confirmAction } from "./cache.js";
import { headContentLength } from "./download.js";
import { normalizeForSearch } from "./normalize.js";
import type { DownloadContext } from "./snapshot.js";

export interface CatalogEntry {
  id: string;
  sha256: string;
  path: string;
  category: string;
  collection: string | null;
  slug: string;
  title_en: string;
  title_zh: string;
  aliases: string[];
  tmdb_id: number | null;
  year: number | null;
  season: number | null;
  episode: number | null;
  lang: string;
  zh_script: string;
  ext: string;
  size_bytes: number;
  line_count: number;
  shard: string;
  row_group: number;
  row_in_shard: number;
}

export interface SearchCatalogOptions {
  query?: string;
  category?: string;
  year?: number;
  season?: number;
  episode?: number;
  lang?: string;
  script?: string;
  tmdbId?: number;
  limit: number;
}

function asString(val: unknown): string {
  return typeof val === "string" ? val : "";
}

function asNullableString(val: unknown): string | null {
  return typeof val === "string" && val.length > 0 ? val : null;
}

function asNullableNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === "bigint") {
    return Number(val);
  }
  return null;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) {
    return [];
  }
  return val.filter((item): item is string => typeof item === "string");
}

function rowToCatalogEntry(row: Record<string, unknown>): CatalogEntry {
  const rowGroup = asNullableNumber(row.row_group);
  const rowInShard = asNullableNumber(row.row_in_shard);
  if (
    rowGroup === null ||
    !Number.isSafeInteger(rowGroup) ||
    rowGroup < 0 ||
    rowInShard === null ||
    !Number.isSafeInteger(rowInShard) ||
    rowInShard < 0
  ) {
    throw new Error("Invalid subtitle coordinates in catalog");
  }
  return {
    id: asString(row.id),
    sha256: asString(row.sha256),
    path: asString(row.path),
    category: asString(row.category),
    collection: asNullableString(row.collection),
    slug: asString(row.slug),
    title_en: asString(row.title_en),
    title_zh: asString(row.title_zh),
    aliases: asStringArray(row.aliases),
    tmdb_id: asNullableNumber(row.tmdb_id),
    year: asNullableNumber(row.year),
    season: asNullableNumber(row.season),
    episode: asNullableNumber(row.episode),
    lang: asString(row.lang),
    zh_script: asString(row.zh_script) || "none",
    ext: asString(row.ext),
    size_bytes: asNullableNumber(row.size_bytes) ?? 0,
    line_count: asNullableNumber(row.line_count) ?? 0,
    shard: asString(row.shard),
    row_group: rowGroup,
    row_in_shard: rowInShard,
  };
}

/** Search local `catalog.parquet` by normalized Chinese/English titles, aliases, and metadata filters. */
export async function searchCatalogParquet(
  catalogPath: string,
  options: SearchCatalogOptions,
): Promise<CatalogEntry[]> {
  const normQuery = options.query ? normalizeForSearch(options.query) : "";
  const queryTokens = normQuery ? normQuery.split(" ") : [];
  const asciiTokens = /^[a-z0-9 ]+$/.test(normQuery);
  const normLang = options.lang?.trim().toLowerCase();
  const normScript = options.script?.trim().toLowerCase();
  const normCategory = options.category?.trim().toLowerCase();

  // Every release of a work repeats the same titles in the catalog.
  const titles = new Map<string, string>();
  function normalizeTitle(title: string) {
    let normalized = titles.get(title);
    if (normalized === undefined) {
      normalized = normalizeForSearch(title);
      titles.set(title, normalized);
    }
    return normalized;
  }
  const newTier = () => ({
    regular: [] as CatalogEntry[],
    marked: [] as CatalogEntry[],
  });
  const exact = newTier();
  const unnumbered = newTier();
  const prefixes = newTier();
  const partial = newTier();
  const other = newTier();

  // Bound each tier by the requested limit. A later canonical match can displace
  // an earlier alias, filename or prefix hit without sorting the entire catalog.
  function matchTier(
    entry: CatalogEntry,
    exactOnly: boolean,
  ): typeof exact | undefined {
    const unclassified =
      entry.category === "other" || entry.category === "_unidentified_md5";
    const canonical = [
      entry.title_zh,
      entry.title_en,
      entry.slug.replaceAll("-", " "),
    ].map(normalizeTitle);
    if (!unclassified && (!normQuery || canonical.includes(normQuery))) {
      const unknownEpisode =
        entry.category === "tv" &&
        (entry.season === null || entry.episode === null);
      if (!unknownEpisode) return exact;
      return exactOnly ? undefined : unnumbered;
    }
    if (exactOnly) return;
    if (
      !unclassified &&
      canonical.some((title) => title.startsWith(normQuery))
    ) {
      return prefixes;
    }
    const tier = unclassified ? other : partial;
    if (
      tier.regular.length >= options.limit ||
      exact.regular.length +
        unnumbered.regular.length +
        prefixes.regular.length >=
        options.limit
    ) {
      return;
    }
    const haystack = [
      ...canonical,
      normalizeTitle(entry.collection?.replaceAll("-", " ") ?? ""),
      ...entry.aliases.map(normalizeTitle),
      // Folding Han characters cannot change an ASCII word match. Preserve the
      // general normalizer for accented Latin letters, CJK queries and other scripts.
      asciiTokens && /^[ -~\u4e00-\u9fff]+$/.test(entry.path)
        ? entry.path.toLowerCase()
        : normalizeForSearch(entry.path),
    ].join(" ");
    if (queryTokens.every((tok) => haystack.includes(tok))) return tier;
  }

  const file = await asyncBufferFromFile(catalogPath);
  const scan = await parquetScan({ file, compressors });

  // Probe only three columns per group. Repeated title values are adjacent
  // because the catalog groups releases of each work together.
  async function hasExactTitle(range: ParquetRowRange): Promise<boolean> {
    const columns = ["title_en", "title_zh", "slug"];
    const matches = await Promise.all(
      columns.map(async (column) => {
        const values = await scan.readColumn({ column, ...range });
        for (let i = 0; i < values.length; i++) {
          if (i > 0 && values[i] === values[i - 1]) continue;
          const value = asString(values[i]);
          const title = column === "slug" ? value.replaceAll("-", " ") : value;
          if (normalizeTitle(title) === normQuery) return true;
        }
        return false;
      }),
    );
    return matches.includes(true);
  }

  async function scanMatches(exactOnly: boolean) {
    for (const range of scan.ranges) {
      if (exactOnly && !(await hasExactTitle(range))) continue;
      const rows = await parquetReadObjects({
        file,
        metadata: scan.metadata,
        ...range,
        compressors,
      });
      for (const rawRow of rows) {
        const entry = rowToCatalogEntry(rawRow);
        if (normCategory && entry.category.toLowerCase() !== normCategory) {
          continue;
        }
        if (options.year !== undefined && entry.year !== options.year) {
          continue;
        }
        if (options.season !== undefined && entry.season !== options.season) {
          continue;
        }
        if (
          options.episode !== undefined &&
          entry.episode !== options.episode
        ) {
          continue;
        }
        if (options.tmdbId !== undefined && entry.tmdb_id !== options.tmdbId) {
          continue;
        }
        if (
          normLang &&
          !entry.lang.toLowerCase().split("-").includes(normLang) &&
          entry.lang.toLowerCase() !== normLang
        ) {
          continue;
        }
        if (normScript && entry.zh_script.toLowerCase() !== normScript) {
          continue;
        }

        const tier = matchTier(entry, exactOnly);
        if (!tier) continue;
        // The catalog contains paths but no dialogue coverage. Keep explicitly
        // marked variants available without letting them end the probe early.
        const marked =
          /\.(?:blank-timeline|broadcast-fragment|fragment)\./i.test(
            entry.path,
          );
        const hits = marked ? tier.marked : tier.regular;
        if (hits.length < options.limit) hits.push(entry);
        if (exact.regular.length >= options.limit) return;
      }
    }
  }
  if (normQuery) {
    await scanMatches(true);
    if (exact.regular.length >= options.limit) return exact.regular;
    // Fewer exact results than requested. Rank all tiers in catalog order,
    // including aliases and filenames from groups the probe skipped.
    exact.regular.length = 0;
    exact.marked.length = 0;
  }
  await scanMatches(false);
  return [exact, unnumbered, prefixes, partial, other]
    .flatMap((tier) => [...tier.regular, ...tier.marked])
    .slice(0, options.limit);
}

/** Look up one catalog entry by exact `id`, exact `path`, or `sha256` prefix. */
export async function findCatalogEntry(
  catalogPath: string,
  idOrPath: string,
): Promise<CatalogEntry | null> {
  const needle = idOrPath.trim();
  const file = await asyncBufferFromFile(catalogPath);
  const scan = await parquetScan({ file, compressors });
  // Project just the lookup key until a match is found. An exact ID always
  // takes priority over a SHA-256 prefix of the same length.
  const columns = /^[0-9a-f]{8,64}$/.test(needle)
    ? needle.length === 16
      ? ["id", "sha256"]
      : ["sha256"]
    : ["path"];
  for (const column of columns) {
    let match: { index: number; value: string } | undefined;
    for (const range of scan.ranges) {
      const keys = await scan.readColumn({ column, ...range });
      for (let i = 0; i < keys.length; i++) {
        const key: unknown = keys[i];
        if (typeof key !== "string") continue;
        if (
          key !== needle &&
          !(column === "sha256" && key.startsWith(needle))
        ) {
          continue;
        }
        if (match && match.value !== key) {
          throw new Error(
            "Ambiguous SHA-256 prefix. Use a longer prefix or a subtitle ID.",
          );
        }
        match ??= { index: range.rowStart + i, value: key };
        if (key === needle) break;
      }
      if (match?.value === needle) break;
    }
    if (match) {
      const [row] = await parquetReadObjects({
        file,
        metadata: scan.metadata,
        rowStart: match.index,
        rowEnd: match.index + 1,
        compressors,
      });
      if (row?.[column] !== match.value) {
        throw new Error("Subtitle catalog changed during lookup");
      }
      return rowToCatalogEntry(row);
    }
  }
  return null;
}

export type FetchedSubtitle = { entry: CatalogEntry } & (
  | { isBinary: true; textContent: null; binaryBytes: Uint8Array }
  | { isBinary: false; textContent: string; binaryBytes: null }
);

function isShardPath(value: string): value is `data/${string}.parquet` {
  return /^data\/[A-Za-z0-9-]+\.parquet$/.test(value);
}

/**
 * Extract a single subtitle row from either a cached local Parquet shard or a remote
 * Hugging Face shard via HTTP Range requests (fetching only Parquet footer + target Row Group).
 */
export async function fetchSubtitleByEntry(
  entry: CatalogEntry,
  ctx: DownloadContext,
): Promise<FetchedSubtitle> {
  if (!isShardPath(entry.shard)) {
    throw new Error("Invalid shard path in subtitle catalog");
  }
  const isBinaryShard = entry.shard === "data/binary-sup.parquet";
  const localShardPath = path.join(ctx.cacheDir, entry.shard);
  let useLocal = false;
  try {
    await checkCacheDirectory(ctx.cacheDir);
    await checkCacheDirectory(path.dirname(localShardPath));
    const stat = await cachedFileStat(localShardPath);
    if (stat?.size === 0) throw new Error("Empty cached subtitle shard");
    useLocal = stat !== null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  let fileBuffer: Awaited<ReturnType<typeof asyncBufferFromFile>>;
  if (useLocal) {
    fileBuffer = await asyncBufferFromFile(localShardPath);
  } else {
    if (ctx.offline || ctx.source.kind !== "managed") {
      throw new Error(
        `Offline mode enabled and shard ${entry.shard} is not cached locally.`,
      );
    }
    const url = ctx.source.url(entry.shard);
    const totalShardBytes = await headContentLength(url);
    const estRangeBytes = Math.min(
      2 * 1024 * 1024,
      totalShardBytes ?? 2 * 1024 * 1024,
    );
    const ok = await confirmAction({
      actionLabel: `fetch row group ${entry.row_group} from ${entry.shard} via HTTP Range`,
      target: url.href,
      sizeBytes: isBinaryShard ? null : estRangeBytes,
      yes: ctx.yes,
    });
    if (!ok) {
      throw new Error(`Remote fetch cancelled for ${entry.path}.`);
    }
    fileBuffer = await asyncBufferFromUrl({
      url: url.href,
      byteLength: totalShardBytes ?? undefined,
      // Hyparquet otherwise silently downloads an entire shard when Range is ignored.
      async fetch(input, init) {
        const response = await fetch(input, init);
        if (init?.method !== "HEAD" && response.status === 200) {
          await response.body?.cancel();
          throw new Error(
            "The shard server did not honor the HTTP Range request",
          );
        }
        return response;
      },
    });
  }

  const targetCol = isBinaryShard ? "content_bytes" : "content";
  const rows = await parquetReadObjects({
    file: fileBuffer,
    columns: ["id", targetCol],
    rowStart: entry.row_in_shard,
    rowEnd: entry.row_in_shard + 1,
    // Leave unannotated BYTE_ARRAY columns as bytes. STRING columns remain UTF-8.
    utf8: false,
    compressors,
  });

  if (rows.length === 0) {
    throw new Error(
      `Subtitle row ${entry.row_in_shard} not found in shard ${entry.shard}.`,
    );
  }

  if (rows[0].id !== entry.id) {
    throw new Error(
      `Subtitle ID mismatch in ${entry.shard}. Refresh the catalog and shard together.`,
    );
  }

  const payload: unknown = rows[0][targetCol];
  if (typeof payload !== "string" && !(payload instanceof Uint8Array)) {
    throw new Error(`Unexpected subtitle payload in ${entry.shard}`);
  }
  if (createHash("sha256").update(payload).digest("hex") !== entry.sha256) {
    throw new Error(
      `Subtitle SHA-256 mismatch in ${entry.shard}. Refresh the catalog and shard together.`,
    );
  }
  if (isBinaryShard && payload instanceof Uint8Array) {
    return { entry, isBinary: true, textContent: null, binaryBytes: payload };
  }
  if (!isBinaryShard && typeof payload === "string") {
    return { entry, isBinary: false, textContent: payload, binaryBytes: null };
  }
  throw new Error(`Unexpected ${targetCol} type in ${entry.shard}`);
}
