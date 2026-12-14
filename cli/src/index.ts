#!/usr/bin/env node
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";
import packageJson from "../package.json" with { type: "json" };
import { formatBytes } from "./cache.js";
import {
  fetchSubtitleByEntry,
  findCatalogEntry,
  searchCatalogParquet,
} from "./catalog.js";
import { ensureCatalogParquet, ensureFtsSqlite } from "./download.js";
import { searchQuotesSqlite } from "./fts.js";
import { normalizeForSearch } from "./normalize.js";
import {
  activateSnapshot,
  cleanSnapshot,
  getSnapshotStatus,
  resolveSnapshot,
} from "./snapshot.js";

interface GlobalOptions {
  repo?: string;
  revision?: string;
  cacheDir?: string;
  yes: boolean;
  allowDownload: boolean;
  offline: boolean;
  json: boolean;
}

function parseIntOpt(
  value: string,
  name: string,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const parsed = Number(value);
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed > max ||
    (name !== "season" && name !== "episode" && parsed === 0)
  ) {
    throw new Error(`Invalid integer for --${name}: ${value}`);
  }
  return parsed;
}

function nonEmpty(value: string, name: string) {
  if (!value.trim()) throw new Error(`Expected a nonempty ${name}`);
  return value;
}

function filter(value: string | undefined, name: string, valid: RegExp) {
  if (value === undefined) return;
  const normalized = value.trim().toLowerCase();
  if (!valid.test(normalized)) throw new Error(`Invalid --${name}`);
  return normalized;
}

function subtitleKey(raw: string) {
  const key = raw.trim();
  if (/^[a-f0-9]{8,64}$/.test(key)) return key;
  if (
    !key.includes("/") ||
    key.includes("\\") ||
    path.win32.isAbsolute(key) ||
    key
      .split("/")
      .some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new Error(
      "Expected a subtitle ID, SHA-256 prefix of 8 to 64 hex digits, or relative archive path",
    );
  }
  return key;
}

const program = new Command();

program
  .name("renren-sub-search")
  .description(
    "Search & fetch RenRen is Everyone subtitles from Hugging Face Parquet/FTS5 indexes",
  )
  .version(packageJson.version)
  .option(
    "--repo <owner/name>",
    "Hugging Face dataset repo (default: renren-archive/renren-subtitles)",
  )
  .option("--revision <rev>", "Hugging Face git revision (defaults to main)")
  .option(
    "--cache-dir <path>",
    "Override cache directory (default folder name: renren-sub-search)",
  )
  .option(
    "-y, --yes",
    "Explicitly allow remote downloads or cache deletion without interactive prompt",
    false,
  )
  .option(
    "--allow-download",
    "Allow remote downloads without prompting, excluding cache cleanup",
    false,
  )
  .option(
    "--offline",
    "Never perform network requests; use local renren-sub-search cache only",
    false,
  )
  .option("--json", "Output machine-readable JSON", false)
  .hook("preAction", () => {
    const { cacheDir } = program.opts<GlobalOptions>();
    if (cacheDir !== undefined) nonEmpty(cacheDir, "--cache-dir");
  });

program
  .command("search")
  .description(
    "Search subtitle metadata catalog by title, season/episode, or language",
  )
  .argument(
    "[query]",
    "Movie/show title or keywords (Chinese Simplified/Traditional or English)",
  )
  .option(
    "--category <cat>",
    "Filter category (tv, movies, animation, documentaries, variety, courses, other)",
  )
  .option("--year <year>", "Filter release/premiere year")
  .option("--season <season>", "Filter season number")
  .option("--episode <episode>", "Filter episode number")
  .option("--lang <lang>", "Filter language tag (e.g. zh, en, zh-en, de, fr)")
  .option("--script <script>", "Filter Chinese script (chs, cht, both, none)")
  .option("--tmdb-id <id>", "Filter TMDB numeric ID")
  .option("--limit <n>", "Max results to return (max 100)", "20")
  .option("--refresh", "Force refresh cached catalog.parquet", false)
  .action(
    async (
      query: string | undefined,
      cmdOpts: {
        category?: string;
        year?: string;
        season?: string;
        episode?: string;
        lang?: string;
        script?: string;
        tmdbId?: string;
        limit: string;
        refresh: boolean;
      },
    ) => {
      const globals = program.opts<GlobalOptions>();
      if (globals.offline && cmdOpts.refresh)
        throw new Error("--refresh requires online mode");
      if (query !== undefined)
        nonEmpty(normalizeForSearch(query), "search query");
      const filters = {
        category: filter(
          cmdOpts.category,
          "category",
          /^(tv|movies|animation|documentaries|variety|courses|other|_unidentified_md5)$/,
        ),
        year:
          cmdOpts.year === undefined
            ? undefined
            : parseIntOpt(cmdOpts.year, "year"),
        season:
          cmdOpts.season === undefined
            ? undefined
            : parseIntOpt(cmdOpts.season, "season"),
        episode:
          cmdOpts.episode === undefined
            ? undefined
            : parseIntOpt(cmdOpts.episode, "episode"),
        lang: filter(cmdOpts.lang, "lang", /^[a-z]+(?:-[a-z]+)*$/),
        script: filter(cmdOpts.script, "script", /^(chs|cht|both|none)$/),
        tmdbId:
          cmdOpts.tmdbId === undefined
            ? undefined
            : parseIntOpt(cmdOpts.tmdbId, "tmdb-id"),
      };
      if (
        query === undefined &&
        Object.values(filters).every((value) => value === undefined)
      ) {
        throw new Error("Provide a title or at least one metadata filter");
      }
      const limit = parseIntOpt(cmdOpts.limit, "limit", 100);
      const ctx = await resolveSnapshot(
        globals,
        cmdOpts.refresh ? "refresh" : "use",
      );
      const catalogPath = await ensureCatalogParquet(ctx);
      const results = await searchCatalogParquet(catalogPath, {
        query,
        ...filters,
        limit,
      });
      await activateSnapshot(ctx);

      if (globals.json) {
        process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
        return;
      }

      if (results.length === 0) {
        process.stdout.write("No matching subtitles found.\n");
        return;
      }

      for (const r of results) {
        const se =
          r.season !== null || r.episode !== null
            ? ` S${String(r.season ?? 0).padStart(2, "0")}${r.episode !== null ? `E${String(r.episode).padStart(2, "0")}` : ""}`
            : "";
        const title = r.title_zh ? `${r.title_zh} (${r.title_en})` : r.title_en;
        process.stdout.write(
          `[${r.id}] ${r.category} | ${title}${se} | ${r.lang}/${r.zh_script} ${r.ext} (${formatBytes(r.size_bytes)})\n  path: ${r.path}\n`,
        );
      }
    },
  );

program
  .command("quote")
  .description(
    "Search dialogue lines across the deduplicated subtitle FTS5 index",
  )
  .argument("<phrase>", "Dialogue quote or phrase to search")
  .option("--limit <n>", "Max works to return (max 25)", "10")
  .action(async (phrase: string, cmdOpts: { limit: string }) => {
    const globals = program.opts<GlobalOptions>();
    nonEmpty(phrase, "quote");
    const limit = parseIntOpt(cmdOpts.limit, "limit", 25);
    const ctx = await resolveSnapshot(globals);
    const dbPath = await ensureFtsSqlite(ctx);
    const matches = await searchQuotesSqlite(dbPath, phrase, limit);
    await activateSnapshot(ctx);

    if (globals.json) {
      process.stdout.write(`${JSON.stringify(matches, null, 2)}\n`);
      return;
    }

    if (matches.length === 0) {
      process.stdout.write("No matching dialogue quotes found.\n");
      return;
    }

    for (const m of matches) {
      const se =
        m.season !== null || m.episode !== null
          ? ` S${String(m.season ?? 0).padStart(2, "0")}${m.episode !== null ? `E${String(m.episode).padStart(2, "0")}` : ""}`
          : "";
      const title = m.title_zh ? `${m.title_zh} (${m.title_en})` : m.title_en;
      process.stdout.write(
        `${m.category} | ${title}${se}${m.year ? ` [${m.year}]` : ""}\n  quote: ${m.snippet}\n`,
      );
      for (const f of m.files.slice(0, 3)) {
        process.stdout.write(
          `  -> [${f.id}] ${f.lang}/${f.zh_script} ${f.ext} (${f.line_count} lines) | ${f.path}\n`,
        );
      }
    }
  });

program
  .command("fetch")
  .description(
    "Fetch a single subtitle file by catalog id, sha256 prefix, or path",
  )
  .argument(
    "<idOrPath>",
    "Catalog id, sha256 prefix (>=8 chars), or relative path",
  )
  .option("-o, --output <file>", "Write output to file path instead of stdout")
  .action(async (idOrPath: string, cmdOpts: { output?: string }) => {
    const globals = program.opts<GlobalOptions>();
    const key = subtitleKey(idOrPath);
    if (cmdOpts.output !== undefined) nonEmpty(cmdOpts.output, "--output");
    const ctx = await resolveSnapshot(globals);
    const catalogPath = await ensureCatalogParquet(ctx);
    const entry = await findCatalogEntry(catalogPath, key);

    if (!entry) {
      throw new Error(`Subtitle entry not found in catalog: ${idOrPath}`);
    }

    const fetched = await fetchSubtitleByEntry(entry, ctx);
    await activateSnapshot(ctx);
    const payload = fetched.isBinary
      ? fetched.binaryBytes
      : fetched.textContent;
    if (cmdOpts.output) {
      const outPath = path.resolve(cmdOpts.output);
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await fs.writeFile(outPath, payload, {
        flag:
          constants.O_WRONLY |
          constants.O_CREAT |
          constants.O_TRUNC |
          constants.O_NOFOLLOW,
      });
      if (globals.json) {
        process.stdout.write(
          `${JSON.stringify({ id: entry.id, path: entry.path, output: outPath }, null, 2)}\n`,
        );
      } else {
        process.stderr.write(`Saved ${entry.path} -> ${outPath}\n`);
      }
      return;
    }

    if (globals.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            entry,
            is_binary: fetched.isBinary,
            content: fetched.textContent,
          },
          null,
          2,
        )}\n`,
      );
      return;
    }

    process.stdout.write(payload);
  });

program
  .command("pull")
  .description(
    "Explicitly inspect or pre-download indexes into the renren-sub-search cache",
  )
  .option("--catalog", "Download or refresh catalog.parquet", false)
  .option("--fts", "Download and decompress dialogue_fts.sqlite.zst", false)
  .option(
    "--status",
    "Show local renren-sub-search cache path and file sizes",
    false,
  )
  .action(
    async (cmdOpts: { catalog: boolean; fts: boolean; status: boolean }) => {
      const globals = program.opts<GlobalOptions>();
      const ctx = await resolveSnapshot(
        globals,
        cmdOpts.catalog || cmdOpts.fts ? "refresh" : "inspect",
      );

      const downloaded: string[] = [];
      const reused: string[] = [];
      // Online pull forces each requested download. Offline pull validates and reuses local files.
      const ready = ctx.refresh ? downloaded : reused;
      if (cmdOpts.catalog) ready.push(await ensureCatalogParquet(ctx));
      if (cmdOpts.fts) ready.push(await ensureFtsSqlite(ctx));
      await activateSnapshot(ctx);
      const status = await getSnapshotStatus(ctx);

      if (globals.json) {
        process.stdout.write(
          `${JSON.stringify({ status, downloaded, reused }, null, 2)}\n`,
        );
        return;
      }
      for (const p of downloaded) process.stdout.write(`Downloaded: ${p}\n`);
      for (const p of reused) process.stdout.write(`Reused: ${p}\n`);
      if (cmdOpts.status || ready.length === 0) {
        process.stdout.write(`Source: ${JSON.stringify(status.source)}\n`);
        process.stdout.write(`Verification: ${status.verification}\n`);
        process.stdout.write(`Cache dir: ${status.cacheDir}\n`);
        for (const file of status.files) {
          process.stdout.write(
            `  - ${file.name}: ${formatBytes(file.sizeBytes)}\n`,
          );
        }
        process.stdout.write(`Total: ${formatBytes(status.totalBytes)}\n`);
      }
    },
  );

program
  .command("clean")
  .description(
    "Delete cached index files in the renren-sub-search cache directory",
  )
  .option("--catalog", "Only delete catalog.parquet", false)
  .option(
    "--fts",
    "Only delete the cached FTS index and its download files",
    false,
  )
  .action(async (cmdOpts: { catalog: boolean; fts: boolean }) => {
    const globals = program.opts<GlobalOptions>();
    if (cmdOpts.catalog && cmdOpts.fts)
      throw new Error(
        "Choose one cleanup filter or omit both to clean the selected snapshot",
      );
    const ctx = await resolveSnapshot(globals, "inspect");
    const res = await cleanSnapshot(ctx, {
      catalogOnly: cmdOpts.catalog,
      ftsOnly: cmdOpts.fts,
      yes: globals.yes,
    });

    if (globals.json) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return;
    }

    if (res.cancelled) {
      process.stdout.write("Cache cleanup cancelled.\n");
      return;
    }

    if (res.removedFiles.length === 0) {
      process.stdout.write(
        `No matching cache files found in ${res.cacheDir}\n`,
      );
      return;
    }

    process.stdout.write(
      `Removed ${res.removedFiles.length} file(s), freed ${formatBytes(res.freedBytes)} from ${res.cacheDir}${res.removedDir ? " (removed empty directory)" : ""}.\n`,
    );
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
