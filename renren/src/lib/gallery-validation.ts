import type { Database } from "bun:sqlite";
import {
  type GalleryDataset,
  type GalleryWork,
  isValidCategory,
} from "./gallery-types";
import { parseArchivePath } from "./subtitle-path";

export class GalleryUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "GalleryUnavailableError";
  }
}

function check(valid: unknown, reason: string): asserts valid {
  if (!valid) throw new GalleryUnavailableError(reason);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function optionalText(value: unknown) {
  return value == null || typeof value === "string";
}

function artwork(value: unknown) {
  return (
    value === null ||
    (typeof value === "string" &&
      /^\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(value))
  );
}

function validateWork(work: unknown): asserts work is GalleryWork {
  check(
    record(work) &&
      typeof work.category === "string" &&
      isValidCategory(work.category) &&
      typeof work.slug === "string" &&
      /^[a-z0-9-]+$/.test(work.slug) &&
      typeof work.relPath === "string" &&
      work.id === work.relPath &&
      work.id.startsWith(`${work.category}/`) &&
      parseArchivePath(work.id.split("/")),
    "Invalid gallery release identity",
  );
  check(
    typeof work.titleEn === "string" &&
      typeof work.titleZh === "string" &&
      typeof work.fetchedAt === "string" &&
      (work.year === null || Number.isSafeInteger(work.year)) &&
      (work.endYear == null || Number.isSafeInteger(work.endYear)) &&
      (work.voteAverage === null || Number.isFinite(work.voteAverage)) &&
      (work.isHeroFeatured === undefined ||
        typeof work.isHeroFeatured === "boolean") &&
      (work.tmdbType == null ||
        work.tmdbType === "movie" ||
        work.tmdbType === "tv") &&
      (work.tmdbId == null || Number.isSafeInteger(work.tmdbId)) &&
      (work.aliases === undefined || strings(work.aliases)) &&
      strings(work.genresZh) &&
      strings(work.genresEn) &&
      strings(work.originCountries) &&
      optionalText(work.tagline) &&
      optionalText(work.originalTitle) &&
      optionalText(work.imdbId) &&
      (typeof work.overviewZh === "string" || work.overviewZh === null) &&
      (typeof work.overviewEn === "string" || work.overviewEn === null) &&
      artwork(work.posterPath) &&
      artwork(work.backdropPath),
    "Invalid gallery metadata",
  );
  const quote = work.featuredQuote;
  if (quote != null)
    check(
      record(quote) &&
        typeof quote.sourceFile === "string" &&
        typeof quote.zh === "string" &&
        typeof quote.en === "string" &&
        (quote.locator === undefined || typeof quote.locator === "string") &&
        parseArchivePath(quote.sourceFile.split("/")),
      "Invalid gallery quote",
    );
}

type Release = {
  release_id: string;
  category: string;
  route_slug: string;
  seasons: number;
  files: number;
};

/** Cross-check the JSON against the mounted index once, before exposing any pages. */
export function validateGallery(
  data: unknown,
  db: Database,
  pilot: boolean,
): asserts data is GalleryDataset {
  check(
    record(data) &&
      typeof data.snapshotId === "string" &&
      data.snapshotId.length > 0 &&
      typeof data.generatedAt === "string" &&
      Array.isArray(data.works) &&
      data.works.length > 0,
    "Invalid or empty gallery",
  );
  const snapshot = db
    .query<{ value: string }>(
      "SELECT value FROM metadata WHERE key='snapshot_id'",
    )
    .get();
  check(
    snapshot?.value === data.snapshotId,
    "Gallery and search snapshots differ",
  );
  const total = db
    .query<{ total: number }>("SELECT count(*) AS total FROM files")
    .get();
  check(
    total?.total === data.totalArchiveSubtitles,
    "Archive file counts differ",
  );
  const rows = db
    .query<Release>(`
    SELECT r.release_id, r.category, r.route_slug,
           count(f.id) AS files, count(DISTINCT CASE WHEN f.season>0 THEN f.season END) AS seasons
    FROM releases r LEFT JOIN files f ON f.release_id=r.release_id
    GROUP BY r.release_id
  `)
    .all();
  check(
    data.totalArchiveWorks === rows.length &&
      (pilot || data.works.length === rows.length),
    "Incomplete gallery release set",
  );
  const releases = new Map(rows.map((row) => [row.release_id, row]));
  const routes = new Set<string>();
  const hasSource = db.query(
    "SELECT 1 FROM files WHERE release_id=? AND path=?",
  );
  for (const work of data.works) {
    validateWork(work);
    const release = releases.get(work.id);
    const route = `${work.category}/${work.slug}`;
    check(
      release &&
        release.category === work.category &&
        release.route_slug === work.slug &&
        !routes.has(route),
      "Duplicate or mismatched gallery release",
    );
    check(
      release.files > 0 &&
        release.files === work.subtitleCount &&
        release.seasons === work.seasonCount,
      "Gallery release counts differ",
    );
    if (work.featuredQuote)
      check(
        hasSource.get(work.id, work.featuredQuote.sourceFile),
        "Gallery quote does not belong to its release",
      );
    routes.add(route);
    releases.delete(work.id);
  }
}
