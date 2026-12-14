export interface SnippetSegment {
  start: number;
  text: string;
  match: boolean;
}

/**
 * Split FTS5 snippet text marked with `【...】` spans into plain and highlighted segments
 * without using HTML injection (`dangerouslySetInnerHTML`).
 */
export function splitQuoteSnippet(snippet: string): SnippetSegment[] {
  if (!snippet) {
    return [];
  }

  const segments: SnippetSegment[] = [];
  let cursor = 0;

  while (cursor < snippet.length) {
    const open = snippet.indexOf("【", cursor);
    if (open === -1) {
      segments.push({
        start: cursor,
        text: snippet.slice(cursor),
        match: false,
      });
      break;
    }

    const close = snippet.indexOf("】", open + 1);
    if (close === -1) {
      segments.push({
        start: cursor,
        text: snippet.slice(cursor),
        match: false,
      });
      break;
    }

    if (open > cursor) {
      segments.push({
        start: cursor,
        text: snippet.slice(cursor, open),
        match: false,
      });
    }

    const inner = snippet.slice(open + 1, close);
    if (inner.length > 0) {
      segments.push({ start: open + 1, text: inner, match: true });
    }

    cursor = close + 1;
  }

  return segments;
}
