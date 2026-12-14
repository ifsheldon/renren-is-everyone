import { Database } from "bun:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { executeSearch, type SearchJob } from "./search-engine";

if (!parentPort || typeof workerData !== "string")
  throw new Error("Missing search worker configuration");
const port = parentPort;
const db = new Database(workerData, { readonly: true });
db.exec(
  "PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-32000; PRAGMA temp_store=MEMORY;",
);
port.on("message", (job: SearchJob) => {
  try {
    port.postMessage(executeSearch(db, job));
  } catch {
    port.postMessage(null);
  }
});
port.on("close", () => db.close());
