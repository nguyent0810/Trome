// SPDX-License-Identifier: MPL-2.0

/**
 * Decisions for the NRPeekLink actor pair (Trome Peek, Alt+Click), kept pure
 * so they are tested without real clicks.
 */

export const PEEK_ENABLED_PREF = "trome.peek.enabled";

export function isWebUrl(href: string): boolean {
  try {
    const url = new URL(href);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0;
  } catch {
    return false;
  }
}

/** What the child knows about a click once the page's handlers have run. */
export interface PeekClickFacts {
  enabled: boolean;
  isTrusted: boolean;
  /** The page (or another handler) already handled the click. */
  defaultPrevented: boolean;
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  href: string | null;
  /** `<a download>`: the user asked to save, not to view. */
  hasDownload: boolean;
  /** Sandboxed frame without `allow-popups`. */
  sandboxBlocksPopups: boolean;
}

/** Take only a plain, trusted Alt+left click the page left alone. */
export function shouldPeekClick(f: PeekClickFacts): boolean {
  return f.enabled && f.isTrusted && !f.defaultPrevented && f.button === 0 &&
    f.altKey && !f.ctrlKey && !f.metaKey && !f.shiftKey &&
    !f.hasDownload && !f.sandboxBlocksPopups &&
    f.href !== null && isWebUrl(f.href);
}

/** What the parent knows about a "Peek:Open" message. */
export interface PeekRequestFacts {
  href: unknown;
  /** Sent from the selected tab's browser or from the Peek sheet itself. */
  fromActiveBrowser: boolean;
  /** The sending document has a transient user activation. */
  hasUserActivation: boolean;
}

/** The URL to open, or null to ignore the message (no fallback). */
export function acceptPeekRequest(f: PeekRequestFacts): string | null {
  if (typeof f.href !== "string" || !isWebUrl(f.href)) return null;
  if (!f.fromActiveBrowser || !f.hasUserActivation) return null;
  return f.href;
}
