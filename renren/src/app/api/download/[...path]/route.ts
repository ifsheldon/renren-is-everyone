import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { type NextRequest, NextResponse } from "next/server";
import {
  openSubtitle,
  parseArchivePath,
  resolveEntry,
} from "@/lib/subtitle-path";

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

export async function GET(
  _req: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  // Next.js supplies decoded segments, including literal percent signs in filenames.
  const { path: segments } = await context.params;

  const relative = parseArchivePath(segments);
  if (!relative)
    return NextResponse.json(
      { error: "Invalid subtitle path" },
      { status: 400 },
    );
  const entry = await resolveEntry(relative);
  if (!entry || entry.kind === "directory")
    return NextResponse.json(
      { error: "Subtitle file not found" },
      { status: 404 },
    );
  const safePath = entry.absolute;
  let opened: FileHandle | undefined;
  try {
    const { handle, size } = await openSubtitle(safePath);
    opened = handle;
    const fileName = path.basename(safePath);
    const asciiFallback = fileName
      .replace(/[^\x20-\x7E]/g, "_")
      .replace(/"/g, "'");
    // The extended filename parameter permits fewer characters than a URL segment.
    const encodedUtf8 = encodeURIComponent(fileName).replaceAll(
      /['()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    );

    return new NextResponse(downloadStream(handle), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`,
        "Content-Length": String(size),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch {
    await opened?.close();
    return NextResponse.json({ error: "Failed to read file" }, { status: 404 });
  }
}

/** The response owns the descriptor and reads at most one chunk per pull. */
function downloadStream(handle: FileHandle) {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = new Uint8Array(64 * 1024);
        const { bytesRead } = await handle.read(chunk);
        if (bytesRead) controller.enqueue(chunk.subarray(0, bytesRead));
        else {
          await handle.close();
          controller.close();
        }
      } catch (error) {
        await handle.close();
        controller.error(error);
      }
    },
    cancel() {
      return handle.close();
    },
  });
}
