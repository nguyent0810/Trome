// SPDX-License-Identifier: MPL-2.0

/**
 * The browser window that holds this page, for features that read or act on
 * the browser itself (recent tabs, the Inbox). Never "the most recent
 * window": with a private window focused, a normal Home must not show its
 * tabs. Only the installed start page (system principal, parent process)
 * can see its window; the dev server page gets null.
 */

type PrivateBrowsingUtils = {
  isWindowPrivate(win: unknown): boolean;
  isContentWindowPrivate(win: unknown): boolean;
};

type PageGlobal = {
  browsingContext?: { topChromeWindow?: unknown } | null;
  ChromeUtils?: {
    importESModule(url: string): {
      PrivateBrowsingUtils?: PrivateBrowsingUtils;
    };
  };
};

/**
 * `win` when its privacy matches the page's, else null (also when the check
 * fails), so a page never reads across the private-browsing boundary.
 */
export function resolvePageWindow<W>(
  win: W | null,
  pagePrivate: boolean,
  isWindowPrivate: (win: W) => boolean,
): W | null {
  if (!win) return null;
  try {
    return isWindowPrivate(win) === pagePrivate ? win : null;
  } catch {
    return null;
  }
}

/** This page's own browser window, or null when it cannot see it. */
export function pageBrowserWindow<W>(): W | null {
  const page = globalThis as unknown as PageGlobal;
  try {
    const win = (page.browsingContext?.topChromeWindow ?? null) as W | null;
    if (!win || !page.ChromeUtils) return null;
    const { PrivateBrowsingUtils: pbu } = page.ChromeUtils.importESModule(
      "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
    );
    if (!pbu) return null;
    return resolvePageWindow(
      win,
      pbu.isContentWindowPrivate(globalThis),
      (w) => pbu.isWindowPrivate(w),
    );
  } catch {
    return null;
  }
}
