/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * GET /browser/wait: long-poll until something happens in the browser.
 *
 * MCP cannot push notifications into Claude, so Claude waits actively:
 *   event=load            next top-level load finishes (instanceId, or any tab)
 *   event=url             the URL matches `pattern` (now or after a change)
 *   event=element         `selector` is in the page (instanceId required)
 *   event=dialog          an alert/confirm/prompt opens (open one counts)
 *   event=download-complete  a download succeeds (`pattern` filters URL/path)
 *   event=unread-change   a social app's unread count changes; fired by the
 *                         Trome namespace as the observer topic
 *                         UNREAD_CHANGED_TOPIC, data = JSON string
 *
 * Returns `{ matched: true, event }` or `{ matched: false }` at the timeout
 * (default 30 s, at most 120 s). Nothing runs between waits: each wait adds
 * its listener and removes it when it settles.
 */

import { PROGRESS_LISTENERS } from "../../os-apis/web/shared/ProgressListeners.sys.mts";
import type { CancelSignal } from "../http/types.ts";
import { UNREAD_CHANGED_TOPIC } from "../trome/defines.ts";

const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs",
);

/** Observer topic the Trome namespace notifies; `data` is a JSON string. */
export { UNREAD_CHANGED_TOPIC };

export const WAIT_EVENTS = [
  "load",
  "url",
  "element",
  "dialog",
  "download-complete",
  "unread-change",
] as const;
export type WaitEvent = typeof WAIT_EVENTS[number];

export const DEFAULT_WAIT_MS = 30_000;
export const MAX_WAIT_MS = 120_000;

export interface WaitRequest {
  event: WaitEvent;
  instanceId?: string;
  pattern?: string;
  selector?: string;
  timeoutMs: number;
}

export interface WaitResult {
  matched: boolean;
  /** The client closed the connection before anything happened. */
  aborted?: boolean;
  event?: Record<string, unknown>;
}

/** At most this many waits at once; more get 429. */
export const MAX_CONCURRENT_WAITS = 16;
let activeWaits = 0;

export function activeWaitCount(): number {
  return activeWaits;
}

/** Thrown when MAX_CONCURRENT_WAITS waits are already running. */
export class TooManyWaitsError extends Error {
  constructor() {
    super(`Too many concurrent waits (max ${MAX_CONCURRENT_WAITS})`);
    this.name = "TooManyWaitsError";
  }
}

/** Validate query parameters; an error string for a 400. */
export function parseWaitRequest(
  params: URLSearchParams,
): WaitRequest | { error: string } {
  const event = params.get("event") ?? "";
  if (!(WAIT_EVENTS as readonly string[]).includes(event)) {
    return { error: `event must be one of: ${WAIT_EVENTS.join(", ")}` };
  }
  const instanceId = params.get("instanceId") || undefined;
  const pattern = params.get("pattern") || undefined;
  const selector = params.get("selector") || undefined;
  const rawTimeout = params.get("timeoutMs");
  let timeoutMs = DEFAULT_WAIT_MS;
  if (rawTimeout !== null && rawTimeout !== "") {
    const n = Number(rawTimeout);
    if (!Number.isFinite(n) || n < 0) {
      return { error: "timeoutMs must be a non-negative number" };
    }
    timeoutMs = Math.min(Math.floor(n), MAX_WAIT_MS);
  }
  if (event === "url" && !pattern) return { error: "pattern required" };
  if (pattern && event === "url") {
    try {
      urlMatcher(pattern);
    } catch {
      return { error: "invalid pattern" };
    }
  }
  if (event === "element" && (!instanceId || !selector)) {
    return { error: "instanceId and selector required" };
  }
  return {
    event: event as WaitEvent,
    instanceId,
    pattern,
    selector,
    timeoutMs,
  };
}

/**
 * Pattern to predicate: "/re/flags" is a regular expression, a pattern with
 * "*" is a glob over the whole URL, anything else is a substring.
 */
export function urlMatcher(pattern: string): (url: string) => boolean {
  const re = /^\/(.+)\/([a-z]*)$/.exec(pattern);
  if (re) {
    const regex = new RegExp(re[1], re[2]);
    return (url) => regex.test(url);
  }
  if (pattern.includes("*")) {
    const escaped = pattern.split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    const regex = new RegExp(`^${escaped}$`);
    return (url) => regex.test(url);
  }
  return (url) => url.includes(pattern);
}

/** What the wait needs from the tab service. */
export interface WaitDeps {
  getBrowser(instanceId: string): XULBrowserElement | null;
  waitForElement(
    instanceId: string,
    selector: string,
    timeoutMs: number,
  ): Promise<boolean | null>;
}

type Settle = (event: Record<string, unknown>) => void;
type Cleanup = () => void;

/** Resolve on the first `settle`, or `{matched:false}` after `timeoutMs`. */
function race(
  timeoutMs: number,
  subscribe: (settle: Settle) => Cleanup,
  signal?: CancelSignal,
): Promise<WaitResult> {
  return new Promise((resolve) => {
    let done = false;
    let cleanup: Cleanup = () => {};
    let unAbort: () => void = () => {};
    const finish = (result: WaitResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unAbort();
      try {
        cleanup();
      } catch {
        // Listener already gone with its window.
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish({ matched: false }), timeoutMs);
    // The client hung up: stop now and drop the listeners.
    if (signal) {
      unAbort = signal.onAbort(() => finish({ matched: false, aborted: true }));
    }
    if (done) return;
    cleanup = subscribe((event) => finish({ matched: true, event }));
    if (done) {
      try {
        cleanup();
      } catch {
        // ignore
      }
    }
  });
}

type TabsProgressListener = {
  onStateChange?(
    browser: XULBrowserElement,
    progress: nsIWebProgress,
    request: nsIRequest,
    flags: number,
    status: number,
  ): void;
  onLocationChange?(
    browser: XULBrowserElement,
    progress: nsIWebProgress,
    request: nsIRequest,
    location: nsIURI,
    flags: number,
  ): void;
};

type BrowserWindow = Window & {
  gBrowser?: {
    browsers: XULBrowserElement[];
    addTabsProgressListener(l: TabsProgressListener): void;
    removeTabsProgressListener(l: TabsProgressListener): void;
  };
};

function browserWindows(): BrowserWindow[] {
  const out: BrowserWindow[] = [];
  for (const w of Services.wm.getEnumerator("navigator:browser")) {
    const win = w as unknown as BrowserWindow;
    if (!win.closed && win.gBrowser) out.push(win);
  }
  return out;
}

/**
 * Top-level state and location changes of one browser, or of every tab in
 * every window when `browser` is null.
 */
function watchProgress(
  browser: XULBrowserElement | null,
  onStop: (browser: XULBrowserElement) => void,
  onLocation: (browser: XULBrowserElement, url: string) => void,
): Cleanup {
  const STATE_STOP = Ci.nsIWebProgressListener.STATE_STOP ?? 0;
  const STATE_IS_WINDOW = Ci.nsIWebProgressListener.STATE_IS_WINDOW ?? 0;
  if (browser) {
    const listener = {
      onStateChange(
        progress: nsIWebProgress,
        _r: nsIRequest,
        flags: number,
        _s: nsresult,
      ) {
        if (
          progress.isTopLevel && flags & STATE_STOP && flags & STATE_IS_WINDOW
        ) {
          onStop(browser);
        }
      },
      onLocationChange(
        progress: nsIWebProgress,
        _r: nsIRequest,
        location: nsIURI,
      ) {
        if (progress.isTopLevel) onLocation(browser, location.spec);
      },
      QueryInterface: ChromeUtils.generateQI([
        "nsIWebProgressListener",
        "nsISupportsWeakReference",
      ]),
    };
    PROGRESS_LISTENERS.add(listener);
    browser.webProgress.addProgressListener(
      listener as nsIWebProgressListener,
      (Ci.nsIWebProgress.NOTIFY_STATE_WINDOW ?? 0) |
        (Ci.nsIWebProgress.NOTIFY_LOCATION ?? 0),
    );
    return () => {
      PROGRESS_LISTENERS.delete(listener);
      try {
        browser.webProgress.removeProgressListener(
          listener as nsIWebProgressListener,
        );
      } catch {
        // Browser gone.
      }
    };
  }
  const listener: TabsProgressListener = {
    onStateChange(b, progress, _r, flags) {
      if (
        progress.isTopLevel && flags & STATE_STOP && flags & STATE_IS_WINDOW
      ) {
        onStop(b);
      }
    },
    onLocationChange(b, progress, _r, location) {
      if (progress.isTopLevel) onLocation(b, location.spec);
    },
  };
  const wins = new Set<BrowserWindow>();
  const add = (win: BrowserWindow, late: boolean) => {
    if (wins.has(win) || !win.gBrowser) return;
    wins.add(win);
    win.gBrowser.addTabsProgressListener(listener);
    // A window opened during the wait may have navigated before it loaded.
    if (late) {
      for (const b of win.gBrowser.browsers) {
        const url = b.currentURI?.spec;
        if (url) onLocation(b, url);
      }
    }
  };
  for (const win of browserWindows()) add(win, false);
  // Windows opened while waiting count too.
  const onOpened = (subject: unknown) => {
    const win = subject as BrowserWindow;
    win.addEventListener("load", () => add(win, true), { once: true });
  };
  Services.obs.addObserver(onOpened, "domwindowopened");
  return () => {
    Services.obs.removeObserver(onOpened, "domwindowopened");
    for (const win of wins) {
      try {
        win.gBrowser!.removeTabsProgressListener(listener);
      } catch {
        // Window closed meanwhile.
      }
    }
  };
}

function browserInfo(browser: XULBrowserElement): Record<string, unknown> {
  return {
    url: browser.currentURI?.spec ?? "",
    title: (browser as XULBrowserElement & { contentTitle?: string })
      .contentTitle ?? "",
    browserId: String(
      (browser as XULBrowserElement & { browserId?: number }).browserId ?? "",
    ),
  };
}

interface DialogArgs {
  promptType?: string;
  text?: string;
  title?: string;
  owningBrowsingContext?: BrowsingContext & {
    top?: { embedderElement?: Element | null };
  };
}

type DialogBoxBrowser = XULBrowserElement & {
  tabDialogBox?: {
    getTabDialogManager(): { dialogs: Array<{ frameContentWindow?: Window }> };
    getContentDialogManager(): {
      dialogs: Array<{ frameContentWindow?: Window }>;
    };
  };
};

/** A prompt already open over `browser`, if any. */
function openDialog(
  browser: XULBrowserElement,
): Record<string, unknown> | null {
  const box = (browser as DialogBoxBrowser).tabDialogBox;
  if (!box) return null;
  for (
    const manager of [box.getContentDialogManager(), box.getTabDialogManager()]
  ) {
    const dialog = manager.dialogs[0];
    const win = dialog?.frameContentWindow as
      | (Window & { args?: DialogArgs })
      | undefined;
    if (dialog) {
      return {
        type: win?.args?.promptType ?? "dialog",
        text: win?.args?.text ?? null,
        title: win?.args?.title ?? null,
        alreadyOpen: true,
      };
    }
  }
  return null;
}

function parseData(data: string | null): unknown {
  if (data === null || data === "") return null;
  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
}

/** Run one wait. Throws "Instance not found" for an unknown instanceId. */
async function waitInner(
  req: WaitRequest,
  deps: WaitDeps,
  signal?: CancelSignal,
): Promise<WaitResult> {
  const until = (subscribe: (settle: Settle) => Cleanup) =>
    race(req.timeoutMs, subscribe, signal);
  let browser: XULBrowserElement | null = null;
  if (req.instanceId) {
    browser = deps.getBrowser(req.instanceId);
    if (!browser) throw new Error(`Instance not found: ${req.instanceId}`);
  }

  switch (req.event) {
    case "load":
      return await until((settle) =>
        watchProgress(
          browser,
          (b) => settle({ type: "load", ...browserInfo(b) }),
          () => {},
        )
      );

    case "url": {
      const matches = urlMatcher(req.pattern!);
      const candidates = browser
        ? [browser]
        : browserWindows().flatMap((w) => w.gBrowser!.browsers);
      for (const b of candidates) {
        const url = b.currentURI?.spec ?? "";
        if (matches(url)) {
          return {
            matched: true,
            event: {
              type: "url",
              ...browserInfo(b),
              url,
              alreadyMatched: true,
            },
          };
        }
      }
      return await until(
        (settle) =>
          watchProgress(browser, () => {}, (b, url) => {
            if (matches(url)) settle({ type: "url", ...browserInfo(b), url });
          }),
      );
    }

    case "element": {
      const started = Date.now();
      // The page-side wait cannot be cancelled; a hung-up client only stops
      // waiting for its answer.
      const found = await until((settle) => {
        let live = true;
        deps.waitForElement(req.instanceId!, req.selector!, req.timeoutMs)
          .then((ok) => {
            if (live && ok) settle({});
          }, () => {});
        return () => {
          live = false;
        };
      });
      return found.matched
        ? {
          matched: true,
          event: {
            type: "element",
            selector: req.selector,
            waitedMs: Date.now() - started,
          },
        }
        : found;
    }

    case "dialog": {
      const candidates = browser
        ? [browser]
        : browserWindows().flatMap((w) => w.gBrowser!.browsers);
      for (const b of candidates) {
        const open = openDialog(b);
        if (open) {
          return { matched: true, event: { ...open, ...browserInfo(b) } };
        }
      }
      return await until((settle) => {
        const observer = (subject: unknown) => {
          const args = (subject as { args?: DialogArgs } | null)?.args;
          const owner = args?.owningBrowsingContext?.top?.embedderElement ??
            null;
          if (browser && owner !== browser) return;
          settle({
            type: args?.promptType ?? "dialog",
            text: args?.text ?? null,
            title: args?.title ?? null,
            ...(owner ? browserInfo(owner as XULBrowserElement) : {}),
          });
        };
        Services.obs.addObserver(observer, "common-dialog-loaded");
        return () =>
          Services.obs.removeObserver(observer, "common-dialog-loaded");
      });
    }

    case "download-complete": {
      const { Downloads } = ChromeUtils.importESModule(
        "resource://gre/modules/Downloads.sys.mjs",
      );
      const list = await Downloads.getList(Downloads.ALL);
      const matches = req.pattern ? urlMatcher(req.pattern) : () => true;
      return await until((settle) => {
        const view = {
          onDownloadChanged(d: {
            succeeded: boolean;
            source: { url: string };
            target: { path: string };
            totalBytes?: number;
          }) {
            if (!d.succeeded) return;
            if (!matches(d.source.url) && !matches(d.target.path)) return;
            settle({
              type: "download-complete",
              url: d.source.url,
              path: d.target.path,
              filename: PathUtils.filename(d.target.path),
              totalBytes: d.totalBytes ?? null,
            });
          },
        };
        list.addView(view);
        return () => {
          list.removeView(view);
        };
      });
    }

    case "unread-change":
      return await until((settle) => {
        const observer = (_s: unknown, _t: string, data: string | null) => {
          settle({ type: "unread-change", data: parseData(data) });
        };
        Services.obs.addObserver(observer, UNREAD_CHANGED_TOPIC);
        return () =>
          Services.obs.removeObserver(observer, UNREAD_CHANGED_TOPIC);
      });
  }
}

/**
 * Run one wait. Throws "Instance not found" for an unknown instanceId and
 * TooManyWaitsError past MAX_CONCURRENT_WAITS. `signal` ends the wait
 * early when the HTTP client goes away.
 */
export async function waitForBrowserEvent(
  req: WaitRequest,
  deps: WaitDeps,
  signal?: CancelSignal,
): Promise<WaitResult> {
  if (activeWaits >= MAX_CONCURRENT_WAITS) throw new TooManyWaitsError();
  activeWaits++;
  try {
    return await waitInner(req, deps, signal);
  } finally {
    activeWaits--;
  }
}
