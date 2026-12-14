import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import SearchPage from "@/app/search/page";
import ZhSearchPage from "@/app/zh/search/page";

import {
  parseSearchParams,
  searchParamsFor,
  updateSearch,
} from "./search-params";

describe("localized search pages", () => {
  for (const page of [SearchPage, ZhSearchPage]) {
    test(`${page.name} uses first values and hides metadata filters for quotes`, async () => {
      const markup = renderToStaticMarkup(
        await page({
          searchParams: Promise.resolve({
            q: ["Winter", "Summer"],
            mode: ["QUOTE", "meta"],
            category: ["movies", "tv"],
            lang: ["zh", "en"],
          }),
        }),
      );
      expect(markup).toContain('value="Winter"');
      expect(markup.includes("<select")).toBe(false);
    });
    test(`${page.name} explains which results filters affect`, async () => {
      const markup = renderToStaticMarkup(
        await page({ searchParams: Promise.resolve({}) }),
      );
      expect(markup).toContain("<select");
      expect(markup).toContain(
        page === SearchPage ? "Titles and files only" : "仅筛选片名与字幕文件",
      );
    });
  }
});

test("normalize shared links, retaining only supported filters and first values", () => {
  const params = parseSearchParams({
    q: [" One ", "Two"],
    mode: ["META", "quote"],
    category: ["TV", "movies"],
    lang: ["EN", "fr"],
  });
  expect(searchParamsFor(params).toString()).toBe(
    "q=One&mode=meta&category=tv&lang=en",
  );
  expect(searchParamsFor({ ...params, mode: "quote" }).toString()).toBe(
    "q=One&mode=quote",
  );
  expect(
    searchParamsFor(
      parseSearchParams({
        q: "One",
        mode: "invalid",
        category: "unknown",
        lang: "unknown",
      }),
    ).toString(),
  ).toBe("q=One");
});

test("submitting twice or choosing a sample is immediate, then edits debounce again", () => {
  const initial = { params: parseSearchParams({ q: "One" }), delay: 280 };
  const once = updateSearch(initial, { type: "submit" });
  const twice = updateSearch(once, { type: "submit" });
  expect(twice === once).toBe(false);
  expect(twice.delay).toBe(0);
  expect(
    updateSearch(twice, { type: "change", patch: { q: "Another" } }).delay,
  ).toBe(280);
  const sample = updateSearch(twice, { type: "submit", query: "Winter" });
  expect(sample.params.q).toBe("Winter");
  expect(sample.delay).toBe(0);
  expect(
    updateSearch(sample, { type: "change", patch: { mode: "quote" } }).delay,
  ).toBe(280);
});
