import { NextResponse } from "next/server";
import {
  GALLERY_SORT_KEYS,
  type GallerySortKey,
  isValidCategory,
  queryGalleryWorks,
} from "@/lib/gallery";
import type { WorkCategory } from "@/lib/gallery-types";

export const dynamic = "force-dynamic";

const CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

function parsePositiveInt(
  raw: string | null,
  name: string,
): number | undefined {
  if (!raw || raw.trim() === "") {
    return undefined;
  }
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(`Invalid positive integer for ${name}`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`Integer out of range for ${name}`);
  }
  return parsed;
}

/**
 * GET /api/gallery
 * Server-side filtering, sorting, and pagination across all indexed gallery works.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const categoryRaw = (url.searchParams.get("category") ?? "all").toLowerCase();
  let category: "all" | WorkCategory = "all";
  if (categoryRaw !== "all") {
    if (!isValidCategory(categoryRaw)) {
      return NextResponse.json(
        { error: `Invalid category: ${categoryRaw}` },
        { status: 400 },
      );
    }
    category = categoryRaw;
  }

  const sortRaw = (url.searchParams.get("sort") ?? "curated").toLowerCase();
  if (!(GALLERY_SORT_KEYS as readonly string[]).includes(sortRaw)) {
    return NextResponse.json(
      { error: `Invalid sort order: ${sortRaw}` },
      { status: 400 },
    );
  }
  const sort = sortRaw as GallerySortKey;

  const q = (url.searchParams.get("q") ?? "").slice(0, 120);

  let page: number | undefined;
  let pageSize: number | undefined;
  let seed: number | undefined;
  try {
    page = parsePositiveInt(url.searchParams.get("page"), "page");
    pageSize = parsePositiveInt(url.searchParams.get("pageSize"), "pageSize");
    seed = parsePositiveInt(url.searchParams.get("seed"), "seed");
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 400 },
    );
  }

  const result = await queryGalleryWorks({
    category,
    q,
    sort,
    seed,
    page,
    pageSize,
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": CACHE_CONTROL },
  });
}
