import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import { CATALOG_FILENAME, FTS_FILENAME } from "./cache.js";
import { fetchSubtitleByEntry, findCatalogEntry } from "./catalog.js";
import { ensureCatalogParquet, ensureFtsSqlite } from "./download.js";
import {
  activateSnapshot,
  cleanSnapshot,
  DatasetRef,
  getSnapshotStatus,
  resolveSnapshot,
} from "./snapshot.js";

const first = "a".repeat(40);
const next = "b".repeat(40);
const fixtures = path.join(import.meta.dirname, "fixtures");
const catalog = new Uint8Array(
  await fs.readFile(path.join(fixtures, CATALOG_FILENAME)),
);

async function withRoot(run: (cacheDir: string) => Promise<void>) {
  const cacheDir = await fs.mkdtemp(
    path.join(process.cwd(), ".snapshot-test-"),
  );
  const originalFetch = globalThis.fetch;
  try {
    await run(cacheDir);
  } finally {
    globalThis.fetch = originalFetch;
    await fs.rm(cacheDir, { recursive: true, force: true });
  }
}

test("same filenames under two repos and two commits are independent, including clean and offline lookup", async () => {
  await withRoot(async (cacheDir) => {
    const opts = {
      cacheDir,
      yes: true,
      repo: "alpha/fixture",
      revision: first,
    };
    globalThis.fetch = async (_, init) =>
      new Response(init?.method === "HEAD" ? null : catalog);
    const resolved = await Promise.all(
      [
        opts,
        { ...opts, repo: "beta/fixture" },
        { ...opts, revision: next },
      ].map(async (request) => {
        const ctx = await resolveSnapshot(request);
        await ensureCatalogParquet(ctx);
        await activateSnapshot(ctx);
        return ctx;
      }),
    );
    expect(new Set(resolved.map((s) => s.cacheDir)).size).toBe(3);
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;
      throw Error("network disabled");
    };
    const cached = await resolveSnapshot({ ...opts, offline: true });
    expect(await ensureCatalogParquet(cached)).toBe(
      path.join(resolved[0].cacheDir, CATALOG_FILENAME),
    );
    await cleanSnapshot(cached, {
      catalogOnly: true,
      ftsOnly: false,
      yes: true,
    });
    expect((await getSnapshotStatus(resolved[0])).files.length).toBe(0);
    for (const ctx of resolved.slice(1))
      expect((await getSnapshotStatus(ctx)).files.length).toBe(1);
    await expect(
      resolveSnapshot({ ...opts, offline: true, revision: "missing" }),
    ).rejects.toThrow(/offline/i);
    expect(requests).toBe(0);
  });
});

test("one moving ref resolution pins the catalog and every remote shard range and waits for successful verification", async () => {
  await withRoot(async (cacheDir) => {
    const opts = { cacheDir, yes: true, repo: "alpha/fixture" };
    let ref = first;
    let resolutions = 0;
    let requests = 0;
    const shard = await fs.readFile(path.join(fixtures, "data/tv-D.parquet"));
    globalThis.fetch = async (input, init) => {
      requests++;
      const url = String(input);
      if (url.includes("/api/datasets/alpha/fixture/revision/main")) {
        resolutions++;
        return Response.json({ sha: ref });
      }
      if (url.includes("/catalog.parquet")) {
        expect(url).toContain(`/resolve/${ref}/`);
        if (init?.method === "HEAD") return new Response(null);
        ref = next;
        return new Response(catalog);
      }
      expect(url).toContain(`/resolve/${first}/data/tv-D.parquet`);
      if (init?.method === "HEAD")
        return new Response(null, {
          headers: { "content-length": String(shard.length) },
        });
      const range = new Headers(init?.headers)
        .get("range")
        ?.match(/^bytes=(\d+)-(\d+)$/);
      if (!range) throw Error("missing range");
      const start = Number(range[1]),
        end = Number(range[2]);
      return new Response(new Uint8Array(shard.subarray(start, end + 1)), {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${shard.length}` },
      });
    };
    const ctx = await resolveSnapshot(opts);
    const file = await ensureCatalogParquet(ctx);
    const entry = await findCatalogEntry(file, "tv/dark/Dark.x....srt");
    if (!entry) throw Error("fixture missing");
    expect((await fetchSubtitleByEntry(entry, ctx)).textContent).toContain(
      "你好",
    );
    await activateSnapshot(ctx);
    expect((await resolveSnapshot(opts)).cacheDir).toBe(ctx.cacheDir);
    expect(resolutions).toBe(1);
    const mapping = new DatasetRef(opts.repo).mapping(cacheDir);
    await fs.utimes(mapping, 0, 0);
    const changed = await resolveSnapshot(opts);
    expect(resolutions).toBe(2);
    expect(changed.cacheDir === ctx.cacheDir).toBe(false);
    expect((await getSnapshotStatus(changed)).files.length).toBe(0);
    if (!process.stdin.isTTY) {
      await expect(ensureFtsSqlite({ ...changed, yes: false })).rejects.toThrow(
        /confirmation/i,
      );
    }
    await ensureCatalogParquet(changed);
    globalThis.fetch = async () => new Response("bad index");
    await expect(ensureFtsSqlite(changed)).rejects.toThrow();
    // A failed combined refresh never displaced the previous mapping.
    const before = requests;
    globalThis.fetch = async () => {
      requests++;
      throw Error("network disabled");
    };
    const offline = await resolveSnapshot({ ...opts, offline: true });
    expect(offline.cacheDir).toBe(ctx.cacheDir);
    expect((await getSnapshotStatus(offline)).source).toEqual({
      kind: "managed",
      repo: "alpha/fixture",
      requestedRef: "main",
      commit: first,
    });
    await expect(ensureFtsSqlite(offline)).rejects.toThrow(/offline/i);
    expect(requests).toBe(before);
  });
});

test("explicit flat input is local, read-only and never implicitly selected for another repo or revision", async () => {
  await withRoot(async (cacheDir) => {
    const opts = { cacheDir, offline: true };
    await fs.writeFile(path.join(cacheDir, CATALOG_FILENAME), catalog);
    await fs.writeFile(path.join(cacheDir, FTS_FILENAME), "local");
    const ctx = await resolveSnapshot(opts);
    expect(ctx.source.kind).toBe("local");
    await expect(
      resolveSnapshot({ ...opts, repo: "alpha/fixture" }),
    ).rejects.toThrow(/flat/i);
    await expect(
      resolveSnapshot({ ...opts, revision: "main" }),
    ).rejects.toThrow(/flat/i);
    await expect(
      cleanSnapshot(ctx, { yes: true, catalogOnly: false, ftsOnly: false }),
    ).rejects.toThrow(/local/i);
    expect((await fs.readdir(cacheDir)).sort()).toEqual([
      CATALOG_FILENAME,
      FTS_FILENAME,
    ]);
  });
});
