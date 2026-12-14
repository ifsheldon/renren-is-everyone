import { NextResponse } from "next/server";
import {
  checkRateLimit,
  getClientIp,
  tryAcquireFtsSlot,
} from "@/lib/rate-limit";
import {
  SearchIndexUnavailableError,
  SearchValidationError,
  searchMetadata,
  searchQuotes,
} from "@/lib/search";

const CDN_CACHE_HEADER =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

function parseOptionalInt(
  raw: string | null,
  name: string,
): number | undefined {
  if (!raw || raw.trim() === "") {
    return undefined;
  }
  const parsed = Number(raw);
  if (
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(parsed) ||
    (name === "limit" && parsed === 0)
  ) {
    throw new SearchValidationError(`Invalid integer parameter: ${name}`);
  }
  return parsed;
}

/**
 * GET /api/search
 * Supports `mode=meta|quote|all` with Cloudflare CDN L1 cache headers,
 * per-client tiered rate limiting, and FTS5 concurrency gating.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const modeParam = (url.searchParams.get("mode") ?? "all").toLowerCase();
  if (modeParam !== "meta" && modeParam !== "quote" && modeParam !== "all") {
    return NextResponse.json(
      { error: "Invalid mode; expected meta, quote, or all" },
      { status: 400 },
    );
  }

  const q = url.searchParams.get("q")?.trim() ?? "";
  if (!q) {
    return NextResponse.json(
      { error: "A search query is required" },
      { status: 400 },
    );
  }
  const category = url.searchParams.get("category") ?? undefined;
  const lang = url.searchParams.get("lang") ?? undefined;
  const script = url.searchParams.get("script") ?? undefined;

  let year: number | undefined;
  let season: number | undefined;
  let episode: number | undefined;
  let limit: number | undefined;

  try {
    year = parseOptionalInt(url.searchParams.get("year"), "year");
    season = parseOptionalInt(url.searchParams.get("season"), "season");
    episode = parseOptionalInt(url.searchParams.get("episode"), "episode");
    limit = parseOptionalInt(url.searchParams.get("limit"), "limit");
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 400 },
    );
  }

  const needsQuote =
    modeParam === "quote" || (modeParam === "all" && [...q.trim()].length >= 3);
  const needsMeta = modeParam === "meta" || modeParam === "all";

  // Only an explicitly trusted proxy can supply a client address.
  const clientIp = getClientIp(request.headers);
  const rateBucket = needsQuote ? "quote" : "meta";
  const rl = checkRateLimit(clientIp, rateBucket);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please retry shortly." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.retryAfterSeconds),
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const releaseSlot = needsQuote ? tryAcquireFtsSlot() : null;
  if (needsQuote && !releaseSlot) {
    return NextResponse.json(
      { error: "Quote search is temporarily busy. Please retry shortly." },
      {
        status: 503,
        headers: {
          "Retry-After": "2",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  try {
    // Hold the quote slot until its worker settles, including when a sibling
    // query fails or the caller disconnects while SQLite is still running.
    const [meta, quotes] = await Promise.allSettled([
      needsMeta
        ? searchMetadata({
            q,
            category,
            year,
            season,
            episode,
            lang,
            script,
            limit,
          })
        : Promise.resolve([]),
      needsQuote ? searchQuotes(q, limit) : Promise.resolve([]),
    ]);
    if (meta.status === "rejected") throw meta.reason;
    if (quotes.status === "rejected") throw quotes.reason;

    return NextResponse.json(
      {
        mode: modeParam,
        query: q,
        meta: meta.value,
        quotes: quotes.value,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": CDN_CACHE_HEADER,
        },
      },
    );
  } catch (err) {
    if (err instanceof SearchValidationError) {
      return NextResponse.json(
        { error: err.message },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (err instanceof SearchIndexUnavailableError) {
      return NextResponse.json(
        { error: err.message },
        {
          status: 503,
          headers: { "Cache-Control": "no-store", "Retry-After": "2" },
        },
      );
    }
    console.error("Search API error:", err);
    return NextResponse.json(
      { error: "Internal search error" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    releaseSlot?.();
  }
}
