import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DirectoryPageView } from "@/components/DirectoryPageView";
import { SubtitleReaderView } from "@/components/SubtitleReaderView";
import { getFileContent, getSubtitleFiles } from "@/lib/files";
import { buildFileUrl } from "@/lib/subtitle-meta";
import { parseArchivePath, resolveEntry } from "@/lib/subtitle-path";

type Props = {
  params: Promise<{ path: string[] }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { path } = await params;
  const decodedPath = path.join("/");
  return {
    title: `${decodedPath} — RenRen is Everyone`,
    description: `Browse or read ${decodedPath}`,
  };
}

export default async function FilePage({ params }: Props) {
  // Page params are URL-encoded, unlike metadata and route handler params.
  const { path } = await params;
  let segments: string[];
  try {
    segments = path.map(decodeURIComponent);
  } catch {
    notFound();
  }
  const relativePath = parseArchivePath(segments);
  if (!relativePath) notFound();
  const entry = await resolveEntry(relativePath);
  if (!entry) notFound();
  if (entry.kind === "binary") redirect(buildFileUrl(entry.relative));
  if (entry.kind === "directory") {
    const files = await getSubtitleFiles(relativePath);
    return (
      <DirectoryPageView
        files={files}
        currentPath={relativePath}
        segments={segments}
        lang="en"
      />
    );
  }

  const content = await getFileContent(relativePath);
  if (content === null) {
    notFound();
  }

  return (
    <SubtitleReaderView
      content={content}
      relativePath={relativePath}
      segments={segments}
      lang="en"
    />
  );
}
