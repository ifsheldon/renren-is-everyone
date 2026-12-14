import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DirectoryPageView } from "@/components/DirectoryPageView";
import { SubtitleReaderView } from "@/components/SubtitleReaderView";
import { getFileContent, getSubtitleFiles, isDirectory } from "@/lib/files";
import { isUnsafePathSegment } from "@/lib/gallery";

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
  const segments = path.map(decodeURIComponent);
  if (segments.some(isUnsafePathSegment)) notFound();
  const relativePath = segments.join("/");

  const isDir = await isDirectory(relativePath);
  if (isDir) {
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
