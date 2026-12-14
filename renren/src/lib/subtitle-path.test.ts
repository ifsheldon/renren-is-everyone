import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET as download } from "@/app/api/download/[...path]/route";
import { getFileContent, getSubtitleFiles } from "./files";
import { buildFileUrl } from "./subtitle-meta";

test("directory, reader and downloads agree on original bytes, types and links", async () => {
  const temp = await fs.mkdtemp(path.join(process.cwd(), ".archive-"));
  const root = path.join(temp, "archive");
  const original = process.env.SUBTITLE_DIR;
  process.env.SUBTITLE_DIR = root;
  const request = (filename: string) =>
    download(new NextRequest("http://localhost/api/download"), {
      params: Promise.resolve({ path: filename.split("/") }),
    });
  try {
    await fs.mkdir(path.join(root, "tv"), { recursive: true });
    const binary = Buffer.from([0x50, 0x47, 0, 255]);
    const text = Buffer.from("\uFEFFLine\r\n冬\r\n");
    const filename = "tv/show 100%....srt";
    await fs.writeFile(path.join(root, filename), text);
    await fs.writeFile(path.join(root, "tv/a.SUP"), binary);
    await fs.writeFile(path.join(root, "tv/private.json"), "private");
    await fs.writeFile(path.join(root, "tv/.hidden.ass"), "hidden");
    await fs.writeFile(path.join(temp, "outer.srt"), "outside");
    await fs.symlink(
      path.join(root, "tv/a.SUP"),
      path.join(root, "tv/alias.ass"),
    );
    await fs.symlink(root, path.join(root, "linked"));
    await fs.symlink(temp, path.join(root, "outside"));
    expect((await getSubtitleFiles("tv")).map((x) => x.name)).toEqual([
      "a.SUP",
      "show 100%....srt",
    ]);
    expect(await getFileContent("tv/a.SUP")).toBeNull();
    expect(await getFileContent(filename)).toBe(text.toString());
    for (const unsafe of [
      "tv/alias.ass",
      "tv/private.json",
      "tv/.hidden.ass",
      `linked/${filename}`,
      "outside/outer.srt",
      "tv",
    ]) {
      expect(await getFileContent(unsafe)).toBeNull();
      expect((await request(unsafe)).status >= 400).toBe(true);
    }
    expect(buildFileUrl("tv/a.SUP", "zh")).toBe("/api/download/tv/a.SUP");
    expect(buildFileUrl(filename, "zh")).toBe(
      "/zh/file/tv/show%20100%25....srt",
    );
    for (const [name, bytes] of [
      [filename, text],
      ["tv/a.SUP", binary],
    ] as const) {
      const response = await request(name);
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(
        true,
      );
    }
    await (await request(filename)).body?.cancel();
  } finally {
    if (original === undefined) delete process.env.SUBTITLE_DIR;
    else process.env.SUBTITLE_DIR = original;
    await fs.rm(temp, { recursive: true, force: true });
  }
});
