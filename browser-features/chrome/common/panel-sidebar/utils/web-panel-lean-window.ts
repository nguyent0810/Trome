/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * No preloaded New Tab page in an embedded web panel window.
 *
 * Each web panel is a browser.xhtml embedded in the sidebar, and Firefox
 * treats it as one more browser window: an idle task after its startup, and
 * every tab it opens (a container panel replaces its first tab), preload
 * about:newtab into its tabbrowser so Ctrl+T is instant. A panel never opens
 * a new tab, so each preload is a whole New Tab page (about 2 MB in the
 * parent process) for nothing; past three it is even taken from the main
 * window. NewTabPagePreloading has no per-window switch, so the panel window
 * hands back any preload as soon as it appears, through the module's own
 * removePreloadedBrowser, which also keeps its count right.
 */

type PreloadingLike = { removePreloadedBrowser(win: Window): void };

export type PreloadWindow = Window & {
  gBrowser?: { preloadedBrowser?: unknown; tabpanels?: Element | null } | null;
};

function loadedPreloading(): PreloadingLike | null {
  try {
    return (ChromeUtils.importESModule(
      "moz-src:///browser/components/tabbrowser/NewTabPagePreloading.sys.mjs",
    ) as { NewTabPagePreloading: PreloadingLike }).NewTabPagePreloading;
  } catch {
    return null;
  }
}

/**
 * Drop New Tab preloads from `win` for as long as it lives. A preload adds
 * its browser to the tabbrowser's panels, which this watches; the page has
 * not been parsed yet when it is removed. Returns a disposer.
 */
export function dropNewTabPreloads(
  win: PreloadWindow,
  preloading: () => PreloadingLike | null = loadedPreloading,
): () => void {
  const panels = win.gBrowser?.tabpanels;
  if (!panels) return () => {};
  const drop = () => {
    if (win.gBrowser?.preloadedBrowser) {
      preloading()?.removePreloadedBrowser(win);
    }
  };
  const observer = new win.MutationObserver(drop);
  observer.observe(panels, { childList: true });
  drop();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
  };
  win.addEventListener("unload", dispose, { once: true });
  return dispose;
}
