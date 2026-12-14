import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

declare const archivePath: unique symbol;
export type ArchivePath = string & { readonly [archivePath]: true };
type ArchiveEntry = {
  absolute: string;
  relative: ArchivePath;
  kind: "directory" | "text" | "binary";
};

export function isUnsafePathSegment(segment: string) {
  return !segment || segment.startsWith(".") || /[/\\\0]/.test(segment);
}

export function isSubtitleName(name: string) {
  return /\.(?:ass|ssa|srt|sub|vtt|sup)$/i.test(name);
}

export function parseArchivePath(
  segments: readonly string[],
): ArchivePath | null {
  if (!segments.length || segments.some(isUnsafePathSegment)) return null;
  const candidate = segments.join("/");
  if (path.win32.parse(candidate).root) return null;
  return candidate as ArchivePath;
}

export function subtitleRoot() {
  return (
    process.env.SUBTITLE_DIR ??
    path.join(
      /*turbopackIgnore: true*/ process.cwd(),
      "../subtitle-backup-organized",
    )
  );
}

/** Resolve one existing archive entry. The mounted archive is read-only.
 * Check the full chain to reject aliases to another entry inside the root. */
export async function resolveEntry(
  relative: ArchivePath,
  root = subtitleRoot(),
): Promise<ArchiveEntry | null> {
  try {
    const directory = path.resolve(root);
    if (!(await fs.lstat(/*turbopackIgnore: true*/ directory)).isDirectory())
      return null;
    const canonicalRoot = await fs.realpath(
      /*turbopackIgnore: true*/ directory,
    );
    const absolute = path.join(canonicalRoot, relative);
    if ((await fs.realpath(/*turbopackIgnore: true*/ absolute)) !== absolute)
      return null;
    const stat = await fs.lstat(/*turbopackIgnore: true*/ absolute);
    if (stat.isDirectory()) return { kind: "directory", absolute, relative };
    if (!stat.isFile() || !isSubtitleName(relative)) return null;
    return {
      kind: /\.sup$/i.test(relative) ? "binary" : "text",
      absolute,
      relative,
    };
  } catch (error) {
    if (
      ["ENOENT", "ENOTDIR", "ELOOP", "ENAMETOOLONG", "EACCES"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    )
      return null;
    throw error;
  }
}

export async function resolveSafeSubtitlePath(
  segments: readonly string[],
  root?: string,
) {
  const relative = parseArchivePath(segments);
  return relative
    ? ((await resolveEntry(relative, root))?.absolute ?? null)
    : null;
}

/** Check the opened descriptor before handing it off to the reader or stream. */
export async function openSubtitle(absolute: string) {
  const handle = await fs.open(
    /*turbopackIgnore: true*/ absolute,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Expected a regular subtitle");
    return { handle, size: stat.size };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
