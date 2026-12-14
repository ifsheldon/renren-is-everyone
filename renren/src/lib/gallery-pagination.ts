import type {
  GallerySortKey,
  GalleryWork,
  WorkCategory,
} from "./gallery-types";

type Selection = {
  category: WorkCategory | "all";
  query: string;
  sort: GallerySortKey;
  seed: number;
};

type Page<T> = {
  snapshotId: string;
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

export type GalleryList<T = GalleryWork> = {
  selection: Selection;
  data: Page<T>;
  status: "ready" | "loading" | "loadingMore" | "failed" | "failedMore";
};

export async function fetchGalleryPage(
  params: URLSearchParams,
  signal: AbortSignal,
): Promise<Page<GalleryWork>> {
  const response = await fetch(`/api/gallery?${params}`, { signal });
  if (!response.ok) throw new Error("Gallery request failed");
  return response.json();
}

/** Replace and append share one request owner, including the typing delay. */
export class GalleryPagination<T extends { id: string }> {
  state: GalleryList<T>;
  private controller?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    initial: Page<T>,
    private readonly onChange: (state: GalleryList<T>) => void,
    private readonly load: (
      params: URLSearchParams,
      signal: AbortSignal,
    ) => Promise<Page<T>>,
  ) {
    this.state = {
      selection: { category: "all", query: "", sort: "curated", seed: 1 },
      data: initial,
      status: "ready",
    };
  }

  cancel() {
    clearTimeout(this.timer);
    this.controller?.abort();
  }

  private publish(state: GalleryList<T>) {
    this.state = state;
    this.onChange(state);
  }

  select(patch: Partial<Omit<Selection, "seed">>) {
    const selection = { ...this.state.selection, ...patch };
    if (patch.sort === "shuffle") selection.seed++;
    this.cancel();
    this.publish({ ...this.state, selection, status: "loading" });
    if (patch.query?.trim()) {
      this.timer = setTimeout(() => void this.request(1), 220);
      return;
    }
    return this.request(1);
  }

  loadMore() {
    if (this.state.status !== "ready" || !this.state.data.hasMore) return;
    return this.request(this.state.data.page + 1);
  }

  retry() {
    if (this.state.status === "failed") return this.request(1);
    if (this.state.status === "failedMore")
      return this.request(this.state.data.page + 1);
  }

  private async request(page: number) {
    const { selection, data } = this.state;
    const { category, query, sort, seed } = selection;
    const params = new URLSearchParams({
      category,
      sort,
      snapshot: data.snapshotId,
      page: String(page),
      pageSize: String(data.pageSize),
    });
    if (query.trim()) params.set("q", query.trim());
    if (sort === "shuffle") params.set("seed", String(seed));
    this.controller = new AbortController();
    const { signal } = this.controller;
    if (page > 1 || this.state.status !== "loading")
      this.publish({
        selection,
        data,
        status: page > 1 ? "loadingMore" : "loading",
      });
    try {
      const next = await this.load(params, signal);
      if (signal.aborted) return;
      const items = page === 1 ? next.items : [...data.items, ...next.items];
      if (
        next.snapshotId !== data.snapshotId ||
        next.page !== page ||
        (page > 1 && next.total !== data.total) ||
        items.length > next.total ||
        new Set(items.map((item) => item.id)).size !== items.length
      ) {
        throw new Error("Inconsistent gallery page");
      }
      this.publish({ selection, data: { ...next, items }, status: "ready" });
    } catch {
      if (!signal.aborted)
        this.publish({
          selection,
          data,
          status: page > 1 ? "failedMore" : "failed",
        });
    }
  }
}
