import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { searchQuotesSqlite } from "../cli/src/fts";
import {
  resetSearchStateForTest,
  searchQuotes,
} from "../renren/src/lib/search";

test("CLI and HTTP rank remakes independently and preserve literal traditional quotes", async () => {
  const dir = await mkdtemp(join(process.cwd(), ".search-parity-"));
  const filename = join(dir, "test.sqlite");
  const previous = process.env.SUBTITLE_DB_PATH;
  try {
    const db = new Database(filename);
    db.exec(`
   CREATE TABLE releases(release_id,route_slug);
   CREATE TABLE works(work_id INTEGER PRIMARY KEY,category,slug,title_en,title_zh,year,season,episode,rep_file_id,release_id);
   CREATE TABLE files(id,work_id,path,lang,zh_script,ext,size_bytes,line_count);
   CREATE VIRTUAL TABLE dialogue_fts USING fts5(work_id UNINDEXED,title_en,title_zh,dialogue,tokenize='trigram');
  `);
    for (let i = 1; i <= 3; i++) {
      const release = `movies/L/title-${1990 + i}`;
      db.run("INSERT INTO releases VALUES (?,?)", release, `title-${1990 + i}`);
      db.run(
        "INSERT INTO works VALUES (?,'movies','title','Title','同名',?,NULL,NULL,?,?)",
        i,
        1990 + i,
        `file${i}`,
        release,
      );
      db.run(
        "INSERT INTO files VALUES (?,?,?,'zh','chs','.srt',500,20)",
        `file${i}`,
        i,
        `${release}/film.srt`,
      );
      db.run(
        "INSERT INTO dialogue_fts VALUES (?,'Title','同名',?)",
        i,
        '凛冬将至 "snow"',
      );
    }
    db.close();
    process.env.SUBTITLE_DB_PATH = filename;
    const q = '凜冬將至 "snow"';
    const web = await searchQuotes(q, 10);
    const cli = await searchQuotesSqlite(filename, q, 10);
    expect(web.map((hit) => hit.gallerySlug)).toEqual([
      "title-1991",
      "title-1992",
      "title-1993",
    ]);
    expect(cli.map((hit) => hit.files[0].id)).toEqual(
      web.map((hit) => hit.files[0].id),
    );
  } finally {
    resetSearchStateForTest();
    if (previous === undefined) delete process.env.SUBTITLE_DB_PATH;
    else process.env.SUBTITLE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
