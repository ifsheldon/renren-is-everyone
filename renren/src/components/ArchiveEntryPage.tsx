import { notFound, redirect } from "next/navigation";
import { archiveBreadcrumbs } from "@/lib/archive-seo";
import { getArchivePage } from "@/lib/files";
import { buildFileUrl } from "@/lib/subtitle-meta";
import { DirectoryPageView } from "./DirectoryPageView";
import { Breadcrumbs } from "./StructuredData";
import { SubtitleReaderView } from "./SubtitleReaderView";

type Props = { path: string[]; lang: "zh" | "en" };

export async function ArchiveEntryPage({ path, lang }: Props) {
  // Next encodes page parameters and supplies decoded route handler parameters.
  let segments: string[];
  try {
    segments = path.map(decodeURIComponent);
  } catch {
    notFound();
  }
  const entry = await getArchivePage(segments);
  if (!entry) notFound();
  if (entry.kind === "binary") redirect(buildFileUrl(entry.relative));
  return (
    <>
      <Breadcrumbs lang={lang} items={archiveBreadcrumbs(segments, lang)} />
      {entry.kind === "directory" ? (
        <DirectoryPageView
          files={entry.files}
          currentPath={entry.relative}
          segments={segments}
          lang={lang}
        />
      ) : (
        <SubtitleReaderView
          content={entry.content}
          relativePath={entry.relative}
          segments={segments}
          lang={lang}
        />
      )}
    </>
  );
}
