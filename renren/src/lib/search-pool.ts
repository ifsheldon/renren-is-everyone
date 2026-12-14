import path from "node:path";
import type { Worker } from "node:worker_threads";
import { SearchIndexUnavailableError } from "./database";
import type { SearchJob, SearchResults } from "./search-engine";

interface Pending {
  job: SearchJob;
  resolve: (result: SearchResults) => void;
  reject: (error: Error) => void;
}
interface Slot {
  worker: Worker;
  current?: Pending;
}

// The production entry is bundled alongside the Next server. Bun runs
// the TypeScript source directly during development and package tests.
function workerEntry() {
  if (process.env.NODE_ENV === "production")
    return path.join(
      /*turbopackIgnore: true*/ process.cwd(),
      ".next/search-worker.js",
    );
  if (process.env.NEXT_RUNTIME)
    return path.join(
      /*turbopackIgnore: true*/ process.cwd(),
      "src/lib/search-worker.ts",
    );
  return path.join(import.meta.dirname, "search-worker.ts");
}

/** Each worker owns one read-only SQLite connection and runs one job at a time. */
export class SearchPool {
  private readonly slots = new Set<Slot>();
  private readonly pending: Pending[] = [];
  private closed = false;
  constructor(
    private readonly filename: string,
    private readonly capacity = 2,
    private readonly queueLimit = 12,
  ) {}

  run(job: SearchJob): Promise<SearchResults> {
    return new Promise((resolve, reject) => {
      if (this.closed)
        throw new SearchIndexUnavailableError("Search index closed.");
      if (this.pending.length >= this.queueLimit)
        throw new SearchIndexUnavailableError(
          "Search is busy. Please retry shortly.",
        );
      const next = { job, resolve, reject };
      const idle = Array.from(this.slots).find((slot) => !slot.current);
      if (idle) this.assign(idle, next);
      else if (this.slots.size < this.capacity)
        this.assign(this.create(), next);
      else this.pending.push(next);
    });
  }

  private create(): Slot {
    let worker: Worker;
    try {
      // Load the runtime constructor so Turbopack leaves the separately
      // bundled Bun entry alone instead of resolving dynamic module paths.
      const threads = process.getBuiltinModule("node:worker_threads");
      worker = new threads.Worker(workerEntry(), {
        workerData: this.filename,
      });
    } catch {
      throw new SearchIndexUnavailableError("Search worker unavailable.");
    }
    const slot: Slot = { worker };
    this.slots.add(slot);
    worker.on("message", (response: SearchResults | null) => {
      if (!slot.current) return;
      if (response === null)
        slot.current.reject(
          new SearchIndexUnavailableError("Search index unavailable."),
        );
      else slot.current.resolve(response);
      slot.current = undefined;
      const next = this.pending.shift();
      if (next) this.assign(slot, next);
      else worker.unref();
    });
    const fail = () => {
      if (!this.slots.delete(slot)) return;
      const error = new SearchIndexUnavailableError(
        "Search worker unavailable.",
      );
      slot.current?.reject(error);
      slot.current = undefined;
      // A startup failure must not start a replacement loop or strand queued calls.
      if (!this.slots.size)
        for (const waiting of this.pending.splice(0)) waiting.reject(error);
    };
    worker.on("error", fail);
    worker.on("exit", fail);
    return slot;
  }

  private assign(slot: Slot, next: Pending) {
    slot.current = next;
    slot.worker.ref();
    slot.worker.postMessage(next.job);
  }

  close() {
    this.closed = true;
    const error = new SearchIndexUnavailableError("Search index closed.");
    for (const waiting of this.pending.splice(0)) waiting.reject(error);
    for (const slot of this.slots) {
      slot.current?.reject(error);
      slot.current = undefined;
      void slot.worker.terminate();
    }
    this.slots.clear();
  }
}
