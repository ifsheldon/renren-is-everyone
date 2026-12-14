import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { GET as searchGet } from "@/app/api/search/route";
import {
  escapeFts5Phrase,
  normalizeForSearch,
  validateQueryInput,
} from "./normalize";
import {
  checkRateLimit,
  getClientIp,
  resetRateLimitersForTest,
  tryAcquireFtsSlot,
} from "./rate-limit";
import {
  buildFileUrl,
  readSubtitlePaginated,
  resetSearchStateForTest,
  searchMetadata,
  searchQuotes,
} from "./search";
import { splitQuoteSnippet } from "./search-highlight";

async function createTempFixtures(): Promise<{
  tmpDir: string;
  dbPath: string;
  subDir: string;
}> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "renren-web-test-"));
  const dbPath = path.join(tmpDir, "subtitles.sqlite");
  const subDir = path.join(tmpDir, "subs");
  await fs.mkdir(path.join(subDir, "tv/B/breaking-bad/season-04"), {
    recursive: true,
  });
  await fs.mkdir(path.join(subDir, "movies/T/test-film-2020"), {
    recursive: true,
  });

  // Create a 250-line text subtitle to test pagination caps
  const lines = Array.from({ length: 250 }, (_, i) => `Line ${i + 1}: Hello`);
  await fs.writeFile(
    path.join(subDir, "tv/B/breaking-bad/season-04/breaking-bad.S04E06.ass"),
    lines.join("\n"),
    "utf-8",
  );
  await fs.writeFile(
    path.join(subDir, "movies/T/test-film-2020/test-film.2020.sup"),
    Buffer.from([0x50, 0x47, 0x00, 0x01]),
  );

  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE releases (release_id TEXT PRIMARY KEY, route_slug TEXT);
    INSERT INTO releases VALUES ('tv/B/breaking-bad','breaking-bad-2008');
    CREATE TABLE works (
      work_id INTEGER PRIMARY KEY,
      category TEXT NOT NULL,
      slug TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_zh TEXT NOT NULL,
      year INTEGER,
      season INTEGER,
      episode INTEGER,
      rep_file_id TEXT, release_id TEXT
    );
    CREATE TABLE files (
      work_id INTEGER,
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      category TEXT NOT NULL,
      slug TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_zh TEXT NOT NULL,
      year INTEGER,
      season INTEGER,
      episode INTEGER,
      lang TEXT NOT NULL,
      zh_script TEXT NOT NULL,
      ext TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      line_count INTEGER NOT NULL,release_id TEXT
    );
    CREATE VIRTUAL TABLE dialogue_fts USING fts5(
      work_id UNINDEXED,
      title_en,
      title_zh,
      dialogue,
      tokenize='trigram'
    );
  `);

  db.run(
    `INSERT INTO works (work_id, category, slug, title_en, title_zh, year, season, episode, rep_file_id)
     VALUES (1, 'tv', 'breaking-bad', 'Breaking Bad', '绝命毒师', 2008, 4, 6, 'f1')`,
  );
  db.run(
    `INSERT INTO files (work_id, id, path, category, slug, title_en, title_zh, year, season, episode, lang, zh_script, ext, size_bytes, line_count)
     VALUES
     (1, 'f1', 'tv/B/breaking-bad/season-04/breaking-bad.S04E06.ass', 'tv', 'breaking-bad', 'Breaking Bad', '绝命毒师', 2008, 4, 6, 'zh-en', 'chs', '.ass', 4200, 250),
     (NULL, 'f2', 'movies/T/test-film-2020/test-film.2020.sup', 'movies', 'test-film', 'Test Film', '测试电影', 2020, NULL, NULL, 'other', 'none', '.sup', 4, 0)`,
  );
  db.run(
    `INSERT INTO dialogue_fts (work_id, title_en, title_zh, dialogue)
     VALUES (1, 'Breaking Bad', '绝命毒师', '我就是危险本身。I am the one who knocks!')`,
  );
  db.exec(
    "UPDATE works SET release_id='tv/B/breaking-bad'; UPDATE files SET release_id='tv/B/breaking-bad' WHERE id='f1';",
  );
  db.close();

  return { tmpDir, dbPath, subDir };
}

describe("normalize and FTS5 escaping", () => {
  test("validates query length bounds and neutralizes operators", () => {
    expect(normalizeForSearch("絕命毒師")).toBe("绝命毒师");
    expect(normalizeForSearch("凜冬將至")).toBe("凛冬将至");
    expect(escapeFts5Phrase('test "OR" *')).toBe('"test ""OR"" *"');
    expect(() => validateQueryInput("a", false)).toThrow(/at least 2/i);
    expect(() => validateQueryInput("ab", true)).toThrow(/at least 3/i);
    expect(() => validateQueryInput("Je\0sse", true)).toThrow(
      /null character/i,
    );
    expect(() => validateQueryInput("x".repeat(81), false)).toThrow(
      /max length/i,
    );
  });
});

describe("anti-DoS rate limiting and concurrency guard", () => {
  test("trusts a single validated address only from the configured proxy and enforces tiered window", () => {
    resetRateLimitersForTest();
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.9",
      "x-forwarded-for": "10.0.0.1",
    });
    expect(getClientIp(headers, "direct")).toBe("local");
    expect(getClientIp(headers, "cloudflare")).toBe("203.0.113.9");
    expect(getClientIp(headers, "forwarded")).toBe("10.0.0.1");
    headers.set("CF-Connecting-IP", "invalid");
    headers.set("X-Forwarded-For", "203.0.113.9, 10.0.0.1");
    expect(getClientIp(headers, "cloudflare")).toBe("local");
    expect(getClientIp(headers, "forwarded")).toBe("local");
    expect(getClientIp(new Headers(), "forwarded")).toBe("local");
    headers.set("CF-Connecting-IP", "2001:db8:0::1");
    expect(getClientIp(headers, "cloudflare")).toBe("2001:db8::1");

    for (let i = 0; i < 10; i += 1) {
      expect(checkRateLimit("203.0.113.9", "quote").allowed).toBe(true);
    }
    const blocked = checkRateLimit("203.0.113.9", "quote");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    // Different bucket (`meta`) stays isolated up to its own quota
    expect(checkRateLimit("203.0.113.9", "meta").allowed).toBe(true);
  });

  test("limits FTS5 queries to 4 concurrent slots", () => {
    resetRateLimitersForTest();
    const slots: Array<() => void> = [];
    for (let i = 0; i < 4; i += 1) {
      const release = tryAcquireFtsSlot();
      expect(release).toBeDefined();
      if (release) slots.push(release);
    }
    expect(tryAcquireFtsSlot()).toBeNull();
    slots[0]();
    const reacquired = tryAcquireFtsSlot();
    expect(reacquired).toBeDefined();
    reacquired?.();
    for (const rel of slots.slice(1)) {
      rel();
    }
  });
});

describe("search library, /api/search, and stateless /api/mcp", () => {
  test("gracefully reports SearchIndexUnavailableError when DB is absent", async () => {
    resetSearchStateForTest();
    const prevDb = process.env.SUBTITLE_DB_PATH;
    process.env.SUBTITLE_DB_PATH = "/tmp/nonexistent-renren-subtitles.sqlite";
    try {
      await expect(searchMetadata({ q: "breaking" })).rejects.toThrow(
        /not mounted/i,
      );
    } finally {
      resetSearchStateForTest();
      if (prevDb !== undefined) {
        process.env.SUBTITLE_DB_PATH = prevDb;
      } else {
        delete process.env.SUBTITLE_DB_PATH;
      }
    }
  });

  test("serves metadata, quotes, paginated text, binary .sup guard, HTTP search, and MCP", async () => {
    resetSearchStateForTest();
    resetRateLimitersForTest();
    const { tmpDir, dbPath, subDir } = await createTempFixtures();
    const prevDb = process.env.SUBTITLE_DB_PATH;
    const prevSubDir = process.env.SUBTITLE_DIR;
    process.env.SUBTITLE_DB_PATH = dbPath;
    process.env.SUBTITLE_DIR = subDir;

    try {
      // Direct library checks
      const metaHits = await searchMetadata({ q: "絕命毒師", script: "chs" });
      expect(metaHits.length).toBe(1);
      expect(metaHits[0].gallerySlug).toBe("breaking-bad-2008");
      expect(
        (await searchMetadata({ q: "Test Film" }))[0].gallerySlug,
      ).toBeNull();
      expect(metaHits[0].fileUrl).toBe(
        buildFileUrl("tv/B/breaking-bad/season-04/breaking-bad.S04E06.ass"),
      );

      const quoteHits = await searchQuotes("危險本身");
      expect(quoteHits.length).toBe(1);
      expect(quoteHits[0].gallerySlug).toBe("breaking-bad-2008");
      expect(quoteHits[0].files[0].id).toBe("f1");

      // Paginated read caps at 200 lines and blocks .sup binary reads
      const page1 = await readSubtitlePaginated("f1", 0, 500);
      expect(page1?.returnedLines).toBe(200);
      expect(page1?.hasMore).toBe(true);

      const supRes = await readSubtitlePaginated("f2", 0, 50);
      expect(supRes?.isBinary).toBe(true);
      expect(supRes?.content).toBeNull();

      // HTTP GET /api/search
      const searchResp = await searchGet(
        new Request(
          "http://localhost:3006/api/search?q=%E7%B5%95%E5%91%BD%E6%AF%92%E5%B8%AB&mode=meta",
          { headers: { "cf-connecting-ip": "198.51.100.2" } },
        ),
      );
      expect(searchResp.status).toBe(200);
      expect(searchResp.headers.has("X-RateLimit-Remaining")).toBe(false);
      expect(searchResp.headers.get("cache-control")).toContain(
        "s-maxage=86400",
      );
      const searchJson = (await searchResp.json()) as {
        meta: Array<{ id: string }>;
      };
      expect(searchJson.meta[0].id).toBe("f1");

      // HTTP POST /api/mcp (Stateless initialize, tools/list, tools/call, and 32 KB cap)
      const initResp = await mcpPost(
        new Request("http://localhost:3006/api/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "198.51.100.3",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
        }),
      );
      expect(initResp.status).toBe(200);
      const initBody = (await initResp.json()) as {
        result: { protocolVersion: string };
      };
      expect(initBody.result.protocolVersion).toBe("2025-03-26");

      const listResp = await mcpPost(
        new Request("http://localhost:3006/api/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "198.51.100.3",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
        }),
      );
      const listBody = (await listResp.json()) as {
        result: { tools: Array<{ name: string }> };
      };
      expect(listBody.result.tools.map((t) => t.name)).toEqual([
        "search_subtitles",
        "search_quotes",
        "get_subtitle",
      ]);

      const callResp = await mcpPost(
        new Request("http://localhost:3006/api/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "198.51.100.3",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: {
              name: "search_quotes",
              arguments: { phrase: "one who knocks" },
            },
          }),
        }),
      );
      const callBody = (await callResp.json()) as {
        result: { structuredContent: { results: Array<{ slug: string }> } };
      };
      expect(callBody.result.structuredContent.results[0].slug).toBe(
        "breaking-bad",
      );

      // Oversized > 32 KB MCP payload -> 413
      const bigResp = await mcpPost(
        new Request("http://localhost:3006/api/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "198.51.100.3",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 4,
            method: "ping",
            params: { pad: "x".repeat(40_000) },
          }),
        }),
      );
      expect(bigResp.status).toBe(413);
    } finally {
      resetSearchStateForTest();
      if (prevDb !== undefined) {
        process.env.SUBTITLE_DB_PATH = prevDb;
      } else {
        delete process.env.SUBTITLE_DB_PATH;
      }
      if (prevSubDir !== undefined) {
        process.env.SUBTITLE_DIR = prevSubDir;
      } else {
        delete process.env.SUBTITLE_DIR;
      }
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("search request boundaries", () => {
  function rpcRequest(payload: unknown) {
    return new Request("http://localhost/api/mcp", {
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "CF-Connecting-IP": "192.0.2.8" },
    });
  }

  test("MCP validates origins before parsing and acknowledges notifications without a body", async () => {
    resetRateLimitersForTest();
    const previous = process.env.MCP_ALLOWED_ORIGINS;
    try {
      process.env.MCP_ALLOWED_ORIGINS =
        "https://example.org, http://localhost:3006";
      for (const origin of [
        "null",
        "unparseable",
        "https://example.org/path",
        "https://another.example.org",
        "",
      ]) {
        const rejected = await mcpPost(
          new Request("http://localhost/api/mcp", {
            method: "POST",
            headers: { origin },
            body: "invalid",
          }),
        );
        expect(rejected.status).toBe(403);
        expect(rejected.headers.get("cache-control")).toBe("no-store");
      }
      for (const origin of [
        undefined,
        "https://example.org",
        "http://localhost:3006",
      ]) {
        const req = rpcRequest({ jsonrpc: "2.0", method: "ping" });
        if (origin) req.headers.set("Origin", origin);
        const res = await mcpPost(req);
        expect(res.status).toBe(202);
        expect(await res.text()).toBe("");
      }
      const ping = await mcpPost(
        rpcRequest({ jsonrpc: "2.0", method: "ping", id: 0 }),
      );
      expect(await ping.json()).toEqual({ jsonrpc: "2.0", id: 0, result: {} });
    } finally {
      if (previous === undefined) delete process.env.MCP_ALLOWED_ORIGINS;
      else process.env.MCP_ALLOWED_ORIGINS = previous;
    }
  });

  test("rejects malformed RPC envelopes and invalid tool arguments before doing any search", async () => {
    resetRateLimitersForTest();
    for (const payload of [
      null,
      [],
      { jsonrpc: "2.0", method: "ping", id: {} },
    ]) {
      const response = await mcpPost(rpcRequest(payload));
      expect(response.status).toBe(400);
    }
    for (const args of [
      {},
      { query: "Dark", season: "1" },
      { query: "Dark", limit: 1.5 },
      { query: "Dark", year: -1 },
    ]) {
      const response = await mcpPost(
        rpcRequest({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "search_subtitles", arguments: args },
        }),
      );
      const body = (await response.json()) as { error: { code: number } };
      expect(body.error.code).toBe(-32602);
    }
    for (const query of [
      "q=hi&limit=0",
      "q=hi&season=1a",
      "q=hi&episode=2.5",
      "q=hi&year=-3",
    ]) {
      const response = await searchGet(
        new Request(`http://localhost/api/search?${query}`),
      );
      expect(response.status).toBe(400);
    }
  });

  test("cancels a chunked request as soon as its byte budget is exceeded", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(32 * 1024));
        controller.enqueue(new Uint8Array(1));
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = await mcpPost(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        body,
        headers: { "CF-Connecting-IP": "192.0.2.7" },
      }),
    );
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
  });

  test("the quote concurrency limit applies to both HTTP and MCP and releases on errors", async () => {
    resetRateLimitersForTest();
    const slots = Array.from({ length: 4 }, () => tryAcquireFtsSlot());
    const req = () =>
      new Request("http://localhost/api/search?q=winter&mode=quote");
    try {
      const http = await searchGet(req());
      const rpc = await mcpPost(
        rpcRequest({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "search_quotes", arguments: { phrase: "winter" } },
        }),
      );
      for (const response of [http, rpc]) {
        expect(response.status).toBe(503);
        expect(response.headers.get("retry-after")).toBe("2");
      }
      slots.pop()?.();
      const short = await searchGet(
        new Request("http://localhost/api/search?q=ab&mode=quote"),
      );
      expect(short.status).toBe(400);
      const release = tryAcquireFtsSlot();
      expect(release).toBeDefined();
      release?.();
    } finally {
      for (const release of slots) release?.();
    }
  });
});

test("quote hits stay diverse and use the matched special's variants when episode numbers are missing", async () => {
  const { tmpDir, dbPath } = await createTempFixtures();
  const previous = process.env.SUBTITLE_DB_PATH;
  process.env.SUBTITLE_DB_PATH = dbPath;
  try {
    const db = new Database(dbPath);
    for (let id = 2; id <= 5; id++) {
      const slug = id === 5 ? "second-show" : "first-show";
      db.run(
        "INSERT INTO works VALUES (?, 'tv', ?, ?, '', 2011, ?, NULL, ?, NULL)",
        id,
        slug,
        slug,
        id === 2 ? null : 0,
        `s${id}`,
      );
      db.run(
        "INSERT INTO files VALUES (?, ?, ?, 'tv', ?, ?, '', 2011, ?, NULL, 'en', 'none', '.srt', 100, ?,NULL)",
        id,
        `s${id}`,
        `tv/${slug}/special-${id}.srt`,
        slug,
        slug,
        id === 2 ? null : 0,
        id,
      );
      db.run(
        "INSERT INTO dialogue_fts VALUES (?, ?, '', 'familiar phrase')",
        id,
        slug,
      );
    }
    db.run(
      "INSERT INTO files SELECT work_id, 'broken', 'tv/broken.broadcast-fragment.srt',category,slug,title_en,title_zh,year,season,episode,lang,zh_script,ext,size_bytes,100000,release_id FROM files WHERE id='s3'",
    );
    db.close();
    expect(
      (await searchMetadata({ q: "first-show", season: 0, limit: 1 }))[0].id,
    ).toBe("s4");
    const matches = await searchQuotes("familiar phrase", 10);
    expect(matches.map((m) => m.files.map((f) => f.id))).toEqual([
      ["s3", "broken"],
      ["s4"],
      ["s5"],
    ]);
    expect((await searchMetadata({ q: "First-Show", limit: 1 }))[0].slug).toBe(
      "first-show",
    );
    expect(
      (await searchMetadata({ q: "first show special 3", limit: 2 })).map(
        (r) => r.id,
      ),
    ).toEqual(["s3"]);
  } finally {
    resetSearchStateForTest();
    if (previous === undefined) delete process.env.SUBTITLE_DB_PATH;
    else process.env.SUBTITLE_DB_PATH = previous;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

describe("quote snippet highlighter", () => {
  test("splits FTS5 highlight spans safely without HTML injection", () => {
    expect(
      splitQuoteSnippet("…before 【凛冬将至】 <script> 【Winter】 after"),
    ).toEqual([
      { start: 0, text: "…before ", match: false },
      { start: 9, text: "凛冬将至", match: true },
      { start: 14, text: " <script> ", match: false },
      { start: 25, text: "Winter", match: true },
      { start: 32, text: " after", match: false },
    ]);
    expect(splitQuoteSnippet("plain text without markers")).toEqual([
      { start: 0, text: "plain text without markers", match: false },
    ]);
    expect(splitQuoteSnippet("unclosed 【marker")).toEqual([
      { start: 0, text: "unclosed 【marker", match: false },
    ]);
  });
});
