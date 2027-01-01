/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * TabManagerService - A service for managing and interacting with browser tabs.
 */

import type { WaitForElementState } from "../../os-server/shared/types.ts";
import type {
  ClickElementOptions,
  ClickElementResult,
} from "../../../actors/webscraper/types.ts";
import { GlobalHTTPTracker } from "./shared/GlobalHTTPTracker.sys.mts";
import { PROGRESS_LISTENERS } from "./shared/ProgressListeners.sys.mts";
import { waitForActor } from "./shared/waitForActor.sys.mts";
import { CookieHelper } from "./shared/CookieHelper.sys.mts";
import { NetworkIdleHelper } from "./shared/NetworkIdleHelper.sys.mts";
import { prepareUploadFiles } from "./shared/UploadFileReader.sys.mts";
import { KeepAlive } from "./shared/KeepAlive.sys.mts";
import { ownerWindow } from "./shared/OwnerWindow.sys.mts";
import {
  ClaudeWindow,
  isClaudeWindow,
} from "./ClaudeWindow.sys.mts";
import type {
  FileInputResult,
  TrustedInputResult,
} from "../../../actors/webscraper/types.ts";

const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs",
);

// Actor interface for WebScraper communication
interface WebScraperActor {
  sendQuery(name: string, data?: object): Promise<unknown>;
}

// Type for browser tab element
interface BrowserTab {
  linkedBrowser: XULBrowserElement & { browserId: number };
  readonly isConnected: boolean;
  label: string;
  selected: boolean;
  pinned: boolean;
  setAttribute?(name: string, value: string): void;
  getAttribute?(name: string): string | null;
  removeAttribute?(name: string): void;
}

// Type for gBrowser
interface GBrowser {
  tabs: BrowserTab[];
  selectedTab: BrowserTab;
  tabContainer: EventTarget & {
    addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ): void;
  };
  addTab(
    url: string,
    options: {
      triggeringPrincipal: nsIPrincipal;
      skipAnimation?: boolean;
      inBackground?: boolean;
    },
  ): BrowserTab;
  removeTab(tab: BrowserTab): void;
  getIcon(tab: BrowserTab): string | null;
}

// Response types
interface TabListEntry {
  browserId: string;
  instanceId?: string;
  windowId: string;
  title: string;
  url: string;
  selected: boolean;
  pinned: boolean;
  /** The tab is in the Claude window. */
  claudeWindow: boolean;
}

export interface CreateInstanceOptions {
  inBackground?: boolean;
  waitForLoad?: boolean;
  /** "claude", "user", or a windowId. Left out: user window, legacy overlay. */
  windowId?: string;
  keepAlive?: boolean;
  overlay?: boolean;
}

export interface TypeTextOptions {
  /** "trusted" (default), "ime" (one composition commit) or "dom". */
  mode?: "trusted" | "ime" | "dom";
  delayMs?: number;
  clear?: boolean;
}

export type TypeTextResult = TrustedInputResult & {
  mode: "trusted" | "ime" | "dom";
};

export interface AttachOptions {
  overlay?: boolean;
  keepAlive?: boolean;
}

interface TabInstanceInfo {
  browserId: string;
  url: string;
  title: string;
  favIconUrl: string | null;
  isActive: boolean;
  isPinned: boolean;
  isLoading: boolean;
  html: string | null;
  screenshot: string | null;
}

/**
 * Observer topic fired with the instanceId as `data` whenever an instance
 * ends: destroyed, its tab closed, or its browser gone (also for
 * attachToBrowser instances whose web panel browser is removed).
 */
export const INSTANCE_DESTROYED_TOPIC = "trome-os-instance-destroyed";

function notifyInstanceDestroyed(instanceId: string): void {
  try {
    Services.obs.notifyObservers(
      null as unknown as nsISupports,
      INSTANCE_DESTROYED_TOPIC,
      instanceId,
    );
  } catch (e) {
    console.warn("TabManager: instance-destroyed observer failed:", e);
  }
}

// Global sets to prevent garbage collection of active components
const TAB_MANAGER_ACTOR_SETS: Set<XULBrowserElement> = new Set();

function isWebPanelWindow(win: Window): boolean {
  if (
    (win as Window & { floorpWebPanelWindow?: boolean }).floorpWebPanelWindow
  ) {
    return true;
  }

  try {
    return new URL(win.location.href).searchParams.has("floorpWebPanelId");
  } catch {
    return false;
  }
}

/**
 * A utility function to get the most recent browser window.
 * @returns The browser window.
 */
function getBrowserWindow() {
  // An embedded web panel now has its own gBrowser so WebExtensions can attach
  // to its content. It must not become the primary OS automation window.
  try {
    const enumerator = Services.wm.getEnumerator(
      "navigator:browser",
    ) as nsISimpleEnumerator;
    while (enumerator?.hasMoreElements?.()) {
      const win = enumerator.getNext() as Window & { gBrowser: GBrowser };
      if (win && !win.closed && win.gBrowser && !isWebPanelWindow(win)) {
        return win;
      }
    }
  } catch {
    // ignore
  }
  throw new Error("Could not get browser window.");
}

/**
 * Returns all currently open browser windows (best-effort).
 */
function getBrowserWindows(): Array<Window & { gBrowser: GBrowser }> {
  const windows: Array<Window & { gBrowser: GBrowser }> = [];
  try {
    const enumerator = Services.wm.getEnumerator(
      "navigator:browser",
    ) as nsISimpleEnumerator;
    while (enumerator?.hasMoreElements?.()) {
      const win = enumerator.getNext() as Window & { gBrowser: GBrowser };
      if (win && !win.closed && win.gBrowser && !isWebPanelWindow(win)) {
        windows.push(win);
      }
    }
  } catch {
    // ignore
  }
  return windows;
}

/**
 * Returns an identifier for a browser window.
 * Falls back to "0" if docShell is unavailable (rare edge case).
 */
function getWindowId(win: Window): string {
  return String(
    (win as unknown as { docShell?: { outerWindowID: number } }).docShell
      ?.outerWindowID ?? 0,
  );
}

/**
 * A tab-shaped wrapper for a <browser> that is not a tab (a web panel's).
 * Instance bookkeeping only needs these members.
 */
function browserShim(browser: XULBrowserElement): BrowserTab {
  return {
    get linkedBrowser() {
      return browser as XULBrowserElement & { browserId: number };
    },
    get isConnected() {
      return browser.isConnected;
    },
    get label() {
      return (browser as XULBrowserElement & { contentTitle?: string })
        .contentTitle ?? "";
    },
    selected: false,
    pinned: false,
  };
}

/**
 * TabManager class that manages browser tabs for automation and interaction.
 */
class TabManager {
  // Map to store tab instances with their unique IDs
  private _browserInstances: Map<
    string,
    { tab: BrowserTab; browser: XULBrowserElement }
  > = new Map();

  // Reverse index: tab → instanceId for O(1) lookup in listTabs()
  private _tabToInstanceId: Map<BrowserTab, string> = new Map();

  // Whether each instance shows the control overlay (re-shown on navigate)
  private _overlay: Map<string, boolean> = new Map();

  // Instances made the pre-round-9 way (createInstance without windowId,
  // attachToTab without options). Their write actions still focus the
  // window first, as old clients (floorp-mcp-server, scripts) expect.
  private _legacy: Set<string> = new Set();

  // Blank tabs already taken by a createInstance still loading, so two
  // parallel creates in a fresh Claude window do not share its first tab.
  private _claimedBlankTabs: WeakSet<BrowserTab> = new WeakSet();

  // Set of instance IDs currently being destroyed (TOCTOU guard)
  private _destroying: Set<string> = new Set();

  // Track windows with registered TabClose listeners to prevent duplicates
  private _listenedWindows: Set<Window> = new Set();

  constructor() {
    // Register TabClose listeners on all existing windows
    for (const win of getBrowserWindows()) {
      this._setupWindowListeners(win);
    }
    // Register listener for future windows
    Services.obs.addObserver(
      {
        observe: (subject: nsISupports) => {
          let win: Window;
          try {
            // deno-lint-ignore no-explicit-any
            win = (subject as any).QueryInterface(Ci.nsIDOMWindow) as Window;
          } catch {
            return;
          }
          win.addEventListener(
            "load",
            () => {
              if (
                !isWebPanelWindow(win) &&
                (win as unknown as { gBrowser?: GBrowser }).gBrowser
                  ?.tabContainer
              ) {
                this._setupWindowListeners(
                  win as Window & { gBrowser: GBrowser },
                );
              }
            },
            { once: true },
          );
        },
      },
      "domwindowopened",
    );

    // Clean up _listenedWindows when windows are closed
    Services.obs.addObserver(
      {
        observe: (subject: nsISupports) => {
          let win: Window;
          try {
            // deno-lint-ignore no-explicit-any
            win = (subject as any).QueryInterface(Ci.nsIDOMWindow) as Window;
          } catch {
            return;
          }
          this._listenedWindows.delete(win);
        },
      },
      "domwindowclosed",
    );
  }

  /**
   * Registers TabClose listener on a window's tab container.
   * Guards against duplicate registration.
   */
  private _setupWindowListeners(win: Window & { gBrowser: GBrowser }) {
    if (this._listenedWindows.has(win)) return;
    try {
      win.gBrowser.tabContainer.addEventListener("TabClose", this._onTabClose);
      this._listenedWindows.add(win);
    } catch (e) {
      console.warn("TabManager: Failed to attach TabClose listener:", e);
    }
  }

  /**
   * Handles tab close events - proactively cleans up instance tracking.
   * Prevents zombie entries when tabs are closed manually by the user.
   */
  private _onTabClose = (event: Event) => {
    const tab = event.target as unknown as BrowserTab;
    for (const [instanceId, entry] of this._browserInstances.entries()) {
      if (entry.tab === tab) {
        // Clean up GlobalHTTPTracker for this tab's browsing context
        const bcid = entry.browser.browsingContext?.id;
        if (bcid !== undefined && bcid !== null) {
          GlobalHTTPTracker.clearForContext(bcid);
        }
        this._browserInstances.delete(instanceId);
        this._tabToInstanceId.delete(tab);
        this._overlay.delete(instanceId);
        this._legacy.delete(instanceId);
        TAB_MANAGER_ACTOR_SETS.delete(entry.browser);
        this._destroying.delete(instanceId);
        this._stopWatchingRemoval(instanceId);
        notifyInstanceDestroyed(instanceId);
        if (tab.removeAttribute) {
          tab.removeAttribute("data-floorp-os-automated");
          tab.removeAttribute("data-floorp-os-instance-id");
        }
        console.log(
          `TabManager: Auto-cleaned instance ${instanceId} on tab close`,
        );
        break;
      }
    }
  };

  // --- Private Helper Methods ---

  /**
   * Retrieves an instance entry by its ID, handling fallback to DOM attribute scan.
   */
  private _getEntry(instanceId: string) {
    // Bug #8: Reject if currently being destroyed (TOCTOU guard)
    if (this._destroying.has(instanceId)) {
      return null;
    }

    let entry = this._browserInstances.get(instanceId);

    // Fallback: try to recover by scanning tabs with stored instanceId attribute.
    if (!entry) {
      try {
        let targetTab: BrowserTab | undefined;
        for (const win of getBrowserWindows()) {
          targetTab = win.gBrowser.tabs.find((tab: BrowserTab) => {
            const storedId = tab.getAttribute?.("data-floorp-os-instance-id");
            return storedId === instanceId;
          });
          if (targetTab) break;
        }

        if (targetTab) {
          entry = { tab: targetTab, browser: targetTab.linkedBrowser };
          this._browserInstances.set(instanceId, entry);
          this._tabToInstanceId.set(targetTab, instanceId);
          TAB_MANAGER_ACTOR_SETS.add(entry.browser);
          if (targetTab.setAttribute) {
            targetTab.setAttribute("data-floorp-os-automated", "true");
          }
        }
      } catch {
        // ignore errors from getBrowserWindow or tab search
      }
    }

    if (entry) {
      // Verify tab is still alive.
      // NOTE: a null owner window is NOT treated as "tab closed" — on
      // Gecko 153 it can transiently be null (e.g. during process swaps or
      // for panel windows), and deleting the instance here would permanently
      // orphan it, breaking every subsequent per-instance operation
      // (Floorp issue #2608). Use the tab element's connectedness instead: a
      // closed tab is removed from the tab strip, so `tab.isConnected` is the
      // reliable liveness signal.
      const browser = entry.tab.linkedBrowser;
      if (!browser || !entry.tab.isConnected || ownerWindow(browser)?.closed) {
        this._prune(instanceId, entry);
        return null;
      }
      // Always use the latest linkedBrowser in case it changed (e.g. remoteness change)
      // Bug #4: update TAB_MANAGER_ACTOR_SETS when browser reference changes
      const oldBrowser = entry.browser;
      entry.browser = browser;
      if (oldBrowser !== browser) {
        TAB_MANAGER_ACTOR_SETS.delete(oldBrowser);
        TAB_MANAGER_ACTOR_SETS.add(browser);
      }
    }

    return entry;
  }

  /**
   * Retrieves an instance by its ID, throwing an error if not found.
   */
  private _getInstance(instanceId: string) {
    const entry = this._getEntry(instanceId);

    if (!entry) {
      throw new Error(`Instance not found for ID: ${instanceId}`);
    }

    return {
      tab: entry.tab,
      browser: entry.tab.linkedBrowser as XULBrowserElement & {
        browserId: number;
      },
    };
  }

  /** Forget an instance whose tab or browser is gone, and say so. */
  private _prune(
    instanceId: string,
    entry: { tab: BrowserTab; browser: XULBrowserElement },
  ): void {
    this._browserInstances.delete(instanceId);
    this._tabToInstanceId.delete(entry.tab);
    this._overlay.delete(instanceId);
    this._legacy.delete(instanceId);
    TAB_MANAGER_ACTOR_SETS.delete(entry.browser);
    this._stopWatchingRemoval(instanceId);
    notifyInstanceDestroyed(instanceId);
  }

  // attachToBrowser instances on a non-tab <browser>: no TabClose event
  // tells us it went away, so watch its document for its removal.
  private _removalWatchers: Map<string, MutationObserver> = new Map();

  private _watchRemoval(instanceId: string, browser: XULBrowserElement): void {
    const doc = browser.ownerDocument;
    const win = doc?.defaultView as (Window & typeof globalThis) | null;
    if (!doc || !win) return;
    const observer = new win.MutationObserver(() => {
      if (browser.isConnected) return;
      const entry = this._browserInstances.get(instanceId);
      if (entry) this._prune(instanceId, entry);
      else this._stopWatchingRemoval(instanceId);
    });
    observer.observe(doc.documentElement, { childList: true, subtree: true });
    this._removalWatchers.set(instanceId, observer);
    // A closed window takes the browser with it.
    win.addEventListener("unload", () => {
      const entry = this._browserInstances.get(instanceId);
      if (entry) this._prune(instanceId, entry);
    }, { once: true });
  }

  private _stopWatchingRemoval(instanceId: string): void {
    this._removalWatchers.get(instanceId)?.disconnect();
    this._removalWatchers.delete(instanceId);
  }

  /** Focus before a write action, for legacy instances only. */
  private _legacyFocus(instanceId: string): void {
    if (this._legacy.has(instanceId)) this.focusInstance(instanceId);
  }

  /**
   * Bring the instance's window and tab to the front and focus the page.
   * Write actions no longer do this by default: it takes the OS foreground
   * from whatever the user is doing (TROME-MINIMIZE-RESEARCH.md §2), and the
   * native click and trusted typing paths work without it. Routes call it
   * only when a request passes `focus: true`.
   */
  public focusInstance(instanceId: string): void {
    try {
      const entry = this._getEntry(instanceId);
      if (!entry) {
        console.warn(`TabManager: Instance not found for ID: ${instanceId}`);
        return;
      }

      const win = (ownerWindow(entry.browser) as
        | (Window & { gBrowser: GBrowser })
        | null) ?? (getBrowserWindow() as Window & { gBrowser: GBrowser });
      if (win.closed) {
        return;
      }

      if (Services?.ww?.activeWindow !== win) {
        try {
          win.focus();
        } catch {
          // ignore focus errors
        }
      }

      if (
        win.gBrowser?.tabs?.includes(entry.tab) &&
        win.gBrowser.selectedTab !== entry.tab
      ) {
        try {
          win.gBrowser.selectedTab = entry.tab;
        } catch {
          // ignore tab selection errors
        }
      }

      try {
        entry.browser?.focus();
      } catch {
        // ignore browser focus failures
      }
    } catch (error) {
      console.error("TabManager: Failed to focus instance", error);
    }
  }

  /**
   * Waits for a tab to finish loading a specific URL.
   */
  private _waitForLoad(browser: XULBrowserElement, url: string): Promise<void> {
    return new Promise((resolve) => {
      const uri = Services.io.newURI(url);
      let resolved = false;
      // Bug #9: Timeout to prevent listener leak on stuck page loads
      const timeoutId = setTimeout(() => {
        if (resolved) return;
        console.warn("TabManager: _waitForLoad timed out after 30 seconds");
        resolved = true;
        cleanup();
        resolve();
      }, 30000);
      const complete = async () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeoutId);
        // After load, ensure content actor is ready and body exists
        try {
          let actor = browser.browsingContext?.currentWindowGlobal?.getActor(
            "NRWebScraper",
          ) as WebScraperActor | undefined;
          if (!actor) {
            actor = (await waitForActor<WebScraperActor>(
              () => browser,
              "NRWebScraper",
              { maxMs: 5000 },
            )) ?? undefined;
          }
          if (actor) {
            // Prefer readiness wait; fallback to element waits for heavy SPAs (X.com等)
            let ok = await actor
              .sendQuery("WebScraper:WaitForReady", { timeout: 5000 })
              .catch(() => false);
            const tryWait = async (sel: string, to = 5000) =>
              await actor!.sendQuery("WebScraper:WaitForElement", {
                selector: sel,
                timeout: to,
              });
            if (!ok) {
              ok = (await tryWait("body", 5000).catch(() => false)) as boolean;
            }
            if (!ok) {
              ok = (await tryWait("html", 3000).catch(() => false)) as boolean;
            }
            if (!ok) await tryWait("main", 3000).catch(() => false);
          }
        } catch {
          // ignore
        }
        resolve();
      };

      const cleanup = () => {
        PROGRESS_LISTENERS.delete(progressListener);
        try {
          browser.webProgress.removeProgressListener(
            progressListener as nsIWebProgressListener,
          );
        } catch {
          // Listener may already be removed
        }
        clearTimeout(timeoutId);
      };

      const progressListener = {
        onLocationChange(
          progress: nsIWebProgress,
          _request: nsIRequest,
          location: nsIURI,
          flags: number,
        ) {
          if (!progress.isTopLevel) return;
          if (
            location.spec === "about:blank" &&
            uri.spec !== "about:blank"
          ) {
            return;
          }

          const isSameDocument = !!(
            flags &
            (Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT ?? 0)
          );

          if (isSameDocument) {
            // SPA navigation (pushState / hash change) — resolve after short
            // delay to let the framework render the new view.
            cleanup();
            setTimeout(() => complete(), 500);
            return;
          }

          cleanup();
          complete();
        },
        onStateChange(
          progress: nsIWebProgress,
          _request: nsIRequest,
          flags: number,
          _status: nsresult,
        ) {
          if (!progress.isTopLevel) return;
          const STATE_STOP = Ci.nsIWebProgressListener.STATE_STOP ?? 0;
          if (flags & STATE_STOP) {
            cleanup();
            complete();
          }
        },
        QueryInterface: ChromeUtils.generateQI([
          "nsIWebProgressListener",
          "nsISupportsWeakReference",
        ]),
      };
      PROGRESS_LISTENERS.add(progressListener);
      browser.webProgress.addProgressListener(
        progressListener as nsIWebProgressListener,
        (Ci.nsIWebProgress.NOTIFY_LOCATION ?? 0) |
          (Ci.nsIWebProgress.NOTIFY_STATE_DOCUMENT ?? 0),
      );
    });
  }

  /**
   * Sends a query to the NRWebScraper content actor and returns the result.
   */
  private async _queryActor<T>(
    instanceId: string,
    query: string,
    data?: object,
  ): Promise<T | null> {
    try {
      const { browser } = this._getInstance(instanceId);
      let actor = browser.browsingContext?.currentWindowGlobal?.getActor(
        "NRWebScraper",
      ) as WebScraperActor | undefined;

      // Retry with exponential backoff after navigation for actor readiness
      // Bug #5: getBrowser callback refreshes browser reference for process swaps
      if (!actor) {
        actor = (await waitForActor<WebScraperActor>(
          () => this._getEntry(instanceId)?.browser,
          "NRWebScraper",
          { maxMs: 15000 },
        )) ?? undefined;
      }

      if (!actor) {
        console.warn(`NRWebScraper actor not found for instance ${instanceId}`);
        return null;
      }
      return (await actor.sendQuery(query, data)) as T;
    } catch (e) {
      console.error(`Error in actor query '${query}':`, e);
      return null;
    }
  }

  // --- Public API Methods ---

  /**
   * Open `url` in a new automated tab.
   *
   * `windowId`: "claude" (the Claude window, opened minimized on demand),
   * "user" (the user's most recent window) or a windowId from GET /windows.
   * Left out, the tab opens in the user's window with the control overlay,
   * exactly as before round 9, so existing callers see no change; the Trome
   * MCP server always passes it.
   *
   * `keepAlive` defaults to true in the Claude window, `overlay` to false
   * whenever `windowId` is given.
   */
  public async createInstance(
    url: string,
    options?: CreateInstanceOptions,
  ): Promise<string> {
    const legacy = options?.windowId === undefined;
    const win = await ClaudeWindow.resolve(options?.windowId);
    const inClaude = isClaudeWindow(win);
    const gBrowser = win.gBrowser as unknown as GBrowser;

    let tab = inClaude ? this._reusableBlankTab(gBrowser) : null;
    if (tab) {
      tab.linkedBrowser.loadURI(Services.io.newURI(url), {
        triggeringPrincipal: Services.scriptSecurityManager
          .getSystemPrincipal(),
      });
    } else {
      tab = await gBrowser.addTab(url, {
        triggeringPrincipal: Services.scriptSecurityManager
          .getSystemPrincipal(),
        skipAnimation: true,
        // In the Claude window the newest tab is the one shown when the user
        // opens it; selecting a tab there takes no focus.
        inBackground: options?.inBackground ?? !inClaude,
      });
    }

    const browser = tab.linkedBrowser;
    const keepAlive = options?.keepAlive ?? inClaude;
    if (keepAlive) KeepAlive.enable(browser);

    if (options?.waitForLoad !== false) {
      await this._waitForLoad(browser, url);
    }

    // Check tab is still alive (user may have closed it during load)
    const currentBrowser = tab.linkedBrowser;
    if (
      !currentBrowser ||
      !tab.isConnected ||
      ownerWindow(currentBrowser)?.closed
    ) {
      throw new Error("Tab was closed during load");
    }
    // A process swap during load gives the tab a new browser element.
    if (keepAlive && currentBrowser !== browser) {
      KeepAlive.enable(currentBrowser);
    }

    const overlay = options?.overlay ?? legacy;
    return await this._register(tab, currentBrowser, {
      overlay,
      waitForOverlay: options?.waitForLoad !== false,
      legacy,
    });
  }

  /** The untouched about:blank tab a fresh Claude window opens with. */
  private _reusableBlankTab(gBrowser: GBrowser): BrowserTab | null {
    if (gBrowser.tabs.length !== 1) return null;
    const tab = gBrowser.tabs[0];
    const browser = tab.linkedBrowser;
    if (
      this._claimedBlankTabs.has(tab) ||
      this._tabToInstanceId.has(tab) ||
      browser.currentURI?.spec !== "about:blank" ||
      browser.webProgress?.isLoadingDocument
    ) {
      return null;
    }
    // Claimed now, synchronously: the instance is registered only after the
    // page loads, and a second create must not take the same tab meanwhile.
    this._claimedBlankTabs.add(tab);
    return tab;
  }

  /** Track `tab` as a new instance; shows the overlay when asked. */
  private async _register(
    tab: BrowserTab,
    browser: XULBrowserElement,
    opts: { overlay: boolean; waitForOverlay?: boolean; legacy?: boolean },
  ): Promise<string> {
    const instanceId = crypto.randomUUID();
    this._browserInstances.set(instanceId, { tab, browser });
    this._tabToInstanceId.set(tab, instanceId);
    this._overlay.set(instanceId, opts.overlay);
    if (opts.legacy) this._legacy.add(instanceId);
    TAB_MANAGER_ACTOR_SETS.add(browser);

    // Mark tab as automated
    if (tab.setAttribute) {
      tab.setAttribute("data-floorp-os-automated", "true");
      tab.setAttribute("data-floorp-os-instance-id", instanceId);
    }

    if (opts.overlay) {
      // Control overlay blocks user interaction with the automated page.
      if (opts.waitForOverlay !== false) {
        await this._queryActor(instanceId, "WebScraper:ShowControlOverlay");
      } else {
        // Fire and forget — actor may not be ready yet
        this._queryActor(instanceId, "WebScraper:ShowControlOverlay").catch(
          () => {},
        );
      }
    }
    return instanceId;
  }

  /**
   * Attach to an open tab by browserId. Without options it shows the
   * control overlay as before; `overlay: false` leaves the page as is.
   */
  public async attachToTab(
    browserId: string,
    options?: AttachOptions,
  ): Promise<string | null> {
    let targetTab: BrowserTab | undefined;
    for (const win of getBrowserWindows()) {
      targetTab = win.gBrowser.tabs.find(
        (tab: BrowserTab) =>
          tab.linkedBrowser.browserId.toString() === browserId,
      );
      if (targetTab) break;
    }

    if (!targetTab) {
      return null;
    }

    const browser = targetTab.linkedBrowser;
    if (options?.keepAlive) KeepAlive.enable(browser);
    return await this._register(targetTab, browser, {
      overlay: options?.overlay ?? options === undefined,
      legacy: options === undefined,
    });
  }

  /**
   * Attach to any content <browser>, including one inside a web panel
   * window, which attachToTab's window filter skips. Returns the instanceId
   * for every per-instance route. No overlay and no keep-alive unless asked:
   * panels manage their own activity.
   */
  public async attachToBrowser(
    browser: XULBrowserElement,
    options?: AttachOptions,
  ): Promise<string> {
    const existing = this._instanceForBrowser(browser);
    if (existing) return existing;
    const owner = ownerWindow(browser) as
      | (Window & { gBrowser?: { getTabForBrowser?(b: Element): unknown } })
      | null;
    let tab: BrowserTab | null = null;
    try {
      tab = (owner?.gBrowser?.getTabForBrowser?.(browser) as BrowserTab) ??
        null;
    } catch {
      tab = null;
    }
    if (options?.keepAlive) KeepAlive.enable(browser);
    const id = await this._register(tab ?? browserShim(browser), browser, {
      overlay: options?.overlay ?? false,
    });
    if (!tab) this._watchRemoval(id, browser);
    return id;
  }

  private _instanceForBrowser(browser: XULBrowserElement): string | null {
    for (const [id, entry] of this._browserInstances) {
      if (entry.browser === browser && this._getEntry(id)) return id;
    }
    return null;
  }

  /** Turn per-tab keep-alive on or off for an instance. */
  public setKeepAlive(instanceId: string, enabled: boolean): boolean {
    const { browser } = this._getInstance(instanceId);
    if (enabled) KeepAlive.enable(browser);
    else KeepAlive.disable(browser);
    return KeepAlive.isEnabled(browser);
  }

  public isKeepAlive(instanceId: string): boolean {
    const entry = this._getEntry(instanceId);
    return !!entry && KeepAlive.isEnabled(entry.browser);
  }

  public listTabs(): Promise<TabListEntry[]> {
    const results: TabListEntry[] = [];
    for (const win of getBrowserWindows()) {
      const gBrowser = win.gBrowser;
      const wid = getWindowId(win);
      const claudeWindow = isClaudeWindow(win);
      for (const tab of gBrowser.tabs) {
        const browserId = tab.linkedBrowser.browserId.toString();
        // O(1) reverse index lookup instead of linear scan
        const instanceId = this._tabToInstanceId.get(tab);

        results.push({
          browserId,
          instanceId,
          windowId: wid,
          title: tab.label,
          url: tab.linkedBrowser.currentURI.spec,
          selected: tab.selected,
          pinned: tab.pinned,
          claudeWindow,
        });
      }
    }
    return Promise.resolve(results);
  }

  /** The instance's current <browser>, or null when it is gone. */
  public getBrowser(instanceId: string): XULBrowserElement | null {
    return this._getEntry(instanceId)?.tab.linkedBrowser ?? null;
  }

  public hasInstance(instanceId: string): boolean {
    try {
      this._getInstance(instanceId);
      return true;
    } catch {
      return false;
    }
  }

  public async getInstanceInfo(
    instanceId: string,
  ): Promise<TabInstanceInfo | null> {
    const { tab, browser } = this._getInstance(instanceId);
    const win = (ownerWindow(browser) as Window & { gBrowser: GBrowser }) ??
      (getBrowserWindow() as Window & { gBrowser: GBrowser });
    const gBrowser = win?.gBrowser;
    if (!gBrowser) {
      return null;
    }

    const [html, screenshot] = await Promise.all([
      this.getHTML(instanceId),
      this.takeScreenshot(instanceId),
    ]);

    return {
      browserId: (
        browser as XULBrowserElement & { browserId: number }
      ).browserId.toString(),
      url: browser.currentURI.spec,
      title: (browser as XULBrowserElement & { contentTitle: string })
        .contentTitle,
      favIconUrl: gBrowser.tabs?.includes(tab) ? gBrowser.getIcon(tab) : null,
      isActive: tab.selected,
      isPinned: tab.pinned,
      isLoading: browser.webProgress.isLoadingDocument,
      html,
      screenshot,
    };
  }

  public async destroyInstance(instanceId: string): Promise<void> {
    const entry = this._getEntry(instanceId);
    if (!entry) {
      throw new Error(`Instance not found: ${instanceId}`);
    }
    this._destroying.add(instanceId);
    const { tab, browser } = entry;
    try {
      try {
        await this._queryActor(instanceId, "WebScraper:ClearEffects");
      } catch (error) {
        void error;
      }
      // Remove automated attribute from tab
      if (tab && tab.removeAttribute) {
        tab.removeAttribute("data-floorp-os-automated");
        tab.removeAttribute("data-floorp-os-instance-id");
      }
      // A tab left open in the Claude window keeps running: it is still the
      // page Claude was working in. Elsewhere keep-alive ends with the
      // instance.
      if (!isClaudeWindow(ownerWindow(browser))) {
        KeepAlive.disable(browser);
      }
      this._browserInstances.delete(instanceId);
      this._overlay.delete(instanceId);
      this._legacy.delete(instanceId);
      if (tab) this._tabToInstanceId.delete(tab);
      TAB_MANAGER_ACTOR_SETS.delete(browser);
      this._stopWatchingRemoval(instanceId);
      notifyInstanceDestroyed(instanceId);
    } finally {
      this._destroying.delete(instanceId);
    }
  }

  /**
   * Closes a tab and destroys the instance.
   * Unlike destroyInstance, this actually closes the browser tab.
   *
   * @param instanceId - The unique identifier of the tab instance to close
   * @returns Promise<void>
   */
  public async closeTab(instanceId: string): Promise<void> {
    const entry = this._getEntry(instanceId);
    if (!entry) {
      throw new Error(`Instance not found: ${instanceId}`);
    }
    this._destroying.add(instanceId);

    const { tab, browser } = entry;

    try {
      // First, clear any visual effects
      try {
        await this._queryActor(instanceId, "WebScraper:ClearEffects");
      } catch {
        // ignore
      }

      // Remove from tracking
      this._browserInstances.delete(instanceId);
      this._overlay.delete(instanceId);
      this._legacy.delete(instanceId);
      if (tab) this._tabToInstanceId.delete(tab);
      TAB_MANAGER_ACTOR_SETS.delete(browser);
      this._stopWatchingRemoval(instanceId);
      notifyInstanceDestroyed(instanceId);

      // Remove automated attributes
      if (tab && tab.removeAttribute) {
        tab.removeAttribute("data-floorp-os-automated");
        tab.removeAttribute("data-floorp-os-instance-id");
      }

      // Actually close the tab (a web panel's browser is only detached)
      try {
        const win = ownerWindow(browser) as Window & { gBrowser: GBrowser };
        if (win && !win.closed && win.gBrowser?.tabs?.includes(tab)) {
          win.gBrowser.removeTab(tab);
        }
      } catch (e) {
        console.error("TabManager: Failed to close tab", e);
      }
    } finally {
      this._destroying.delete(instanceId);
    }
  }

  public async navigate(instanceId: string, url: string): Promise<void> {
    const { browser } = this._getInstance(instanceId);
    const principal = Services.scriptSecurityManager.getSystemPrincipal();

    const loadURIOptions = {
      triggeringPrincipal: principal,
    };

    // Check if browser.loadURI is defined before calling it
    if (typeof browser.loadURI === "function") {
      browser.loadURI(Services.io.newURI(url), loadURIOptions);
    } else {
      // Throw an error if loadURI is not available
      throw new Error("browser.loadURI is not defined");
    }

    // Refresh browser reference after loadURI (process swap may occur on cross-origin nav)
    const freshEntry = this._getEntry(instanceId);
    const loadBrowser = freshEntry?.browser ?? browser;
    await this._waitForLoad(loadBrowser, url);

    // Re-show control overlay after navigation (new document, new actor)
    if (this._overlay.get(instanceId) === false) return;
    const overlayResult = await this._queryActor(
      instanceId,
      "WebScraper:ShowControlOverlay",
    );
    if (!overlayResult) {
      console.warn(
        "TabManager: Failed to re-show control overlay after navigation",
      );
    }
  }

  public getURI(instanceId: string): Promise<string> {
    const { browser } = this._getInstance(instanceId);
    return Promise.resolve(browser.browsingContext?.currentURI.spec ?? "");
  }

  public getHTML(instanceId: string): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:GetHTML");
  }

  public getText(
    instanceId: string,
    includeSelectorMap: boolean = false,
  ): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:GetText", {
      includeSelectorMap,
    });
  }

  public getAccessibilityTree(
    instanceId: string,
    options: { interestingOnly?: boolean; root?: string } = {},
  ): Promise<unknown> {
    return this._queryActor(
      instanceId,
      "WebScraper:GetAccessibilityTree",
      options,
    );
  }

  public getArticle(instanceId: string): Promise<unknown> {
    return this._queryActor(instanceId, "WebScraper:GetArticle");
  }

  public getElements(instanceId: string, selector: string): Promise<string[]> {
    return this._queryActor<string[]>(instanceId, "WebScraper:GetElements", {
      selector,
    }).then((r) => r ?? []);
  }

  public getElementByText(
    instanceId: string,
    textContent: string,
  ): Promise<string | null> {
    return this._queryActor<string | null>(
      instanceId,
      "WebScraper:GetElementByText",
      { textContent },
    );
  }

  public getElementTextContent(
    instanceId: string,
    selector: string,
  ): Promise<string | null> {
    return this._queryActor<string | null>(
      instanceId,
      "WebScraper:GetElementTextContent",
      { selector },
    );
  }

  public getElement(
    instanceId: string,
    selector: string,
  ): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:GetElement", {
      selector,
    });
  }

  public getElementText(
    instanceId: string,
    selector: string,
  ): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:GetElementText", {
      selector,
    });
  }

  /**
   * Resolve an element fingerprint to a CSS selector
   * This allows LLMs to use fingerprints from Markdown output to interact with elements
   */
  public resolveFingerprint(
    instanceId: string,
    fingerprint: string,
  ): Promise<string | null> {
    return this._queryActor<string>(
      instanceId,
      "WebScraper:ResolveFingerprint",
      {
        fingerprint,
      },
    );
  }

  /**
   * Clear all visual effects (highlights, overlays, info panels)
   * Useful before fingerprint operations to get a clean DOM state
   */
  public async clearEffects(instanceId: string): Promise<boolean> {
    try {
      await this._queryActor(instanceId, "WebScraper:ClearEffects");
      return true;
    } catch {
      return false;
    }
  }

  public async clickElement(
    instanceId: string,
    selector: string,
    options: ClickElementOptions = {},
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:ClickElement",
      {
        selector,
        ...options,
      },
    );

    return result;
  }

  public async clickElementWithResult(
    instanceId: string,
    selector: string,
    options: ClickElementOptions = {},
  ): Promise<ClickElementResult | null> {
    this._legacyFocus(instanceId);
    return await this._queryActor<ClickElementResult>(
      instanceId,
      "WebScraper:ClickElementWithResult",
      { selector, ...options },
    );
  }

  public waitForElement(
    instanceId: string,
    selector: string,
    timeout = 5000,
    state: WaitForElementState = "attached",
  ): Promise<boolean | null> {
    return this._queryActor<boolean>(instanceId, "WebScraper:WaitForElement", {
      selector,
      timeout,
      state,
    });
  }

  public waitForReady(
    instanceId: string,
    timeout = 15000,
  ): Promise<boolean | null> {
    return this._queryActor<boolean>(instanceId, "WebScraper:WaitForReady", {
      timeout,
    });
  }

  public takeScreenshot(instanceId: string): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:TakeScreenshot");
  }

  public takeElementScreenshot(
    instanceId: string,
    selector: string,
  ): Promise<string | null> {
    return this._queryActor<string>(
      instanceId,
      "WebScraper:TakeElementScreenshot",
      { selector },
    );
  }

  public takeFullPageScreenshot(instanceId: string): Promise<string | null> {
    return this._queryActor<string>(
      instanceId,
      "WebScraper:TakeFullPageScreenshot",
    );
  }

  public takeRegionScreenshot(
    instanceId: string,
    rect?: object,
  ): Promise<string | null> {
    return this._queryActor<string>(
      instanceId,
      "WebScraper:TakeRegionScreenshot",
      { rect },
    );
  }

  public async fillForm(
    instanceId: string,
    formData: Record<string, string>,
    options: { typingMode?: boolean; typingDelayMs?: number } = {},
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:FillForm",
      {
        formData,
        typingMode: options.typingMode,
        typingDelayMs: options.typingDelayMs,
      },
    );

    return result;
  }

  /**
   * Types or sets a value into an element.
   */
  public async inputElement(
    instanceId: string,
    selector: string,
    value: string,
    options: { typingMode?: boolean; typingDelayMs?: number } = {},
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:InputElement",
      {
        selector,
        value,
        typingMode: options.typingMode,
        typingDelayMs: options.typingDelayMs,
      },
    );
    return result;
  }

  /**
   * Press a key or key combination.
   */
  public async pressKey(
    instanceId: string,
    key: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:PressKey",
      {
        key,
      },
    );
    return result;
  }

  /**
   * Upload a file through input[type=file]. Path-backed since round 9: the
   * File crosses IPC as a blob reference, so size no longer matters.
   */
  public async uploadFile(
    instanceId: string,
    selector: string,
    filePath: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this.uploadFiles(instanceId, selector, [filePath]);
    return result.ok;
  }

  /**
   * Attach files from disk to a file input (the selector's element, a file
   * input inside it, or the page's first file input when no selector), then
   * fire input and change.
   */
  public async uploadFiles(
    instanceId: string,
    selector: string | undefined,
    paths: string[],
  ): Promise<FileInputResult> {
    return await this._sendFiles(instanceId, "WebScraper:SetFiles", {
      selector,
      paths,
    });
  }

  /**
   * Drop files from disk on an element (dragenter, dragover, drop with a
   * DataTransfer holding the real files), for drop zones with no input.
   */
  public async dropFiles(
    instanceId: string,
    selector: string | undefined,
    paths: string[],
  ): Promise<FileInputResult> {
    return await this._sendFiles(instanceId, "WebScraper:DropFiles", {
      selector,
      paths,
    });
  }

  private async _sendFiles(
    instanceId: string,
    query: string,
    request: { selector?: string; paths: string[] },
  ): Promise<FileInputResult> {
    this._getInstance(instanceId);
    const prepared = await prepareUploadFiles(request.paths);
    if (!prepared.ok) {
      return { ok: false, stage: "bad-paths", error: prepared.error, files: [] };
    }
    const result = await this._queryActor<FileInputResult>(instanceId, query, {
      selector: request.selector,
      files: prepared.files,
    });
    return result ?? { ok: false, stage: "no-actor", files: [] };
  }

  /**
   * Type text with trusted key events (nsITextInputProcessor): isTrusted is
   * true and the page's editor inserts the text, so React-controlled inputs
   * and contenteditable composers update. Works while the window is
   * minimized. `mode: "dom"` uses the old synthetic path instead; "trusted"
   * falls back to it when no input transaction can start.
   */
  public async typeText(
    instanceId: string,
    selector: string | undefined,
    text: string,
    options: TypeTextOptions = {},
  ): Promise<TypeTextResult> {
    const mode = options.mode ?? "trusted";
    if (mode === "trusted" || mode === "ime") {
      const result = await this._queryActor<TrustedInputResult>(
        instanceId,
        "WebScraper:TypeTrusted",
        {
          selector,
          text,
          delayMs: options.delayMs,
          clear: options.clear,
          ime: mode === "ime",
        },
      );
      if (result?.ok) return { ...result, mode };
      if (result && result.stage !== "begin-failed") {
        return { ...result, mode };
      }
    }
    if (!selector) {
      return { ok: false, stage: "selector-required", mode: "dom" };
    }
    if (options.clear) {
      await this._queryActor<boolean>(instanceId, "WebScraper:ClearInput", {
        selector,
      });
    }
    const ok = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:InputElement",
      {
        selector,
        value: text,
        typingMode: true,
        typingDelayMs: options.delayMs,
      },
    );
    return { ok: !!ok, stage: "done", mode: "dom" };
  }

  /**
   * Press keys with trusted events: one chord ("Control+A", "Shift+Tab",
   * "Enter") or several separated by spaces ("Control+A Backspace"). Goes to
   * the focused element, or to `selector` after focusing it.
   */
  public async pressKeys(
    instanceId: string,
    keys: string,
    options: { selector?: string; delayMs?: number } = {},
  ): Promise<TrustedInputResult> {
    const result = await this._queryActor<TrustedInputResult>(
      instanceId,
      "WebScraper:PressTrusted",
      { keys, selector: options.selector, delayMs: options.delayMs },
    );
    return result ?? { ok: false, stage: "no-actor" };
  }

  public getValue(
    instanceId: string,
    selector: string,
  ): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:GetValue", {
      selector,
    });
  }

  /**
   * Gets the value of a specific attribute from an element
   */
  public getAttribute(
    instanceId: string,
    selector: string,
    attributeName: string,
  ): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:GetAttribute", {
      selector,
      attributeName,
    });
  }

  /**
   * Checks if an element is visible in the viewport
   */
  public isVisible(instanceId: string, selector: string): Promise<boolean> {
    return this._queryActor<boolean>(instanceId, "WebScraper:IsVisible", {
      selector,
    }).then((r) => r ?? false);
  }

  /**
   * Checks if an element is enabled (not disabled)
   */
  public isEnabled(instanceId: string, selector: string): Promise<boolean> {
    return this._queryActor<boolean>(instanceId, "WebScraper:IsEnabled", {
      selector,
    }).then((r) => r ?? false);
  }

  /**
   * Clears the value of an input or textarea element
   */
  public async clearInput(
    instanceId: string,
    selector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:ClearInput",
      { selector },
    );
    return result;
  }

  public async submit(
    instanceId: string,
    selector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:Submit",
      {
        selector,
      },
    );

    return result;
  }

  /**
   * Selects an option in a select element
   */
  public async selectOption(
    instanceId: string,
    selector: string,
    value: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:SelectOption",
      {
        selector,
        optionValue: value,
      },
    );
    return result;
  }

  /**
   * Sets the checked state of a checkbox or radio button
   */
  public async setChecked(
    instanceId: string,
    selector: string,
    checked: boolean,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:SetChecked",
      {
        selector,
        checked,
      },
    );
    return result;
  }

  /**
   * Simulates a mouse hover over an element
   */
  public async hoverElement(
    instanceId: string,
    selector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:HoverElement",
      { selector },
    );
    return result;
  }

  /**
   * Scrolls the page to make an element visible
   */
  public async scrollToElement(
    instanceId: string,
    selector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:ScrollToElement",
      { selector },
    );
    return result;
  }

  /**
   * Gets the page title
   */
  public getPageTitle(instanceId: string): Promise<string | null> {
    return this._queryActor<string>(instanceId, "WebScraper:GetPageTitle");
  }

  /**
   * Performs a double click on an element
   */
  public async doubleClick(
    instanceId: string,
    selector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:DoubleClick",
      { selector },
    );
    return result;
  }

  /**
   * Performs a right click (context menu) on an element
   */
  public async rightClick(
    instanceId: string,
    selector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:RightClick",
      { selector },
    );
    return result;
  }

  /**
   * Focuses on an element
   */
  public async focusElement(
    instanceId: string,
    selector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:Focus",
      { selector },
    );
    return result;
  }

  /**
   * Performs a drag and drop operation between two elements
   */
  public async dragAndDrop(
    instanceId: string,
    sourceSelector: string,
    targetSelector: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:DragAndDrop",
      {
        selector: sourceSelector,
        targetSelector,
      },
    );
    return result;
  }

  /**
   * Gets all cookies for the current page
   */
  public getCookies(instanceId: string): Promise<
    Array<{
      name: string;
      value: string;
      domain?: string;
      path?: string;
      secure?: boolean;
      httpOnly?: boolean;
      sameSite?: string;
      expirationDate?: number;
    }>
  > {
    const entry = this._getEntry(instanceId);
    if (!entry) return Promise.resolve([]);
    return Promise.resolve(CookieHelper.getCookies(entry.browser));
  }

  /**
   * Sets a cookie for the current page
   */
  public async setCookie(
    instanceId: string,
    cookie: {
      name: string;
      value: string;
      domain?: string;
      path?: string;
      secure?: boolean;
      httpOnly?: boolean;
      sameSite?: "Strict" | "Lax" | "None";
      expirationDate?: number;
    },
  ): Promise<boolean | null> {
    const entry = this._getEntry(instanceId);
    if (!entry) return Promise.resolve(null);

    try {
      // Strategy 1: Services.cookies.add() (parent-process)
      if (CookieHelper.setCookieDirect(entry.browser, cookie)) {
        return true;
      }

      // Strategy 2: Actor-based fallback (content-process document.cookie)
      const uri = entry.browser.browsingContext?.currentURI;
      if (uri) {
        const cookieString = CookieHelper.buildCookieString(cookie, uri.host);
        const result = await this._queryActor<boolean>(
          instanceId,
          "WebScraper:SetCookieString",
          {
            cookieString,
            cookieName: cookie.name,
            cookieValue: cookie.value,
          },
        );
        if (result) return true;
      }

      return false;
    } catch (e) {
      console.error("TabManager: Error setting cookie:", e);
      return false;
    }
  }

  /**
   * Answer the alert/confirm/prompt open over the instance's page: OK with
   * `accept`, Cancel otherwise. Looks at both the content-prompt manager
   * (alert() from the page) and the tab-modal manager; the old code only
   * looked at the latter and never found page alerts.
   */
  private _answerDialog(instanceId: string, accept: boolean): boolean | null {
    const entry = this._getEntry(instanceId);
    if (!entry) return null;
    type DialogEl = Element & {
      acceptDialog?(): void;
      cancelDialog?(): void;
    };
    type Manager = { dialogs?: Array<{ frameContentWindow?: Window }> };
    const box = (entry.browser as XULBrowserElement & {
      tabDialogBox?: {
        getContentDialogManager?(): Manager;
        getTabDialogManager?(): Manager;
      };
    }).tabDialogBox;
    if (!box) return false;
    try {
      for (
        const manager of [
          box.getContentDialogManager?.(),
          box.getTabDialogManager?.(),
        ]
      ) {
        for (const dialog of manager?.dialogs ?? []) {
          const el = dialog.frameContentWindow?.document?.querySelector(
            "dialog",
          ) as DialogEl | null;
          if (!el) continue;
          if (accept) el.acceptDialog?.();
          else el.cancelDialog?.();
          return true;
        }
      }
    } catch (e) {
      console.warn("TabManager: could not answer dialog:", e);
    }
    return false;
  }

  /** Accepts (clicks OK on) the dialog open over the page. */
  public acceptAlert(instanceId: string): Promise<boolean | null> {
    return Promise.resolve(this._answerDialog(instanceId, true));
  }

  /** Dismisses (clicks Cancel on) the dialog open over the page. */
  public dismissAlert(instanceId: string): Promise<boolean | null> {
    return Promise.resolve(this._answerDialog(instanceId, false));
  }

  /**
   * Saves the current page as PDF and returns base64 encoded data
   */
  public async saveAsPDF(instanceId: string): Promise<string | null> {
    const entry = this._getEntry(instanceId);
    if (!entry) return null;

    try {
      const browsingContext = entry.browser
        .browsingContext as BrowsingContext & {
          print(settings: nsIPrintSettings): Promise<void>;
        };
      if (!browsingContext) return null;

      // Create a storage stream for PDF output
      const storageStream = Cc["@mozilla.org/storagestream;1"].createInstance(
        Ci.nsIStorageStream,
      );
      storageStream.init(4096, 0xffffffff);

      // Create print settings for PDF
      const printSettingsService = Cc[
        "@mozilla.org/gfx/printsettings-service;1"
      ].getService(Ci.nsIPrintSettingsService);

      const printSettings = printSettingsService.createNewPrintSettings();

      // Configure print settings
      printSettings.outputFormat = Ci.nsIPrintSettings.kOutputFormatPDF ?? 0;
      printSettings.printSilent = true;
      printSettings.showPrintProgress = false;

      // Output to stream
      printSettings.outputDestination =
        Ci.nsIPrintSettings.kOutputDestinationStream;
      printSettings.outputStream = storageStream.getOutputStream(0);

      // Initialize from printer if possible
      try {
        const defaultPrinter = printSettingsService.lastUsedPrinterName;
        if (defaultPrinter) {
          printSettings.printerName = defaultPrinter;
        } else {
          printSettings.printerName = "marionette";
        }
        printSettings.isInitializedFromPrinter = true;
        printSettings.isInitializedFromPrefs = true;
      } catch (_e) {
        printSettings.isInitializedFromPrinter = false;
        printSettings.isInitializedFromPrefs = false;
      }

      // Allow mostly read-only settings to fail silently (e.g. in headless mode)
      try {
        // Paper settings
        printSettings.paperSizeUnit = Ci.nsIPrintSettings.kPaperSizeInches ?? 0;
        printSettings.paperWidth = 8.5; // US Letter width in inches
        printSettings.paperHeight = 11; // US Letter height in inches
        printSettings.usePageRuleSizeAsPaperSize = true;

        // Margins (1cm = ~0.394 inches)
        printSettings.marginTop = 0.4;
        printSettings.marginBottom = 0.4;
        printSettings.marginLeft = 0.4;
        printSettings.marginRight = 0.4;

        // Override unwriteable margins
        printSettings.unwriteableMarginTop = 0;
        printSettings.unwriteableMarginLeft = 0;
        printSettings.unwriteableMarginBottom = 0;
        printSettings.unwriteableMarginRight = 0;

        // Background and scaling
        printSettings.printBGColors = true;
        printSettings.printBGImages = true;
        printSettings.scaling = 1.0;
        printSettings.shrinkToFit = true;

        // Clear headers and footers
        printSettings.headerStrLeft = "";
        printSettings.headerStrCenter = "";
        printSettings.headerStrRight = "";
        printSettings.footerStrLeft = "";
        printSettings.footerStrCenter = "";
        printSettings.footerStrRight = "";
      } catch (e) {
        // These settings might be read-only in some environments (headless, etc.)
        // We log but proceed, as basic PDF generation might still work.
        console.warn(
          "TabManager: Some print settings could not be applied:",
          e,
        );
      }

      // Print to stream
      await browsingContext.print(printSettings);

      // Read from storage stream
      const binaryStream = Cc[
        "@mozilla.org/binaryinputstream;1"
      ].createInstance(Ci.nsIBinaryInputStream);
      binaryStream.setInputStream(storageStream.newInputStream(0));

      const available = binaryStream.available();
      const bytes = binaryStream.readBytes(available);

      binaryStream.close();

      // Convert to base64
      const base64 = btoa(bytes);
      return base64;
    } catch (e) {
      console.warn(
        "TabManager: PDF generation partial failure (metadata/settings issue):",
        e,
      );
      return null;
    }
  }

  /**
   * Waits for network to become idle (no pending requests)
   * Delegates to shared NetworkIdleHelper using GlobalHTTPTracker polling.
   */
  public async waitForNetworkIdle(
    instanceId: string,
    timeout: number = 5000,
  ): Promise<boolean> {
    const entry = this._getEntry(instanceId);
    if (!entry) return false;

    const browser = entry.browser;

    // Wait for browsingContext to be ready (may not be available immediately after navigation)
    let bcid = browser.browsingContext?.id;
    if (!bcid) {
      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setTimeout(r, 100));
        bcid = browser.browsingContext?.id;
        if (bcid) break;
      }
      if (!bcid) {
        console.warn(
          "[TabManager] waitForNetworkIdle: browsingContext not available after waiting",
        );
        return false;
      }
    }

    return NetworkIdleHelper.waitForIdle(bcid, { timeout });
  }

  /**
   * Sets the innerHTML of an element (for contenteditable elements like rich text editors)
   */
  public async setInnerHTML(
    instanceId: string,
    selector: string,
    html: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:SetInnerHTML",
      { selector, innerHTML: html },
    );
    return result;
  }

  /**
   * Sets the textContent of an element (for contenteditable elements)
   */
  public async setTextContent(
    instanceId: string,
    selector: string,
    text: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:SetTextContent",
      { selector, textContent: text },
    );
    return result;
  }

  /**
   * Dispatches a custom event on an element (for triggering framework-specific handlers)
   */
  public async dispatchEvent(
    instanceId: string,
    selector: string,
    eventType: string,
    options?: { bubbles?: boolean; cancelable?: boolean },
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:DispatchEvent",
      { selector, eventType, eventOptions: options },
    );
    return result;
  }

  /**
   * Dispatches a text input event on an element, simulating user typing.
   * This triggers the same `beforeinput`/`input` events that many frameworks
   * listen for to update their internal state (e.g., Draft.js).
   *
   * @param instanceId - The ID of the browser instance to use.
   * @param selector - CSS selector for the target element.
   * @param text - The text value to dispatch as input.
   * @returns Promise<boolean | null> - True if successful, false on error, null if instance not found.
   */
  public async dispatchTextInput(
    instanceId: string,
    selector: string,
    text: string,
  ): Promise<boolean | null> {
    this._legacyFocus(instanceId);
    const result = await this._queryActor<boolean>(
      instanceId,
      "WebScraper:DispatchTextInput",
      { selector, text },
    );
    return result;
  }

  /**
   * Evaluates a JavaScript string in the page context.
   * Supports async/await expressions. Returns a structured result
   * with JSON-serializable values.
   */
  public evaluate(
    instanceId: string,
    script: string,
  ): Promise<
    {
      success: boolean;
      result?: unknown;
      resultType?: string;
      error?: string;
      errorType?: string;
    } | null
  > {
    return this._queryActor<
      {
        success: boolean;
        result?: unknown;
        resultType?: string;
        error?: string;
        errorType?: string;
      } | null
    >(
      instanceId,
      "WebScraper:Evaluate",
      { script },
    );
  }
}

// Export a singleton instance of the TabManager service
export const TabManagerServices = new TabManager();
