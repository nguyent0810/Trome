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

// Claude image limits (https://platform.claude.com/docs/en/build-with-claude/vision,
// read 2027-01-01): "The maximum dimensions for each image are 8000x8000 px";
// max size per image 10 MB base64 on the Claude API, 5 MB base64 on Amazon
// Bedrock. Use the stricter 5 MB so screenshots work everywhere.
export const MAX_IMAGE_EDGE = 8000;
export const MAX_IMAGE_BASE64 = 5 * 1024 * 1024;

function decodeHead(b64: string, bytes: number): Uint8Array {
  const chunk = b64.slice(0, Math.ceil(bytes / 3) * 4).replace(/=+$/, "");
  const bin = atob(chunk.slice(0, chunk.length - (chunk.length % 4)));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Pixel size of a base64 PNG/JPEG, or null when unknown. */
export function imageSize(
  img: ImageContent,
): { width: number; height: number } | null {
  try {
    if (img.mimeType === "image/png") {
      const b = decodeHead(img.data, 24);
      const v = new DataView(b.buffer);
      return { width: v.getUint32(16), height: v.getUint32(20) };
    }
    if (img.mimeType === "image/jpeg") {
      const b = decodeHead(
        img.data,
        Math.min(img.data.length, 512 * 1024) * 3 / 4,
      );
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1];
        const len = (b[i + 2] << 8) | b[i + 3];
        if (
          marker >= 0xc0 && marker <= 0xcf &&
          ![0xc4, 0xc8, 0xcc].includes(marker)
        ) {
          return {
            height: (b[i + 5] << 8) | b[i + 6],
            width: (b[i + 7] << 8) | b[i + 8],
          };
        }
        i += 2 + len;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Why Claude would refuse this image, or null when it fits. */
export function imageTooLarge(img: ImageContent): string | null {
  const size = imageSize(img);
  const mb = (img.data.length / 1024 / 1024).toFixed(1);
  if (size && (size.width > MAX_IMAGE_EDGE || size.height > MAX_IMAGE_EDGE)) {
    return `Screenshot is ${size.width}x${size.height} px; Claude accepts at most ${MAX_IMAGE_EDGE} px per side.`;
  }
  if (img.data.length > MAX_IMAGE_BASE64) {
    return `Screenshot is ${mb} MB (base64); the limit used here is 5 MB.`;
  }
  return null;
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
  const img = toImage(data);
  const tooLarge = imageTooLarge(img);
  if (tooLarge) {
    return error(
      `${tooLarge} Take kind "viewport", an "element" shot, or kind "region" with a rect (e.g. {x:0, y:0, width:1280, height:4000}) in slices instead of "full".`,
    );
  }
  const content: Content[] = [img];
  if (note) content.push({ type: "text", text: note });
  return { content };
}
