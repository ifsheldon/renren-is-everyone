import { NextResponse } from "next/server";
import { getSitemapIndex, SITEMAP_CACHE_CONTROL } from "@/lib/sitemap";

export const dynamic = "force-dynamic";

/** Serve the dynamic sitemap index referencing core routes and SQLite file shards. */
export async function GET(): Promise<NextResponse> {
  const { xml, dbAvailable } = await getSitemapIndex();
  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": dbAvailable ? SITEMAP_CACHE_CONTROL : "no-store",
    },
  });
}
