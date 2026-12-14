import { galleryHome, homeMetadata } from "@/components/gallery/GalleryPages";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return homeMetadata("zh");
}

export default async function ZhHome() {
  return galleryHome("zh");
}
