import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET as download } from "@/app/api/download/[...path]/route";
import { getArchivePage } from "./files";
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
  async function names() {
    const page = await getArchivePage(["tv"]);
    if (page?.kind !== "directory") throw new Error("Expected a TV directory");
    return page.files.map((file) => file.name);
  }
  const pageFor = (name: string) => getArchivePage(name.split("/"));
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
    expect(await names()).toEqual(["a.SUP", "show 100%....srt"]);
    const downloadOnly = await pageFor("tv/a.SUP");
    expect(downloadOnly?.kind).toBe("binary");
    expect(downloadOnly?.content === undefined).toBe(true);
    expect((await pageFor(filename))?.content).toBe(text.toString());
    for (const unsafe of [
      "tv/alias.ass",
      "tv/../outer.srt",
      "../outer.srt",
      "movies/.DS_Store",
      "tv/missing.srt",
      "tv/private.json",
      "tv/.hidden.ass",
      `linked/${filename}`,
      "outside/outer.srt",
    ]) {
      expect(await pageFor(unsafe)).toBeNull();
      expect((await request(unsafe)).status >= 400).toBe(true);
    }
    expect((await request("tv")).status).toBe(404);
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
    const punctuated = "tv/That's (特别)*.ass";
    await fs.writeFile(path.join(root, punctuated), text);
    const attachment = await request(punctuated);
    expect(
      attachment.headers.get("Content-Disposition")?.split("filename*=")[1],
    ).toBe("UTF-8''That%27s%20%28%E7%89%B9%E5%88%AB%29%2A.ass");
    await attachment.body?.cancel();
    await fs.unlink(path.join(root, punctuated));
    await (await request(filename)).body?.cancel();
    // A file replacement must also invalidate the reader and listing.
    await fs.writeFile(path.join(root, "tv/other.srt"), "new version");
    expect(await names()).toContain("other.srt");
    await fs.rename(path.join(root, "tv/other.srt"), path.join(root, filename));
    expect((await pageFor(filename))?.content).toBe("new version");
    expect(await names()).toEqual(["a.SUP", filename.split("/")[1]]);
  } finally {
    if (original === undefined) delete process.env.SUBTITLE_DIR;
    else process.env.SUBTITLE_DIR = original;
    await fs.rm(temp, { recursive: true, force: true });
  }
});
