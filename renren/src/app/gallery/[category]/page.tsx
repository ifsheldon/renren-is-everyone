import {
  type CategoryProps,
  categoryListing,
  categoryMetadata,
} from "@/components/gallery/CategoryListing";

export const dynamic = "force-dynamic";

export function generateMetadata(props: CategoryProps) {
  return categoryMetadata(props, "en");
}

export default function CategoryPage(props: CategoryProps) {
  return categoryListing(props, "en");
}
