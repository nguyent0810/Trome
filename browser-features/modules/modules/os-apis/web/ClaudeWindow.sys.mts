/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The Claude window: one browser window, same profile, where the OS API
 * (and the Trome MCP server on top of it) opens its tabs.
 *
 * It opens minimized and never takes the OS foreground from the user: on
 * Windows it is minimized with SW_SHOWMINNOACTIVE and the window that had
 * the foreground gets it back if opening moved it. It is marked so the user
 * recognises it (`trome-claude-window` on the root, "Claude · " title
 * prefix, accent border from chrome/common/claude-window/style.css), its
 * tabs never sleep, and the tray never shows it. Closing it is fine; the
 * next call opens a new one.
 *
 * It stays out of the user's way:
 * - the window the user had in front keeps its place in BrowserWindowTracker's
 *   order, so links from other apps and new windows never pick the Claude
 *   window, and panel preloading skips it;
 * - it is never part of the next session: it carries a SessionStore tag,
 *   and at the next startup tagged windows are closed when the user has a
 *   window of their own (the mark itself is never restored, because session
 *   restore may put a window's state into the first window);
 * - when the user closes their last window (without the tray keeping it),
 *   the Claude window closes first, so the user's window is the one the
 *   session keeps and Trome quits as it would without it.
 */

import { CLAUDE_WINDOW_ATTR } from "../../os-server/trome/defines.ts";

const { BrowserWindowTracker } = ChromeUtils.importESModule(
  "resource:///modules/BrowserWindowTracker.sys.mjs",
);
const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs",
);
const { SessionStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs",
);

/** SessionStore tag of Claude windows; tagged windows are dropped on restore. */
export const SESSION_TAG = "trome-claude-window";
/** A Claude window that has not loaded within this time counts as failed. */
export const OPEN_TIMEOUT_MS = 15_000;

export { CLAUDE_WINDOW_ATTR };
export const CLAUDE_TITLE_PREFIX = "Claude · ";

export type WindowState = "minimized" | "normal" | "maximized" | "fullscreen";

export interface WindowInfo {
  windowId: string;
  isClaude: boolean;
  state: WindowState;
  tabCount: number;
  focused: boolean;
}

export interface ClaudeWindowResult {
  windowId: string;
  created: boolean;
  state: WindowState;
}

type Tab = Element & { undiscardable?: boolean; linkedBrowser?: Element };

export type BrowserWindow = Window & {
  gBrowser: {
    tabs: Tab[];
    tabContainer: EventTarget;
    getWindowTitleForBrowser(browser: Element): string;
    updateTitlebar(): void;
    selectedBrowser: Element;
  };
  docShell: nsIDocShell;
  windowState: number;
  STATE_MINIMIZED: number;
  STATE_MAXIMIZED: number;
  STATE_FULLSCREEN: number;
  minimize(): void;
  restore(): void;
};

// js-ctypes values are untyped.
// deno-lint-ignore no-explicit-any
type CType = any;

const SW_SHOWMINNOACTIVE = 7;
const SW_SHOWNOACTIVATE = 4;
const HWND_NOTOPMOST = -2;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;

interface Win32 {
  GetForegroundWindow(): CType;
  SetForegroundWindow(hwnd: CType): number;
  ShowWindow(hwnd: CType, cmd: number): number;
  IsWindow(hwnd: CType): number;
  SetWindowPos(
    hwnd: CType,
    after: CType,
    x: number,
    y: number,
    cx: number,
    cy: number,
    flags: number,
  ): number;
}

let win32Cache: Win32 | null | undefined;

/** user32 through js-ctypes on Windows; null elsewhere. */
function win32(): Win32 | null {
  if (win32Cache !== undefined) return win32Cache;
  win32Cache = null;
  if (Services.appinfo.OS !== "WINNT") return null;
  try {
    const { ctypes } = ChromeUtils.importESModule(
      "resource://gre/modules/ctypes.sys.mjs",
    );
    const user32 = ctypes.open("user32.dll");
    const { voidptr_t: PTR, int32_t: INT } = ctypes;
    const u = (name: string, ...types: CType[]) =>
      user32.declare(name, ctypes.winapi_abi, ...types);
    win32Cache = {
      GetForegroundWindow: u("GetForegroundWindow", PTR),
      SetForegroundWindow: u("SetForegroundWindow", INT, PTR),
      ShowWindow: u("ShowWindow", INT, PTR, INT),
      IsWindow: u("IsWindow", INT, PTR),
      SetWindowPos: u(
        "SetWindowPos",
        INT,
        PTR,
        PTR,
        INT,
        INT,
        INT,
        INT,
        ctypes.uint32_t,
      ),
    };
  } catch (e) {
    console.warn("[ClaudeWindow] user32 unavailable:", e);
  }
  return win32Cache;
}

/** Native window handle of a chrome window (HWND on Windows). */
export function nativeHandle(win: Window): CType | null {
  try {
    const { ctypes } = ChromeUtils.importESModule(
      "resource://gre/modules/ctypes.sys.mjs",
    );
    const base = (win as BrowserWindow).docShell.treeOwner
      .QueryInterface!(Ci.nsIInterfaceRequestor)
      .getInterface!(Ci.nsIBaseWindow) as unknown as { nativeHandle: string };
    return ctypes.voidptr_t(ctypes.UInt64(base.nativeHandle));
  } catch {
    return null;
  }
}

/** The OS foreground window as a number (0 when unknown or not Windows). */
export function foregroundWindowAddress(): string {
  const api = win32();
  if (!api) return "0";
  try {
    const { ctypes } = ChromeUtils.importESModule(
      "resource://gre/modules/ctypes.sys.mjs",
    );
    return ctypes.cast(api.GetForegroundWindow(), ctypes.uintptr_t).value
      .toString();
  } catch {
    return "0";
  }
}

export function windowId(win: Window): string {
  return String(
    (win as unknown as { docShell?: { outerWindowID: number } }).docShell
      ?.outerWindowID ?? 0,
  );
}

export function windowState(win: Window): WindowState {
  const w = win as BrowserWindow;
  switch (w.windowState) {
    case w.STATE_MINIMIZED:
      return "minimized";
    case w.STATE_MAXIMIZED:
      return "maximized";
    case w.STATE_FULLSCREEN:
      return "fullscreen";
    default:
      return "normal";
  }
}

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

/** Ordinary browser windows (no web panel windows), open ones only. */
export function browserWindows(): BrowserWindow[] {
  const out: BrowserWindow[] = [];
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const w = win as unknown as BrowserWindow;
    if (!w.closed && w.gBrowser && !isWebPanelWindow(w)) out.push(w);
  }
  return out;
}

/**
 * Outer window ids of Claude windows, known from the moment they are opened
 * (the root attribute only exists once browser.xhtml has loaded, and
 * features such as the panel sidebar ask earlier).
 */
const claudeOuterIds = new Set<string>();

export function isClaudeWindow(win: Window | null | undefined): boolean {
  if (!win) return false;
  if (win.document?.documentElement?.hasAttribute(CLAUDE_WINDOW_ATTR)) {
    return true;
  }
  try {
    return claudeOuterIds.has(windowId(win));
  } catch {
    return false;
  }
}

type CloseWindowFn = (
  close: boolean,
  promptFunction?: (() => boolean) | null,
  source?: string,
) => boolean;

type ClosableWindow = BrowserWindow & {
  closeWindow?: CloseWindowFn;
  skipNextCanClose?: boolean;
};

function isPrivate(win: Window): boolean {
  try {
    const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
      "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
    );
    return PrivateBrowsingUtils.isWindowPrivate(win);
  } catch {
    return false;
  }
}

class ClaudeWindowService {
  private opening: Promise<ClaudeWindowResult> | null = null;
  private adopted = new WeakSet<Window>();

  /** The open Claude window, if any. */
  find(): BrowserWindow | null {
    return browserWindows().find((w) => isClaudeWindow(w)) ?? null;
  }

  /**
   * Mark `win` as the Claude window: attribute, title prefix, and tabs that
   * never sleep. Idempotent.
   */
  adopt(win: Window): void {
    const w = win as BrowserWindow;
    claudeOuterIds.add(windowId(w));
    w.document.documentElement.setAttribute(CLAUDE_WINDOW_ATTR, "true");
    this.tagSession(w);
    if (this.adopted.has(w)) return;
    const gBrowser = w.gBrowser;
    if (!gBrowser) return;
    this.adopted.add(w);
    {
      const original = gBrowser.getWindowTitleForBrowser.bind(gBrowser);
      gBrowser.getWindowTitleForBrowser = (browser: Element) =>
        CLAUDE_TITLE_PREFIX + original(browser);
      try {
        gBrowser.updateTitlebar();
      } catch {
        // No selected browser yet.
      }
      // Tabs here never sleep: Trome's sleeper and Firefox's low-memory
      // unloader both skip undiscardable tabs.
      for (const tab of gBrowser.tabs) tab.undiscardable = true;
      gBrowser.tabContainer.addEventListener("TabOpen", (event: Event) => {
        (event.target as Tab).undiscardable = true;
      });
    }
  }

  /**
   * The Claude window, opened minimized if there is none. `show` restores it
   * without activating it.
   */
  async ensure(options: { show?: boolean } = {}): Promise<ClaudeWindowResult> {
    let result: ClaudeWindowResult;
    const existing = this.find();
    if (existing) {
      result = {
        windowId: windowId(existing),
        created: false,
        state: "normal",
      };
    } else {
      this.opening ??= this.open().finally(() => {
        this.opening = null;
      });
      result = await this.opening;
    }
    const win = this.find();
    if (!win) throw new Error("Claude window could not be opened");
    if (options.show) this.show(win);
    result.state = windowState(win);
    return result;
  }

  /** Restore without taking the foreground where the OS lets us. */
  show(win: BrowserWindow): void {
    const api = win32();
    const hwnd = api ? nativeHandle(win) : null;
    if (api && hwnd) {
      api.ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    } else if (win.windowState === win.STATE_MINIMIZED) {
      win.restore();
    }
  }

  /** Minimize without activating anything. */
  minimize(win: BrowserWindow): void {
    const api = win32();
    const hwnd = api ? nativeHandle(win) : null;
    if (api && hwnd) {
      api.ShowWindow(hwnd, SW_SHOWMINNOACTIVE);
    } else {
      win.minimize();
    }
  }

  /** Tag for SessionStore (dropped at the next startup). */
  private tagSession(win: Window): void {
    try {
      if (SessionStore.getCustomWindowValue(win, SESSION_TAG) !== "1") {
        SessionStore.setCustomWindowValue(win, SESSION_TAG, "1");
      }
    } catch {
      // Not tracked by SessionStore yet; tagged again after delayed startup.
    }
  }

  private async open(): Promise<ClaudeWindowResult> {
    this.installWatchers();
    const api = win32();
    const foreground = api ? api.GetForegroundWindow() : null;
    const previous = Services.focus.activeWindow as Window | null;
    const recent =
      browserWindows().find((w) =>
        w === Services.wm.getMostRecentWindow("navigator:browser")
      ) ?? null;

    const args = Cc["@mozilla.org/supports-string;1"].createInstance(
      Ci.nsISupportsString,
    );
    args.data = "about:blank";
    // On Windows, Gecko shows an "alwaysontop" window with SW_SHOWNOACTIVATE
    // instead of SW_SHOWNORMAL, so the new window never takes the focus
    // from the user's window (without it the user's window lost activation
    // for ~120 ms). The topmost flag is dropped right after load.
    const win = BrowserWindowTracker.openWindow({
      args,
      features: api ? "alwaysontop" : undefined,
    }) as BrowserWindow;
    const id = windowId(win);
    claudeOuterIds.add(id);

    // Everything below may never happen if the window is closed or fails
    // to start: race each step against that and a timeout, and always
    // remove the listeners.
    const cleanups: Array<() => void> = [];
    const failed = new Promise<never>((_resolve, reject) => {
      const onClosed = (subject: unknown) => {
        if (subject === win) {
          reject(new Error("Claude window was closed while opening"));
        }
      };
      Services.obs.addObserver(onClosed, "domwindowclosed");
      cleanups.push(() =>
        Services.obs.removeObserver(onClosed, "domwindowclosed")
      );
      const timer = setTimeout(
        () => reject(new Error("Claude window did not open in time")),
        OPEN_TIMEOUT_MS,
      );
      cleanups.push(() => clearTimeout(timer));
    });
    failed.catch(() => {});
    const startedUp = new Promise<void>((resolve) => {
      const observer = (subject: unknown) => {
        if (subject === win) resolve();
      };
      Services.obs.addObserver(observer, "browser-delayed-startup-finished");
      cleanups.push(() =>
        Services.obs.removeObserver(
          observer,
          "browser-delayed-startup-finished",
        )
      );
    });
    const loaded = new Promise<void>((resolve) => {
      win.addEventListener("load", () => resolve(), { once: true });
    });

    try {
      await Promise.race([loaded, failed]);
      // Marked as soon as the browser document is there, so nothing (tray,
      // tab sleeper, CSS) sees it unmarked.
      this.adopt(win);
      this.minimize(win);
      this.dropTopmost(win);
      this.giveForegroundBack(win, foreground, previous);
      this.keepOrder(recent);

      await Promise.race([startedUp, failed]);
      this.adopt(win);
      // Showing can be late on a busy machine: minimize once more and make
      // sure the user's window kept the foreground and its place.
      await Promise.race([new Promise((r) => setTimeout(r, 50)), failed]);
      if (windowState(win) !== "minimized") this.minimize(win);
      this.giveForegroundBack(win, foreground, previous);
      this.keepOrder(recent);
      return { windowId: id, created: true, state: windowState(win) };
    } catch (e) {
      claudeOuterIds.delete(id);
      try {
        if (!win.closed) win.close();
      } catch {
        // Already gone.
      }
      throw e;
    } finally {
      for (const cleanup of cleanups) cleanup();
    }
  }

  /**
   * Put the user's window back at the front of the window order. A new
   * window is registered as the most recent one even though it was never
   * activated, and getMostRecentWindow()/getTopWindow() decide where links
   * from other apps, new tabs and panel preloading go.
   */
  private keepOrder(recent: Window | null): void {
    if (!recent || recent.closed || isClaudeWindow(recent)) return;
    // Services.wm keeps its own order by activation timestamp; a new window
    // gets the active window's timestamp, so getMostRecentWindow() may
    // return the Claude window until the user activates a window again.
    // updateWindowTimeStamp() would fix that but is not scriptable.
    try {
      const top = BrowserWindowTracker.orderedWindows[0];
      if (top && top !== recent) {
        // No public reorder API: re-tracking puts the window at the front.
        BrowserWindowTracker.untrackForTestsOnly(recent);
        BrowserWindowTracker.track(recent);
      }
    } catch (e) {
      console.warn("[ClaudeWindow] could not reorder windows:", e);
    }
  }

  private watchersInstalled = false;

  /**
   * Once per session, when a Claude window first opens: close it before the
   * user's last window closes (so the session keeps the user's window), and
   * do the same for windows opened later.
   */
  private installWatchers(): void {
    if (this.watchersInstalled) return;
    this.watchersInstalled = true;
    for (const w of browserWindows()) this.wrapClose(w);
    Services.obs.addObserver((subject: unknown) => {
      const win = subject as Window;
      win.addEventListener("load", () => {
        if ((win as BrowserWindow).gBrowser) {
          this.wrapClose(win as BrowserWindow);
        }
      }, { once: true });
    }, "domwindowopened");
  }

  private wrapped = new WeakSet<Window>();

  private wrapClose(win: BrowserWindow): void {
    const w = win as ClosableWindow;
    if (this.wrapped.has(w) || typeof w.closeWindow !== "function") return;
    this.wrapped.add(w);
    const original = w.closeWindow;
    w.closeWindow = (close, promptFunction, source) => {
      // The inner function decides (the tray may hide the window instead
      // and return false); only a window that really goes matters.
      const goes = original.call(w, close, promptFunction, source);
      if (goes) this.beforeUserWindowCloses(w);
      return goes;
    };
  }

  /** Close the Claude window when `closing` is the user's last window. */
  beforeUserWindowCloses(closing: Window): void {
    if (isClaudeWindow(closing) || isPrivate(closing)) return;
    const others = browserWindows().filter((w) =>
      w !== closing && !isClaudeWindow(w) && !isPrivate(w)
    );
    if (others.length > 0) return;
    for (const claude of browserWindows().filter((w) => isClaudeWindow(w))) {
      const c = claude as ClosableWindow;
      // Claude's pages may ask "leave this page?"; it must not block the
      // user's close, so skip that check.
      c.skipNextCanClose = true;
      c.close();
    }
  }

  /**
   * At startup, after session restore: close windows restored from a
   * Claude window of the last session, if the user has a window of their
   * own. A tagged window that is the only one left is untagged and kept:
   * it is never closed from under the user.
   */
  dropRestoredClaudeWindows(): void {
    const wins = browserWindows();
    const tagged = wins.filter((w) =>
      !claudeOuterIds.has(windowId(w)) &&
      (() => {
        try {
          return SessionStore.getCustomWindowValue(w, SESSION_TAG) === "1";
        } catch {
          return false;
        }
      })()
    );
    if (tagged.length === 0) return;
    const userWindows = wins.filter((w) =>
      !tagged.includes(w) && !claudeOuterIds.has(windowId(w))
    );
    for (const w of tagged) {
      if (userWindows.length > 0) {
        const c = w as ClosableWindow;
        c.skipNextCanClose = true;
        c.close();
      } else {
        try {
          SessionStore.deleteCustomWindowValue(w, SESSION_TAG);
        } catch {
          // ignore
        }
      }
    }
  }

  /** Undo "alwaysontop" at the OS level, without activating. */
  private dropTopmost(win: BrowserWindow): void {
    const api = win32();
    const hwnd = api ? nativeHandle(win) : null;
    if (!api || !hwnd) return;
    try {
      const { ctypes } = ChromeUtils.importESModule(
        "resource://gre/modules/ctypes.sys.mjs",
      );
      api.SetWindowPos(
        hwnd,
        // HWND_NOTOPMOST is (HWND)-2.
        ctypes.cast(ctypes.intptr_t(HWND_NOTOPMOST), ctypes.voidptr_t),
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
      );
    } catch (e) {
      console.warn("[ClaudeWindow] could not drop topmost:", e);
    }
  }

  /** If opening `win` took the foreground, hand it back. */
  private giveForegroundBack(
    win: Window,
    foreground: CType | null,
    previous: Window | null,
  ): void {
    const api = win32();
    if (api && foreground && !foreground.isNull()) {
      try {
        const now = api.GetForegroundWindow();
        const ours = nativeHandle(win);
        const changed = now.toString() !== foreground.toString();
        if (
          changed && api.IsWindow(foreground) &&
          (!ours || now.toString() === ours.toString() || now.isNull())
        ) {
          api.SetForegroundWindow(foreground);
        }
      } catch (e) {
        console.warn("[ClaudeWindow] could not restore foreground:", e);
      }
      return;
    }
    if (previous && previous !== win && !previous.closed) {
      if (Services.focus.activeWindow === win) previous.focus();
    }
  }

  /** Window to open an OS API tab in: "claude", "user", or a windowId. */
  async resolve(target: string | undefined): Promise<BrowserWindow> {
    if (target === "claude") {
      await this.ensure();
      const win = this.find();
      if (win) return win;
      throw new Error("Claude window could not be opened");
    }
    const wins = browserWindows();
    if (target && target !== "user") {
      const byId = wins.find((w) => windowId(w) === target);
      if (!byId) throw new Error(`Window not found: ${target}`);
      return byId;
    }
    // "user" (and the old default): the most recent non-Claude window.
    const recent = Services.wm.getMostRecentWindow("navigator:browser") as
      | BrowserWindow
      | null;
    if (recent && !isClaudeWindow(recent) && wins.includes(recent)) {
      return recent;
    }
    const user = wins.find((w) => !isClaudeWindow(w));
    if (user) return user;
    if (wins[0]) return wins[0];
    throw new Error("Could not get browser window.");
  }

  list(): WindowInfo[] {
    const active = Services.focus.activeWindow;
    this.find();
    return browserWindows().map((w) => ({
      windowId: windowId(w),
      isClaude: isClaudeWindow(w),
      state: windowState(w),
      tabCount: w.gBrowser.tabs.length,
      focused: active === w,
    }));
  }
}

export const ClaudeWindow = new ClaudeWindowService();

/**
 * Called once at startup by chrome/common/claude-window (which every window
 * loads): drop Claude windows restored from the last session.
 */
let restoreWatched = false;
export function watchSessionRestore(): void {
  if (restoreWatched) return;
  restoreWatched = true;
  const run = () => {
    try {
      ClaudeWindow.dropRestoredClaudeWindows();
    } catch (e) {
      console.warn("[ClaudeWindow] could not drop restored windows:", e);
    }
  };
  SessionStore.promiseAllWindowsRestored.then(run, () => {});
}
