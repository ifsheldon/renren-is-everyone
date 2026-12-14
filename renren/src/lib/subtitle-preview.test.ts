import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET as download } from "@/app/api/download/[...path]/route";
import { POST as mcpPost } from "@/app/api/mcp/route";
import type { SubtitlePageResult } from "./search";
import { readSubtitlePaginated, resetSearchStateForTest } from "./search";

async function withArchive(run: (root: string) => Promise<void>) {
  const directory = await fs.mkdtemp(path.join(process.cwd(), ".preview-"));
  const root = path.join(directory, "archive");
  const previousDb = process.env.SUBTITLE_DB_PATH;
  const previousRoot = process.env.SUBTITLE_DIR;
  process.env.SUBTITLE_DB_PATH = path.join(directory, "preview.sqlite");
  process.env.SUBTITLE_DIR = root;
  try {
    await fs.mkdir(path.join(root, "tv"), { recursive: true });
    await run(root);
  } finally {
    resetSearchStateForTest();
    if (previousDb === undefined) delete process.env.SUBTITLE_DB_PATH;
    else process.env.SUBTITLE_DB_PATH = previousDb;
    if (previousRoot === undefined) delete process.env.SUBTITLE_DIR;
    else process.env.SUBTITLE_DIR = previousRoot;
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("preview accepts dots inside filenames and validates paths from the catalog too", async () => {
  await withArchive(async (root) => {
    const filename = "tv/12_00.A.M..720p.x....ass";
    await fs.writeFile(path.join(root, filename), "第一行\r\n第二行");
    const db = new Database(process.env.SUBTITLE_DB_PATH);
    db.exec("CREATE TABLE files(id TEXT PRIMARY KEY, path TEXT NOT NULL)");
    db.run(
      "INSERT INTO files VALUES ('valid', ?), ('invalid', ?)",
      filename,
      "tv/../outside.srt",
    );
    db.close();
    for (const needle of [filename, "valid"]) {
      const page = await readSubtitlePaginated(needle, 1);
      expect(page?.content).toBe("第二行");
      expect(page?.path).toBe(filename);
    }
    for (const invalid of [
      "invalid",
      "/tv/file.srt",
      "tv/../file.srt",
      "tv/.hidden.srt",
      "tv/./file.srt",
      "tv//file.srt",
      "tv/dir\\file.srt",
      "tv/\0.srt",
    ]) {
      await expect(readSubtitlePaginated(invalid)).rejects.toThrow(
        /invalid subtitle/i,
      );
    }
  });
});

test("only existing regular binary files get download links, and symlinks cannot bypass the binary guard", async () => {
  await withArchive(async (root) => {
    const track = path.join(root, "tv", "episode 1.SUP");
    await fs.writeFile(track, Buffer.from([0x50, 0x47, 0, 1]));
    const page = await readSubtitlePaginated("tv/episode 1.SUP");
    expect(page?.fileUrl).toBe("/api/download/tv/episode%201.SUP");
    expect(page?.content).toBeNull();
    expect(await readSubtitlePaginated("tv/missing.sup")).toBeNull();
    await fs.symlink(track, path.join(root, "tv", "fake.srt"));
    await fs.writeFile(path.join(root, "..", "outside.srt"), "outside");
    await fs.symlink(path.dirname(root), path.join(root, "link"));
    expect(await readSubtitlePaginated("tv/fake.srt")).toBeNull();
    expect(await readSubtitlePaginated("link/outside.srt")).toBeNull();
  });
});

test("byte-limited pages advance across a single oversized UTF-8 line without splitting a code point", async () => {
  await withArchive(async (root) => {
    const filename = "tv/large.srt";
    const max = 100 * 1024;
    const full = "x".repeat(max);
    const prefix = "冬".repeat(Math.floor(max / 3));
    await fs.writeFile(path.join(root, filename), `${full}\n${prefix}冬\nlast`);
    const first = await readSubtitlePaginated(filename);
    expect(first?.content === full).toBe(true);
    expect(first?.returnedLines).toBe(1);
    expect(first?.truncatedByBytes).toBe(true);
    const second = await readSubtitlePaginated(filename, 1);
    expect(second?.content === prefix).toBe(true);
    expect(second?.returnedLines).toBe(1);
    expect(second?.truncatedByBytes).toBe(true);
    expect(second?.hasMore).toBe(true);
    const last = await readSubtitlePaginated(filename, 2);
    expect(last?.content).toBe("last");
    expect(last?.hasMore).toBe(false);
  });
});

test("literal percent signs in decoded search links reach the original file", async () => {
  await withArchive(async (root) => {
    const filename = "episode 1%.srt";
    await fs.writeFile(path.join(root, "tv", filename), "one percent");
    const page = await readSubtitlePaginated(`tv/${filename}`);
    expect(page?.fileUrl).toBe("/file/tv/episode%201%25.srt");
    const response = await download(
      new NextRequest("http://localhost/api/download/tv/episode%201%25.srt"),
      {
        params: Promise.resolve({ path: ["tv", filename] }),
      },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("one percent");
  });
});

test("MCP paginates escaped lines within 100 KiB including the JSON envelope", async () => {
  await withArchive(async (root) => {
    const lines = Array.from(
      { length: 120 },
      (_, i) => `${i} ${'\\"冬'.repeat(120)}`,
    );
    await fs.writeFile(path.join(root, "tv", "long.ass"), lines.join("\n"));
    const received: string[] = [];
    while (received.length < lines.length) {
      const response = await mcpPost(
        new Request("http://localhost/api/mcp", {
          method: "POST",
          headers: { "CF-Connecting-IP": "192.0.2.50" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "get_subtitle",
              arguments: {
                path_or_id: "tv/long.ass",
                offset_line: received.length,
              },
            },
          }),
        }),
      );
      const body = await response.text();
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(100 * 1024);
      const { result } = JSON.parse(body) as {
        result: { structuredContent: SubtitlePageResult };
      };
      const page = result.structuredContent;
      expect(page.returnedLines).toBeGreaterThan(0);
      received.push(...(page.content ?? "").split("\n"));
      expect(page.hasMore).toBe(received.length < lines.length);
    }
    expect(received).toEqual(lines);
  });
});
