/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Turn OS API results into MCP tool content that does not flood Claude's
// context: text/HTML cut at `maxChars` with a note, screenshots as MCP image
// content, JSON compact. (Fixes floorp-mcp-server issue #2: unbounded HTML.)

export type TextContent = { type: "text"; text: string };
export type ImageContent = { type: "image"; data: string; mimeType: string };
export type Content = TextContent | ImageContent;

export interface ToolResult {
  [key: string]: unknown;
  content: Content[];
  isError?: boolean;
}

export const DEFAULT_MAX_CHARS = 20_000;

/** Cut `text` to `maxChars` and say how to read the rest. */
export function truncate(text: string, maxChars = DEFAULT_MAX_CHARS): string {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const rest = text.length - maxChars;
  return `${
    text.slice(0, maxChars)
  }\n\n[truncated: ${rest} more characters of ${text.length}. Pass a larger maxChars, a narrower selector, or what:"text" with mode:"visible".]`;
}

export function text(value: string, maxChars = DEFAULT_MAX_CHARS): ToolResult {
  return { content: [{ type: "text", text: truncate(value, maxChars) }] };
}

/** Compact JSON (no indentation), truncated. */
export function json(value: unknown, maxChars = DEFAULT_MAX_CHARS): ToolResult {
  const s = value === undefined ? "null" : JSON.stringify(value);
  return text(s ?? "null", maxChars);
}

export function error(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

const DATA_URL_RE = /^data:([\w/+.-]+);base64,/;

/** Sniff PNG/JPEG/WebP/GIF from base64 magic bytes. */
function sniffMime(b64: string): string {
  if (b64.startsWith("iVBOR")) return "image/png";
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("UklGR")) return "image/webp";
  if (b64.startsWith("R0lGOD")) return "image/gif";
  return "image/png";
}

/** Screenshot string (data URL or bare base64) → MCP image content. */
export function toImage(data: string): ImageContent {
  const m = data.match(DATA_URL_RE);
  if (m) {
    return { type: "image", data: data.slice(m[0].length), mimeType: m[1] };
  }
  return { type: "image", data, mimeType: sniffMime(data) };
}

export function image(
  data: string | null | undefined,
  note?: string,
): ToolResult {
  if (!data) {
    return error(
      "Trome returned no image (the tab may be unloaded or the element not found).",
    );
  }
  const content: Content[] = [toImage(data)];
  if (note) content.push({ type: "text", text: note });
  return { content };
}
