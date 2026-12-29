// SPDX-License-Identifier: MPL-2.0

import type { PeekKeyAction, PeekKeyEventLike } from "./types.ts";

/** Peek has its own on/off switch; off means links open as tabs again. */
export const PEEK_ENABLED_PREF = "trome.peek.enabled";

/**
 * Only web pages can be peeked. chrome:, file:, about:, javascript:, data:
 * and view-source: are refused so a web page can never open privileged or
 * local content in the sheet.
 */
export function isPeekableUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    parsed.hostname.length > 0;
}

/** Esc closes; Ctrl+Enter (Cmd+Enter on macOS) opens as a tab. */
export function peekKeyAction(event: PeekKeyEventLike): PeekKeyAction {
  if (event.altKey || event.shiftKey) return null;
  if (event.key === "Escape" && !event.ctrlKey && !event.metaKey) {
    return "close";
  }
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    return "open-tab";
  }
  return null;
}
