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

export type TabSource = { url: string; from: "page" | "requested" };

/**
 * The URL "Open as tab"/"Split" loads. The page's own URL when it is a web
 * page; the requested URL while nothing has loaded yet (about:blank). If the
 * page has left http(s) (error page, data:, …) there is no tab: the caller
 * does nothing rather than silently loading something else.
 */
export function tabSourceFor(currentSpec: string, requestedUrl: string): TabSource | null {
  if (isPeekableUrl(currentSpec)) return { url: currentSpec, from: "page" };
  if ((currentSpec === "" || currentSpec === "about:blank") && isPeekableUrl(requestedUrl)) {
    return { url: requestedUrl, from: "requested" };
  }
  return null;
}

export interface PeekKeyContext {
  /** Focus (the event target) is inside the Peek sheet. */
  inPeek: boolean;
  defaultPrevented: boolean;
  /** Target is the sheet's remote browser (the page has focus). */
  remoteTarget: boolean;
  /** This is Gecko's reply after the page saw the key. */
  isReply: boolean;
}

/**
 * Keys belong to Peek only while focus is inside it. When the page in Peek
 * has focus, it sees the key first ("wait" = ask Gecko for the reply event);
 * if it used the key, Peek leaves it alone.
 */
export function peekKeyDecision(
  ctx: PeekKeyContext,
  event: PeekKeyEventLike,
): "ignore" | "wait" | "handle" {
  if (!ctx.inPeek || ctx.defaultPrevented || peekKeyAction(event) === null) {
    return "ignore";
  }
  if (ctx.remoteTarget && !ctx.isReply) return "wait";
  return "handle";
}

/** How long a real Alt+mousedown in the parent vouches for a Peek request. */
export const ALT_CLICK_WINDOW_MS = 1500;

/**
 * Gecko 162 exposes no transient user activation on WindowContext to JS, so
 * the parent trusts its own input instead: a trusted Alt+left mousedown on a
 * content browser, seen by the chrome window, within the last 1.5 s.
 */
export function isRecentAltClick(lastAt: number | null, now: number): boolean {
  return lastAt !== null && now >= lastAt && now - lastAt < ALT_CLICK_WINDOW_MS;
}
