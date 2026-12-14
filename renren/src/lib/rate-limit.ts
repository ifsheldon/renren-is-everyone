import { isIP } from "node:net";
import { LRUCache } from "lru-cache";

export type RateBucket = "meta" | "quote" | "mcp";

const BUCKET_LIMITS: Record<
  RateBucket,
  { maxRequests: number; windowMs: number }
> = {
  meta: { maxRequests: 30, windowMs: 60_000 },
  quote: { maxRequests: 10, windowMs: 60_000 },
  mcp: { maxRequests: 30, windowMs: 60_000 },
};

const MAX_INFLIGHT_FTS = 4;

interface RateWindowState {
  timestamps: number[];
}

// Bounded LRU prevents attackers rotating spoofed headers from exhausting NAS memory.
const ipWindows = new LRUCache<string, RateWindowState>({
  max: 10_000,
  ttl: 120_000,
});

let inFlightFtsCount = 0;

type ProxyMode = "direct" | "cloudflare" | "forwarded";

function proxyMode(): ProxyMode {
  const mode = process.env.SUBTITLE_PROXY_MODE;
  return mode === "cloudflare" || mode === "forwarded" ? mode : "direct";
}

/** Only isolated ingress may supply a single, overwritten address. Next.js
 * route handlers have no socket peer, so direct clients share a local bucket. */
export function getClientIp(
  headers: Headers,
  mode: ProxyMode = proxyMode(),
): string {
  if (mode === "direct") return "local";
  const value = headers
    .get(mode === "cloudflare" ? "cf-connecting-ip" : "x-forwarded-for")
    ?.trim();
  if (!value || value.includes("%")) return "local";
  switch (isIP(value)) {
    case 4:
      return value;
    case 6:
      return new URL(`http://[${value}]`).hostname.slice(1, -1);
    default:
      return "local";
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/** Check and record a request against the per-IP sliding window for the given bucket. */
export function checkRateLimit(
  ip: string,
  bucket: RateBucket,
): RateLimitResult {
  const cfg = BUCKET_LIMITS[bucket];
  const now = Date.now();
  const cutoff = now - cfg.windowMs;
  const key = `${bucket}:${ip}`;

  const state = ipWindows.get(key) ?? { timestamps: [] };
  const recent = state.timestamps.filter((ts) => ts > cutoff);

  if (recent.length >= cfg.maxRequests) {
    const oldest = recent[0] ?? now;
    const retryMs = Math.max(1_000, oldest + cfg.windowMs - now);
    ipWindows.set(key, { timestamps: recent });
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryMs / 1000),
    };
  }

  recent.push(now);
  ipWindows.set(key, { timestamps: recent });
  return {
    allowed: true,
    remaining: Math.max(0, cfg.maxRequests - recent.length),
    retryAfterSeconds: 0,
  };
}

/**
 * Try to acquire one of the 4 concurrent FTS5 execution slots.
 * Returns a release callback on success, or `null` when saturated (caller returns 503).
 */
export function tryAcquireFtsSlot(): (() => void) | null {
  if (inFlightFtsCount >= MAX_INFLIGHT_FTS) {
    return null;
  }
  inFlightFtsCount += 1;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      inFlightFtsCount = Math.max(0, inFlightFtsCount - 1);
    }
  };
}

/** Test helper to reset rate limit windows and concurrency counter between unit tests. */
export function resetRateLimitersForTest(): void {
  ipWindows.clear();
  inFlightFtsCount = 0;
}
