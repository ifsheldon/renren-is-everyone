import { NextResponse } from "next/server";
import {
  checkRateLimit,
  getClientIp,
  tryAcquireFtsSlot,
} from "@/lib/rate-limit";
import {
  readSubtitlePaginated,
  SearchIndexUnavailableError,
  SearchValidationError,
  type SubtitlePageResult,
  searchMetadata,
  searchQuotes,
} from "@/lib/search";

const MAX_MCP_BODY_BYTES = 32 * 1024;
const MAX_PREVIEW_BYTES = 100 * 1024;
const MCP_PROTOCOL_VERSION = "2025-03-26";

type JsonRpcId = string | number | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Enforce the byte limit as chunks arrive, including requests without Content-Length. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_MCP_BODY_BYTES) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return "";
  const bytes = new Uint8Array(MAX_MCP_BODY_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > bytes.length) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    bytes.subarray(0, size),
  );
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  status = 200,
): NextResponse {
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id,
      error: { code, message },
    },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

function jsonRpcResult(id: JsonRpcId, result: unknown): NextResponse {
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id,
      result,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

/** Count JSON escaping and both MCP representations against the wire budget. */
function subtitleResult(id: JsonRpcId, page: SubtitlePageResult): NextResponse {
  const preview = { ...page };
  while (true) {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(preview) }],
        structuredContent: preview,
      },
    });
    if (Buffer.byteLength(body) <= MAX_PREVIEW_BYTES) {
      return new NextResponse(body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      });
    }
    if (!preview.content) {
      return jsonRpcError(
        id,
        -32602,
        "Subtitle response metadata is too large",
      );
    }
    preview.truncatedByBytes = true;
    // Keep complete lines so the next offset resumes without losing text.
    if (preview.returnedLines > 1) {
      preview.returnedLines = Math.floor(preview.returnedLines / 2);
      preview.content = preview.content
        .split("\n", preview.returnedLines)
        .join("\n");
      preview.hasMore = true;
    } else {
      const chars = Array.from(preview.content);
      preview.content = chars.slice(0, Math.floor(chars.length / 2)).join("");
      preview.note = "Line truncated. Download the subtitle for the full text.";
    }
  }
}

function getOptionalString(
  obj: Record<string, unknown>,
  key: string,
): string | undefined {
  const val = obj[key];
  if (val === undefined) return undefined;
  if (typeof val !== "string" || !val.trim()) {
    throw new SearchValidationError(`Expected a non-empty string for ${key}`);
  }
  return val;
}

function getOptionalNumber(
  obj: Record<string, unknown>,
  key: string,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): number | undefined {
  const val = obj[key];
  if (val === undefined) return undefined;
  if (
    typeof val !== "number" ||
    !Number.isSafeInteger(val) ||
    val < min ||
    val > max
  ) {
    throw new SearchValidationError(`Invalid integer for ${key}`);
  }
  return val;
}

const TOOL_DEFINITIONS = [
  {
    name: "search_subtitles",
    description:
      "Search the subtitle catalog by Chinese/English title, category, year, season, episode, language, or Chinese script (limit <= 20).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Movie/show title or keywords" },
        category: {
          type: "string",
          description:
            "tv, movies, animation, documentaries, variety, courses, other",
        },
        year: { type: "integer" },
        season: { type: "integer" },
        episode: { type: "integer" },
        lang: { type: "string", description: "e.g. zh-en, zh, en, de, fr" },
        script: { type: "string", description: "chs, cht, both, or none" },
        limit: { type: "integer", minimum: 1, maximum: 20 },
      },
      required: ["query"],
    },
  },
  {
    name: "search_quotes",
    description:
      "Reverse-lookup works from dialogue quotes (Chinese >= 3 chars or English phrases, limit <= 10).",
    inputSchema: {
      type: "object",
      properties: {
        phrase: {
          type: "string",
          description: "Dialogue line or quote (>= 3 chars)",
        },
        limit: { type: "integer", minimum: 1, maximum: 10 },
      },
      required: ["phrase"],
    },
  },
  {
    name: "get_subtitle",
    description:
      "Read a paginated text slice of a subtitle file by catalog id or relative path (max 200 lines / 100 KB; binary .sup files return download URL only).",
    inputSchema: {
      type: "object",
      properties: {
        path_or_id: {
          type: "string",
          description: "Catalog file id or relative path",
        },
        offset_line: { type: "integer", minimum: 0 },
        max_lines: { type: "integer", minimum: 1, maximum: 200 },
      },
      required: ["path_or_id"],
    },
  },
];

/** Only canonical HTTP origins in the operator's list may use browser access. */
function isAllowedOrigin(value: string | null): boolean {
  if (value === null) return true;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    value !== url.origin
  )
    return false;
  return (process.env.MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .some((origin) => origin.trim() === url.origin);
}

/**
 * Public Stateless Streamable HTTP MCP endpoint (`POST /api/mcp`).
 * No API key required; protected by body size cap, CF-Connecting-IP rate limiting,
 * FTS5 concurrency semaphore, and paginated output limits.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAllowedOrigin(request.headers.get("origin"))) {
    return new NextResponse(null, {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const clientIp = getClientIp(request.headers);
  const rl = checkRateLimit(clientIp, "mcp");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "MCP rate limit exceeded" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.retryAfterSeconds),
          "Cache-Control": "no-store",
        },
      },
    );
  }

  let rawBody: string | null;
  try {
    rawBody = await readBody(request);
  } catch {
    return jsonRpcError(null, -32700, "Failed to read request body", 400);
  }

  if (rawBody === null) {
    return jsonRpcError(null, -32600, "Request body exceeds 32 KB limit", 413);
  }

  let rpc: unknown;
  try {
    rpc = JSON.parse(rawBody);
  } catch {
    return jsonRpcError(null, -32700, "Invalid JSON-RPC payload", 400);
  }

  if (
    !isRecord(rpc) ||
    rpc.jsonrpc !== "2.0" ||
    typeof rpc.method !== "string" ||
    (rpc.id != null && typeof rpc.id !== "string" && typeof rpc.id !== "number")
  ) {
    return jsonRpcError(null, -32600, "Invalid JSON-RPC 2.0 request", 400);
  }
  if (!Object.hasOwn(rpc, "id")) {
    return new NextResponse(null, {
      status: 202,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const rpcId = rpc.id ?? null;

  if (rpc.method === "initialize") {
    return jsonRpcResult(rpcId, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: {
        name: "renren-subtitles-mcp",
        version: "0.1.0",
      },
    });
  }

  if (rpc.method === "ping") {
    return jsonRpcResult(rpcId, {});
  }

  if (rpc.method === "tools/list") {
    return jsonRpcResult(rpcId, { tools: TOOL_DEFINITIONS });
  }

  if (rpc.method === "tools/call") {
    const params = rpc.params;
    if (
      !isRecord(params) ||
      typeof params.name !== "string" ||
      !isRecord(params.arguments)
    ) {
      return jsonRpcError(
        rpcId,
        -32602,
        "Expected a tool name and arguments object",
      );
    }
    const toolName = params.name;
    const args = params.arguments;

    try {
      if (toolName === "search_subtitles") {
        const query = getOptionalString(args, "query");
        if (!query)
          return jsonRpcError(
            rpcId,
            -32602,
            "Missing required argument: query",
          );
        const results = await searchMetadata({
          q: query,
          category: getOptionalString(args, "category"),
          year: getOptionalNumber(args, "year"),
          season: getOptionalNumber(args, "season"),
          episode: getOptionalNumber(args, "episode"),
          lang: getOptionalString(args, "lang"),
          script: getOptionalString(args, "script"),
          limit: getOptionalNumber(args, "limit", 1, 20),
        });
        return jsonRpcResult(rpcId, {
          content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
          structuredContent: { results },
        });
      }

      if (toolName === "search_quotes") {
        const phrase = getOptionalString(args, "phrase");
        if (!phrase) {
          return jsonRpcError(
            rpcId,
            -32602,
            "Missing required argument: phrase",
          );
        }
        const releaseSlot = tryAcquireFtsSlot();
        if (!releaseSlot) {
          return NextResponse.json(
            {
              jsonrpc: "2.0",
              id: rpcId,
              error: {
                code: -32000,
                message: "Quote search busy; please retry shortly.",
              },
            },
            {
              status: 503,
              headers: { "Retry-After": "2", "Cache-Control": "no-store" },
            },
          );
        }
        try {
          const results = await searchQuotes(
            phrase,
            getOptionalNumber(args, "limit", 1, 10),
          );
          return jsonRpcResult(rpcId, {
            content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
            structuredContent: { results },
          });
        } finally {
          releaseSlot();
        }
      }

      if (toolName === "get_subtitle") {
        const pathOrId = getOptionalString(args, "path_or_id");
        if (!pathOrId) {
          return jsonRpcError(
            rpcId,
            -32602,
            "Missing required argument: path_or_id",
          );
        }
        const page = await readSubtitlePaginated(
          pathOrId,
          getOptionalNumber(args, "offset_line") ?? 0,
          getOptionalNumber(args, "max_lines", 1, 200) ?? 200,
        );
        if (!page) {
          return jsonRpcResult(rpcId, {
            isError: true,
            content: [
              { type: "text", text: `Subtitle not found: ${pathOrId}` },
            ],
          });
        }
        return subtitleResult(rpcId, page);
      }

      return jsonRpcError(rpcId, -32601, `Unknown tool: ${toolName}`);
    } catch (err) {
      if (err instanceof SearchValidationError) {
        return jsonRpcError(rpcId, -32602, err.message);
      }
      if (err instanceof SearchIndexUnavailableError) {
        return jsonRpcResult(rpcId, {
          isError: true,
          content: [{ type: "text", text: err.message }],
        });
      }
      console.error("MCP tool call error:", err);
      return jsonRpcError(rpcId, -32603, "Internal MCP execution error");
    }
  }

  return jsonRpcError(rpcId, -32601, `Method not found: ${rpc.method}`);
}
