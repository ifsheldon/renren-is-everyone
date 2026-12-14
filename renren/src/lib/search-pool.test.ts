import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import type { SearchJob } from "./search-engine";
import { SearchPool } from "./search-pool";

test("a saturated search pool bounds pending work and releases queued requests on shutdown", async () => {
  const directory = await fs.mkdtemp(path.join(process.cwd(), ".pool-"));
  const filename = path.join(directory, "empty.sqlite");
  new Database(filename).close();
  const pool = new SearchPool(filename, 1, 1);
  const job: SearchJob = { kind: "meta", params: {}, q: "sample", limit: 5 };
  try {
    const active = pool.run(job).catch((e: Error) => e.message);
    const queued = pool.run(job).catch((e: Error) => e.message);
    await expect(pool.run(job)).rejects.toThrow(/busy/);
    pool.close();
    expect(await active).toContain("closed");
    expect(await queued).toContain("closed");
    await expect(pool.run(job)).rejects.toThrow(/closed/);
  } finally {
    pool.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("a failed worker query releases its slot and the pool accepts the next query", async () => {
  const directory = await fs.mkdtemp(path.join(process.cwd(), ".pool-"));
  const filename = path.join(directory, "mock.sqlite");
  const db = new Database(filename);
  db.exec(`
 CREATE TABLE files (id,path,category,slug,title_en,title_zh,year,season,episode,lang,zh_script,ext,size_bytes,line_count,release_id);
 CREATE TABLE releases (release_id,route_slug);
 INSERT INTO files VALUES ('sample','movies/F/film/a.ass','movies','film','Film','',1994,null,null,'en','none','.ass',80,10,null);`);
  db.close();
  const pool = new SearchPool(filename, 1, 1);
  try {
    const broken = pool.run({ kind: "quote", phrase: '"missing"', limit: 1 });
    const valid = pool.run({ kind: "meta", params: {}, q: "Film", limit: 1 });
    await expect(broken).rejects.toThrow(/unavailable/);
    expect((await valid).length).toBe(1);
  } finally {
    pool.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("worker startup failure rejects waiting jobs without leaking database paths", async () => {
  const directory = await fs.mkdtemp(path.join(process.cwd(), ".pool-"));
  const pool = new SearchPool(path.join(directory, "missing.sqlite"), 1, 2);
  const job: SearchJob = { kind: "meta", params: {}, q: "Film", limit: 1 };
  try {
    const failures = await Promise.allSettled([pool.run(job), pool.run(job)]);
    for (const result of failures) {
      expect(result.status).toBe("rejected");
      if (result.status === "rejected")
        expect(result.reason.message).toBe("Search worker unavailable.");
    }
  } finally {
    pool.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
