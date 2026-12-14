import { NextResponse } from "next/server";
import { SearchIndexUnavailableError } from "@/lib/database";
import { GalleryUnavailableError } from "@/lib/gallery";
import {
  getCoreSitemapXml,
  getFilesSitemapXml,
  parseSitemapChunkName,
  SITEMAP_CACHE_CONTROL,
} from "@/lib/sitemap";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ name: string }>;
};

/** Serve either the core pages sitemap or a 40k-entry SQLite subtitle file shard. */
export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const { name } = await context.params;
  const target = parseSitemapChunkName(name);
  if (!target) {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const xml =
      target.kind === "core"
        ? await getCoreSitemapXml()
        : await getFilesSitemapXml(target.index);
    if (xml === null) {
      return new NextResponse("Not Found", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
    }
    return new NextResponse(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": SITEMAP_CACHE_CONTROL,
      },
    });
  } catch (err) {
    if (
      err instanceof SearchIndexUnavailableError ||
      err instanceof GalleryUnavailableError
    ) {
      return new NextResponse("Sitemap data unavailable", {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw err;
  }
}
