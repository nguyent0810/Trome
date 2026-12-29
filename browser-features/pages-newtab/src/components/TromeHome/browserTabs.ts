// SPDX-License-Identifier: MPL-2.0

import { pageBrowserWindow } from "./pageWindow.ts";
import type { BrowserSnapshot, TabSnapshot } from "./types.ts";

/**
 * The browser window's tabs for the "Continue" card, without any new actor:
 *
 * - The installed start page (chrome://noraneko-newtab) runs with the system
 *   principal in the parent process; it reads the tabs of its own window
 *   (see pageWindow.ts), never another or a private one.
 * - Pages that cannot see their window (the dev server) use `NRGetRecentTabs` /
 *   `NRSelectTab` when an actor provides them; otherwise the card is hidden.
 *
 * One pass over `gBrowser.tabs`, only when the page asks (on show); no timer.
 */

type TabLike = {
  label?: string;
  image?: string;
  lastAccessed?: number;
  pinned?: boolean;
  selected?: boolean;
  hidden?: boolean;
  closing?: boolean;
  group?: { id?: string } | null;
  linkedBrowser?: { currentURI?: { spec?: string } | null } | null;
};

type GroupLike = { id?: string; label?: string; color?: string };

export type BrowserWindowLike = {
  gBrowser?: {
    tabs: ArrayLike<TabLike>;
    tabGroups?: ArrayLike<GroupLike>;
    selectedTab: TabLike;
  };
  focus?: () => void;
};

type Privileged = {
  NRGetRecentTabs?: (callback: (data: string) => void) => void;
  NRSelectTab?: (key: string, callback: (data: string) => void) => void;
};

const page = globalThis as unknown as Privileged;

/** Icons that resolve locally; anything else gets a letter. */
const LOCAL_ICON =
  /^(?:data:image\/|chrome:|moz-icon:|page-icon:|cached-favicon:|moz-anno:favicon:)/;

const keys = new WeakMap<TabLike, string>();
const tabsByKey = new Map<string, WeakRef<TabLike>>();
let nextKey = 1;

function keyOf(tab: TabLike): string {
  let key = keys.get(tab);
  if (!key) {
    key = `t${nextKey++}`;
    keys.set(tab, key);
  }
  if (!tabsByKey.has(key)) tabsByKey.set(key, new WeakRef(tab));
  return key;
}

/** Plain-data copy of a window's visible tabs and tab groups. */
export function readBrowserSnapshot(win: BrowserWindowLike): BrowserSnapshot {
  const gBrowser = win.gBrowser;
  if (!gBrowser) return { tabs: [], groups: [] };
  const tabs: TabSnapshot[] = [];
  const all = Array.from(gBrowser.tabs);
  // Forget keys of tabs that are gone, so the map stays as small as the
  // window.
  const live = new Set(all);
  for (const [key, ref] of tabsByKey) {
    const tab = ref.deref();
    if (!tab || !live.has(tab)) tabsByKey.delete(key);
  }
  for (const tab of all) {
    // Hidden tabs belong to another workspace; closing ones are going away.
    if (tab.hidden || tab.closing) continue;
    const icon = tab.image ?? "";
    tabs.push({
      key: keyOf(tab),
      title: tab.label ?? "",
      url: tab.linkedBrowser?.currentURI?.spec ?? "",
      icon: LOCAL_ICON.test(icon) ? icon : "",
      lastAccessed: typeof tab.lastAccessed === "number" ? tab.lastAccessed : 0,
      groupId: tab.group?.id ?? null,
      pinned: tab.pinned === true,
      selected: tab === gBrowser.selectedTab,
    });
  }
  const groups = Array.from(gBrowser.tabGroups ?? [])
    .filter((g): g is GroupLike & { id: string } => typeof g.id === "string")
    .map((g) => ({ id: g.id, label: g.label ?? "", color: g.color ?? "" }));
  return { tabs, groups };
}

/** Switch the window to the tab behind `key`. True when it was found. */
export function selectTabInWindow(
  win: BrowserWindowLike,
  key: string,
): boolean {
  const tab = tabsByKey.get(key)?.deref();
  const gBrowser = win.gBrowser;
  if (!tab || !gBrowser || tab.closing) return false;
  if (!Array.from(gBrowser.tabs).includes(tab)) return false;
  gBrowser.selectedTab = tab;
  win.focus?.();
  return true;
}

function browserWindow(): BrowserWindowLike | null {
  return pageBrowserWindow<BrowserWindowLike>();
}

function callActor<T>(
  invoke: (callback: (data: string) => void) => void,
  parse: (data: unknown) => T,
): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 3000);
    try {
      invoke((data) => {
        clearTimeout(timer);
        try {
          resolve(parse(JSON.parse(data)));
        } catch {
          resolve(null);
        }
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

function isSnapshot(value: unknown): value is BrowserSnapshot {
  const v = value as BrowserSnapshot | null;
  return !!v && Array.isArray(v.tabs) && Array.isArray(v.groups);
}

/** Tabs of the current window, or null when this page cannot see them. */
export async function fetchBrowserSnapshot(): Promise<BrowserSnapshot | null> {
  const win = browserWindow();
  if (win) return readBrowserSnapshot(win);
  const get = page.NRGetRecentTabs;
  if (typeof get !== "function") return null;
  return await callActor(
    (cb) => get(cb),
    (data) => (isSnapshot(data) ? data : null),
  );
}

/** Switch to a tab from the last snapshot. */
export async function selectTab(key: string): Promise<boolean> {
  const win = browserWindow();
  if (win) return selectTabInWindow(win, key);
  const select = page.NRSelectTab;
  if (typeof select !== "function") return false;
  return (await callActor(
    (cb) => select(key, cb),
    (data) => (data as { selected?: unknown } | null)?.selected === true,
  )) ?? false;
}
