import fs from "node:fs/promises";
import path from "node:path";
import { type NextRequest, NextResponse } from "next/server";
import { resolveSafeSubtitlePath } from "@/lib/gallery";

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

export async function GET(
  _req: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { path: rawSegments } = await context.params;
  let decodedSegments: string[];
  try {
    decodedSegments = rawSegments.map((segment) => decodeURIComponent(segment));
  } catch {
    return NextResponse.json(
      { error: "Invalid path encoding" },
      { status: 400 },
    );
  }

  // Reject explicit traversal segments before filesystem resolution
  if (
    decodedSegments.length === 0 ||
    decodedSegments.some(
      (segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        segment.includes("..") ||
        segment.startsWith(".") ||
        segment === ".DS_Store",
    )
  ) {
    return NextResponse.json(
      { error: "Invalid subtitle path" },
      { status: 400 },
    );
  }

  const safePath = await resolveSafeSubtitlePath(decodedSegments);
  if (!safePath) {
    return NextResponse.json(
      { error: "Subtitle file not found" },
      { status: 404 },
    );
  }

  try {
    const stat = await fs.stat(safePath);
    if (!stat.isFile()) {
      return NextResponse.json(
        { error: "Path is not a file" },
        { status: 404 },
      );
    }

    const bytes = await fs.readFile(safePath);
    const fileName = path.basename(safePath);
    const asciiFallback = fileName
      .replace(/[^\x20-\x7E]/g, "_")
      .replace(/"/g, "'");
    const encodedUtf8 = encodeURIComponent(fileName);

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`,
        "Content-Length": String(bytes.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Failed to read file" }, { status: 404 });
  }
}
