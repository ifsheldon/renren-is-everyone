import { NextResponse } from "next/server";
import { SearchIndexUnavailableError } from "@/lib/search";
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

  if (target.kind === "core") {
    const xml = await getCoreSitemapXml();
    return new NextResponse(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": SITEMAP_CACHE_CONTROL,
      },
    });
  }

  try {
    const xml = await getFilesSitemapXml(target.index);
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
    if (err instanceof SearchIndexUnavailableError) {
      return new NextResponse("Search index unavailable", {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    }
    throw err;
  }
}
