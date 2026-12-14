/** Compare SQLite on the request thread with the server pool, bypassing the result cache. */
import { deepStrictEqual } from "node:assert";
import { closeIndex, getReadOnlyDbWithMeta } from "../renren/src/lib/database";
import { escapeFts5Phrase } from "../renren/src/lib/normalize";
import { executeSearch, type SearchJob } from "../renren/src/lib/search-engine";
import { SearchPool } from "../renren/src/lib/search-pool";

const { db, path } = await getReadOnlyDbWithMeta();
const rssMiB = () => Math.round(process.memoryUsage().rss / 1048576);
const initialRssMiB = rssMiB();
const pool = new SearchPool(path);
const titles = [
  "Breaking Bad",
  "Top Gear India Special",
  "J.T. LeRoy",
  "絕命",
  "100%",
  "a_b",
  "zznomatch911",
];
const jobs: SearchJob[] = titles.map((q) => ({
  kind: "meta",
  params: {},
  q,
  limit: 20,
}));
for (const q of ["凜冬將至", "winter is coming", "I am the one who knocks"]) {
  jobs.push({ kind: "quote", phrase: escapeFts5Phrase(q), limit: 5 });
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) =>
    Math.round(sorted[Math.ceil(p * sorted.length) - 1] * 10) / 10;
  return { median: at(0.5), p95: at(0.95), max: at(1) };
}

async function measure(group: SearchJob[], workers: boolean) {
  const start = performance.now();
  const timer = new Promise<number>((resolve) =>
    setTimeout(() => resolve(performance.now() - start), 0),
  );
  const results = workers
    ? await Promise.all(group.map((job) => pool.run(job)))
    : group.map((job) => executeSearch(db, job));
  const elapsed = performance.now() - start;
  return { results, elapsed, timer: await timer };
}

try {
  const sessions: Record<string, { latency: number[]; delay: number[] }> = {};
  const ids: unknown[] = [];
  const timings: unknown[] = [];
  const sample = [...jobs.map((j) => [j]), [jobs[1], jobs.at(-1) as SearchJob]];
  for (let round = 0; round < 3; round++) {
    for (const group of sample) {
      const first = await measure(group, round % 2 === 1);
      const second = await measure(group, round % 2 === 0);
      deepStrictEqual(first.results, second.results);
      if (!round)
        ids.push(
          first.results.map((rows) =>
            rows.map((row) => ("id" in row ? row.id : row.workId)),
          ),
        );
      const pair = round % 2 === 0 ? [first, second] : [second, first];
      timings.push({
        round,
        queries: group.map((job) => (job.kind === "meta" ? job.q : job.phrase)),
        inlineMs: pair[0].elapsed,
        workersMs: pair[1].elapsed,
      });
      for (const [index, run] of pair.entries()) {
        const key = `${index ? "workers" : "inline"}-${round ? "repeat" : "initial"}`;
        sessions[key] ??= { latency: [], delay: [] };
        const set = sessions[key];
        set.latency.push(run.elapsed);
        set.delay.push(run.timer);
      }
    }
  }
  const queryPlans = ["title_en = ? COLLATE NOCASE", "path LIKE ?"].map(
    (filter) =>
      db
        .query(`EXPLAIN QUERY PLAN SELECT id FROM files WHERE ${filter}`)
        .all("%gear%"),
  );
  const summary = Object.fromEntries(
    Object.entries(sessions).map(([name, values]) => [
      name,
      { latencyMs: stats(values.latency), timerDelayMs: stats(values.delay) },
    ]),
  );
  console.log(
    JSON.stringify(
      {
        summary,
        initialRssMiB,
        finalRssMiB: rssMiB(),
        timings,
        queryPlans,
        ids,
      },
      null,
      2,
    ),
  );
} finally {
  pool.close();
  closeIndex();
}
