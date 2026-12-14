import { DirectoryPageView } from "@/components/DirectoryPageView";
import { getSubtitleFiles } from "@/lib/files";

export const dynamic = "force-dynamic";

export default async function ZhHome() {
  const files = await getSubtitleFiles();
  return <DirectoryPageView files={files} lang="zh" />;
}
