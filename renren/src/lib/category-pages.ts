import type { WorkCategory } from "./gallery-types";
import type { PagePath } from "./site";

/** The sitemap and the HTML index must split each category at the same release. */
export const CATEGORY_PAGE_SIZE = 96;

export function categoryPath(category: WorkCategory, page = 1): PagePath {
  return page === 1
    ? `/gallery/${category}`
    : `/gallery/${category}?page=${page}`;
}
