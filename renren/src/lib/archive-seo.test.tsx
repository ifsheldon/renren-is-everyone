import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { generateMetadata as english } from "@/app/file/[...path]/page";
import { generateMetadata as chinese } from "@/app/zh/file/[...path]/page";
import { ArchiveEntryPage } from "@/components/ArchiveEntryPage";
import { closeIndex } from "./database";

const fixture = async (
  run: (root: string, dbPath: string) => Promise<void>,
) => {
  const temp = await fs.mkdtemp(path.join(process.cwd(), ".archive-seo-"));
  const root = path.join(temp, "archive");
  const originalDir = process.env.SUBTITLE_DIR;
  const originalDb = process.env.SUBTITLE_DB_PATH;
  const dbPath = path.join(temp, "index.sqlite");
  process.env.SUBTITLE_DIR = root;
  process.env.SUBTITLE_DB_PATH = dbPath;
  try {
    await fs.mkdir(path.join(root, "tv"), { recursive: true });
    await run(root, dbPath);
  } finally {
    closeIndex();
    if (originalDir === undefined) delete process.env.SUBTITLE_DIR;
    else process.env.SUBTITLE_DIR = originalDir;
    if (originalDb === undefined) delete process.env.SUBTITLE_DB_PATH;
    else process.env.SUBTITLE_DB_PATH = originalDb;
    await fs.rm(temp, { recursive: true, force: true });
  }
};

const props = (...path: string[]) => ({ params: Promise.resolve({ path }) });

test("file metadata matches the exact track in the mounted index and preserves literal URI characters", () =>
  fixture(async (root, dbPath) => {
    const name = "冬 #2 & 100%3s %20.srt";
    const relative = `tv/${name}`;
    await fs.writeFile(path.join(root, relative), "Sample");
    const id = createHash("sha256").update(relative).digest("hex").slice(0, 16);
    const db = new Database(dbPath);
    try {
      db.run(
        "CREATE TABLE files(id TEXT PRIMARY KEY,path,title_en,title_zh,year,season,episode,lang,zh_script)",
      );
      db.query(
        "INSERT INTO files VALUES (?, ?, 'Winter', '冬日', 2009, 0, 2, 'zh-en', 'cht')",
      ).run(id, relative);
      const en = await english(props("tv", name));
      const zh = await chinese(props("tv", name));
      expect(en.title).toContain("Winter (2009) S00E02");
      expect(zh.title).toContain("冬日");
      expect(zh.title).toContain("繁体中文");
      expect(en.description).toContain(name);
      const filePath = `/file/tv/${encodeURIComponent(name)}`;
      expect(String(en.alternates?.canonical)).toBe(
        `https://renren.alittlemagic.studio${filePath}`,
      );
      expect(String(zh.alternates?.canonical)).toBe(
        `https://renren.alittlemagic.studio/zh${filePath}`,
      );
      db.run("UPDATE files SET path='tv/unrelated.srt'");
      const stale = await english(props("tv", name));
      expect(stale.title).toContain(name);
      expect(String(stale.title).includes("Winter")).toBe(false);
      db.run("DROP TABLE files");
      const unavailable = await english(props("tv", name));
      expect(unavailable.title).toContain(name);
      expect(String(unavailable.alternates?.canonical)).toBe(
        String(en.alternates?.canonical),
      );
    } finally {
      db.close();
    }
  }));

test("folder pages localize without an index and invalid or download-only entries have no canonical", () =>
  fixture(async (root) => {
    await fs.writeFile(path.join(root, "tv/film.sup"), Buffer.from([0, 255]));
    await fs.symlink("film.sup", path.join(root, "tv/alias.ass"));
    const folder = await chinese(props("tv"));
    expect(folder.title).toContain("剧集");
    expect(String(folder.alternates?.canonical)).toBe(
      "https://renren.alittlemagic.studio/zh/file/tv",
    );
    for (const invalid of [
      "film.sup",
      "alias.ass",
      "missing.srt",
      "..",
      "a/b",
      ".hidden",
      "",
    ]) {
      const meta = await english(props("tv", invalid));
      expect(meta.robots).toEqual({ index: false });
      expect(meta.alternates?.canonical).toBeUndefined();
    }
  }));

test("reader serves a localized breadcrumb and literal preformatted subtitle text with no search database", () =>
  fixture(async (root) => {
    const name = "冬 #1 100%.srt";
    const encoded = encodeURIComponent(name);
    await fs.writeFile(
      path.join(root, "tv", name),
      "1\n</pre><script>alert(1)</script>",
    );
    expect((await chinese(props("tv", name))).title).toContain(name);
    const markup = renderToStaticMarkup(
      await ArchiveEntryPage({ path: ["tv", encoded], lang: "zh" }),
    );
    expect(markup).toContain("<pre");
    expect(markup).toContain("&lt;/pre&gt;&lt;script&gt;");
    expect(markup.includes("<script>alert(1)")).toBe(false);
    expect(markup).toContain(`href="/api/download/tv/${encoded}"`);
    const jsonLd = markup.match(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
    )?.[1];
    if (!jsonLd) throw new Error("Missing breadcrumb on reader");
    const data: unknown = JSON.parse(jsonLd);
    expect(data).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          name: "目录",
          position: 1,
          item: "https://renren.alittlemagic.studio/zh/directory",
        },
        {
          "@type": "ListItem",
          name: "剧集",
          position: 2,
          item: "https://renren.alittlemagic.studio/zh/file/tv",
        },
        {
          "@type": "ListItem",
          position: 3,
          item: `https://renren.alittlemagic.studio/zh/file/tv/${encoded}`,
          name,
        },
      ],
    });
  }));
