import type { Database } from "bun:sqlite";
import { pageUrl, SITE_ORIGIN } from "@/lib/site";
import { CATEGORY_PAGE_SIZE, categoryPath } from "./category-pages";
import { getReadOnlyDbWithMeta, SearchIndexUnavailableError } from "./database";
import { getGalleryDataset } from "./gallery";
import { WORK_CATEGORIES } from "./gallery-types";
import { encodePathSegments } from "./subtitle-meta";

export const SITEMAP_CHUNK_SIZE = 40_000;
export const SITEMAP_CACHE_CONTROL =
  "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800";

const ARCHIVE_ROOT_CATEGORIES = [
  "tv",
  "movies",
  "animation",
  "documentaries",
  "variety",
  "courses",
  "other",
  "_unidentified_md5",
] as const;

export type SitemapChunkTarget =
  { kind: "core" } | { kind: "files"; index: number };

interface FileSitemapRow extends Record<string, unknown> {
  path: string;
  ext: string;
}

interface CountRow extends Record<string, unknown> {
  total: number;
  max_rowid: number | null;
}

const countsByIndex = new WeakMap<Database, CountRow>();

function fileCounts(db: Database): CountRow {
  const known = countsByIndex.get(db);
  if (known) return known;
  const counts = db
    .query<CountRow>(
      "SELECT (SELECT count(*) FROM files) AS total, (SELECT max(rowid) FROM files) AS max_rowid",
    )
    .get();
  if (!counts) throw new SearchIndexUnavailableError("Missing file counts.");
  countsByIndex.set(db, counts);
  return counts;
}

interface UrlEntry {
  loc: string;
  changefreq: "weekly" | "monthly" | "yearly";
  priority?: string;
}

/** Escape XML reserved characters inside `<loc>` and text nodes. */
export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Parse dynamic chunk filenames under `/sitemaps/[name]`. */
export function parseSitemapChunkName(name: string): SitemapChunkTarget | null {
  if (name === "sitemap-core.xml") {
    return { kind: "core" };
  }
  const match = /^sitemap-files-([1-9]\d*)\.xml$/.exec(name);
  if (!match) {
    return null;
  }
  const index = Number(match[1]);
  if (!Number.isSafeInteger(index)) {
    return null;
  }
  return { kind: "files", index };
}

function formatUtcDate(mtimeMs: number): string {
  return new Date(mtimeMs).toISOString().slice(0, 10);
}

function renderUrlset(entries: UrlEntry[]): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const entry of entries) {
    lines.push("  <url>");
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    lines.push(`    <changefreq>${entry.changefreq}</changefreq>`);
    if (entry.priority) {
      lines.push(`    <priority>${entry.priority}</priority>`);
    }
    lines.push("  </url>");
  }
  lines.push("</urlset>");
  return `${lines.join("\n")}\n`;
}

/** Generate `/sitemap.xml` index pointing to `sitemap-core.xml` and SQLite file shards. */
export async function getSitemapIndex(pageSize = SITEMAP_CHUNK_SIZE): Promise<{
  xml: string;
  dbAvailable: boolean;
  fileShardCount: number;
}> {
  let dbAvailable = false;
  let fileShardCount = 0;
  let dbLastmod: string | null = null;

  try {
    const { db, mtimeMs } = await getReadOnlyDbWithMeta();
    const { total } = fileCounts(db);
    fileShardCount = total > 0 ? Math.ceil(total / pageSize) : 0;
    dbLastmod = formatUtcDate(mtimeMs);
    dbAvailable = true;
  } catch (err) {
    if (!(err instanceof SearchIndexUnavailableError)) {
      throw err;
    }
  }

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    "  <sitemap>",
    `    <loc>${escapeXml(`${SITE_ORIGIN}/sitemap-core.xml`)}</loc>`,
    "  </sitemap>",
  ];

  for (let i = 1; i <= fileShardCount; i++) {
    lines.push("  <sitemap>");
    lines.push(
      `    <loc>${escapeXml(`${SITE_ORIGIN}/sitemap-files-${i}.xml`)}</loc>`,
    );
    if (dbLastmod) {
      lines.push(`    <lastmod>${dbLastmod}</lastmod>`);
    }
    lines.push("  </sitemap>");
  }

  lines.push("</sitemapindex>");
  return {
    xml: `${lines.join("\n")}\n`,
    dbAvailable,
    fileShardCount,
  };
}

/** Generate core pages sitemap: gallery roots, archive categories, and gallery work pages. */
export async function getCoreSitemapXml(): Promise<string> {
  const entries: UrlEntry[] = [
    { loc: `${SITE_ORIGIN}/`, changefreq: "weekly", priority: "1.0" },
    { loc: `${SITE_ORIGIN}/zh`, changefreq: "weekly", priority: "1.0" },
    {
      loc: `${SITE_ORIGIN}/directory`,
      changefreq: "monthly",
      priority: "0.8",
    },
    {
      loc: `${SITE_ORIGIN}/zh/directory`,
      changefreq: "monthly",
      priority: "0.8",
    },
    {
      loc: `${SITE_ORIGIN}/search`,
      changefreq: "monthly",
      priority: "0.8",
    },
    {
      loc: `${SITE_ORIGIN}/zh/search`,
      changefreq: "monthly",
      priority: "0.8",
    },
  ];

  for (const cat of ARCHIVE_ROOT_CATEGORIES) {
    entries.push(
      {
        loc: `${SITE_ORIGIN}/file/${cat}`,
        changefreq: "monthly",
        priority: "0.7",
      },
      {
        loc: `${SITE_ORIGIN}/zh/file/${cat}`,
        changefreq: "monthly",
        priority: "0.7",
      },
    );
  }

  const dataset = await getGalleryDataset();
  const counts = new Map<string, number>();
  for (const work of dataset.works) {
    counts.set(work.category, (counts.get(work.category) ?? 0) + 1);
    const workPath = `/gallery/${encodeURIComponent(work.category)}/${encodeURIComponent(work.slug)}`;
    entries.push(
      {
        loc: `${SITE_ORIGIN}${workPath}`,
        changefreq: "monthly",
        priority: "0.8",
      },
      {
        loc: `${SITE_ORIGIN}/zh${workPath}`,
        changefreq: "monthly",
        priority: "0.8",
      },
    );
  }

  for (const category of WORK_CATEGORIES) {
    const pages = Math.ceil((counts.get(category) ?? 0) / CATEGORY_PAGE_SIZE);
    for (let page = 1; page <= pages; page++) {
      for (const lang of ["en", "zh"] as const) {
        entries.push({
          loc: pageUrl(lang, categoryPath(category, page)).href,
          changefreq: "monthly",
        });
      }
    }
  }
  return renderUrlset(entries);
}

/** Generate a single 40k-row SQLite-backed subtitle file sitemap shard. */
export async function getFilesSitemapXml(
  shardIndex: number,
  pageSize = SITEMAP_CHUNK_SIZE,
): Promise<string | null> {
  if (!Number.isSafeInteger(shardIndex) || shardIndex < 1) {
    return null;
  }

  const { db } = await getReadOnlyDbWithMeta();
  const { total, max_rowid: maxRowid } = fileCounts(db);
  const numShards = total > 0 ? Math.ceil(total / pageSize) : 0;

  if (shardIndex > numShards) {
    return null;
  }

  const startOffset = (shardIndex - 1) * pageSize;
  const rows: FileSitemapRow[] =
    total === maxRowid
      ? db
          .query<FileSitemapRow>(
            "SELECT path, ext FROM files WHERE rowid > ? AND rowid <= ? ORDER BY rowid ASC",
          )
          .all(startOffset, shardIndex * pageSize)
      : db
          .query<FileSitemapRow>(
            "SELECT path, ext FROM files ORDER BY rowid ASC LIMIT ? OFFSET ?",
          )
          .all(pageSize, startOffset);

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];

  for (const row of rows) {
    if (row.ext.toLowerCase() === ".sup") {
      continue;
    }
    const encoded = encodePathSegments(row.path);
    lines.push("  <url>");
    lines.push(`    <loc>${escapeXml(`${SITE_ORIGIN}/file/${encoded}`)}</loc>`);
    lines.push("    <changefreq>yearly</changefreq>");
    lines.push("  </url>");
  }

  lines.push("</urlset>");
  return `${lines.join("\n")}\n`;
}
