import { galleryHome, homeMetadata } from "@/components/gallery/GalleryPages";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return homeMetadata("en");
}

export default async function Home() {
  return galleryHome("en");
}
