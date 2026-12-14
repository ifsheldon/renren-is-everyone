import { DirectoryPageView } from "@/components/DirectoryPageView";
import { getSubtitleFiles } from "@/lib/files";
import { pageMetadata } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata = pageMetadata(
  "en",
  "/directory",
  "Subtitle archive directory",
  "Browse original subtitle folders for TV series, movies, animation, documentaries, variety shows and courses. Read or download individual tracks.",
);

export default async function DirectoryPage() {
  const files = await getSubtitleFiles();
  return <DirectoryPageView files={files} lang="en" />;
}
