import { expect, test } from "bun:test";
import { GalleryPagination } from "./gallery-pagination";

function page(id: string, page: number, total: number) {
  return {
    snapshotId: "first",
    items: [{ id }],
    page,
    total,
    hasMore: page < total,
    pageSize: 1,
  };
}

test("late page two of A cannot replace or append to B, and B can load page two", async () => {
  const pending = Promise.withResolvers<ReturnType<typeof page>>();
  const calls: string[] = [];
  const list = new GalleryPagination(
    page("A1", 1, 4),
    () => {},
    async (params) => {
      const category = params.get("category");
      const n = Number(params.get("page"));
      calls.push(`${category}:${n}`);
      if (category === "all") return pending.promise;
      return page(`B${n}`, n, 2);
    },
  );
  const old = list.loadMore();
  const current = list.select({ category: "tv" });
  await list.loadMore();
  await current;
  pending.resolve(page("A2", 2, 4));
  await old;
  expect(list.state.data).toEqual(page("B1", 1, 2));
  await list.loadMore();
  expect(calls).toEqual(["all:2", "tv:1", "tv:2"]);
  expect(list.state.data).toEqual({
    snapshotId: "first",
    pageSize: 1,
    items: [{ id: "B1" }, { id: "B2" }],
    total: 2,
    page: 2,
    hasMore: false,
  });
});

test("errors preserve page data and retry exactly the failed page", async () => {
  const calls: string[] = [];
  const list = new GalleryPagination(
    page("A1", 1, 3),
    () => {},
    async (params) => {
      const n = Number(params.get("page"));
      calls.push(`${params.get("sort")}:${params.get("seed")}:${n}`);
      if (calls.length % 2) throw new Error("offline");
      return page(`B${n}`, n, 3);
    },
  );
  await list.select({ sort: "shuffle" });
  expect(list.state.status).toBe("failed");
  expect(list.state.data).toEqual(page("A1", 1, 3));
  await list.loadMore();
  await list.retry();
  await list.loadMore();
  expect(list.state.status).toBe("failedMore");
  expect(list.state.data).toEqual(page("B1", 1, 3));
  await list.retry();
  expect(list.state.data.items).toEqual([{ id: "B1" }, { id: "B2" }]);
  expect(calls).toEqual([
    "shuffle:2:1",
    "shuffle:2:1",
    "shuffle:2:2",
    "shuffle:2:2",
  ]);
});
test("a changed snapshot with the same counts cannot append to an existing page", async () => {
  const initial = { ...page("A1", 1, 2), snapshotId: "first" };
  let expected: string | null = null;
  const list = new GalleryPagination(
    initial,
    () => {},
    async (params) => {
      expected = params.get("snapshot");
      return { ...page("B2", 2, 2), snapshotId: "second" };
    },
  );
  await list.loadMore();
  expect(list.state.status).toBe("failedMore");
  expect(list.state.data).toEqual(initial);
  expect(String(expected)).toBe("first");
});
