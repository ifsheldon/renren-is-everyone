import {
  galleryDetail,
  type WorkPageProps,
  workMetadata,
} from "@/components/gallery/GalleryPages";
export const dynamic = "force-dynamic";

export async function generateMetadata(props: WorkPageProps) {
  return workMetadata(props, "zh");
}

export default async function GalleryWorkPage(props: WorkPageProps) {
  return galleryDetail(props, "zh");
}
