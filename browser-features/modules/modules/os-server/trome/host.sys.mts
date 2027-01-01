/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Where the `/trome` routes find the browser: the windows whose sidebar app
 * bars they drive (each window loads its own copy of an app), the Claude
 * window, TabManagerServices, privileged evaluation and the holds that keep
 * attached apps awake. Kept apart from the routes so tests can replace each
 * part.
 */

import { CLAUDE_WINDOW_ATTR, OS_INSTANCE_DESTROYED_TOPIC } from "./defines.ts";
import type {
  ChromeEvalOptions,
  RailWindow,
  TabAttacher,
  TromeRouteDeps,
} from "./types.ts";

export { CLAUDE_WINDOW_ATTR };

/** Root attribute of an app's pop-out window (panel-sidebar popped-out.ts). */
const POPPED_PANEL_ATTR = "trome-popped-panel";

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

function isClaudeWindow(win: Window): boolean {
  return win.document?.documentElement?.hasAttribute(CLAUDE_WINDOW_ATTR) ??
    false;
}

function isPopOutWindow(win: Window): boolean {
  return win.document?.documentElement?.hasAttribute(POPPED_PANEL_ATTR) ??
    false;
}

/** Ordinary browser windows, the most recently used first. */
function browserWindows(): Window[] {
  const all: Window[] = [];
  const enumerator = Services.wm.getEnumerator(
    "navigator:browser",
  ) as nsISimpleEnumerator;
  while (enumerator.hasMoreElements()) {
    const win = enumerator.getNext() as Window;
    if (win && !win.closed && !isWebPanelWindow(win)) all.push(win);
  }
  const recent = Services.wm.getMostRecentWindow("navigator:browser") as
    | Window
    | null;
  return recent && all.includes(recent)
    ? [recent, ...all.filter((win) => win !== recent)]
    : all;
}

/**
 * Windows whose app bar the routes drive, most recent first. The Claude
 * window and pop-out windows are never among them.
 */
export function findRailWindows(): RailWindow[] {
  return browserWindows().filter((win) =>
    !isClaudeWindow(win) && !isPopOutWindow(win) &&
    typeof (win as RailWindow).floorpPanelSidebarAppDetails === "function"
  ) as RailWindow[];
}

/** The user's most recent window with an app bar. */
export function findRailWindow(): RailWindow | null {
  return findRailWindows()[0] ?? null;
}

/**
 * The window that holds app `id`: where its page is loaded, else the
 * preload owner (it loads kept chat apps), else the most recent.
 */
export function windowForApp(
  windows: readonly RailWindow[],
  id: string,
): RailWindow | null {
  return windows.find((win) => !!win.floorpPanelSidebarContentBrowser?.(id)) ??
    windows.find((win) => win.floorpPanelPreloadOwner) ??
    windows[0] ?? null;
}

/** Same id as TabManagerServices gives windows (outer window id). */
export function windowIdOf(win: Window): string {
  return String(
    (win as unknown as { docShell?: { outerWindowID: number } }).docShell
      ?.outerWindowID ?? 0,
  );
}

export function findClaudeWindowId(): string | null {
  const win = browserWindows().find(isClaudeWindow);
  return win ? windowIdOf(win) : null;
}

// -- Holds of attached apps ----------------------------------------------------

/** instanceId -> app id, for every app held for an attached instance. */
const holds = new Map<string, string>();
let holdObserver:
  | { observe(s: unknown, t: string, data: string): void }
  | null = null;

function setHeldEverywhere(id: string, on: boolean): void {
  for (const win of findRailWindows()) {
    try {
      // Held only where it is loaded; released everywhere.
      if (!on || win.floorpPanelSidebarContentBrowser?.(id)) {
        win.floorpPanelSidebarHold?.(id, on);
      }
    } catch (error) {
      console.error("[trome] hold failed:", error);
    }
  }
}

/** Forget instance `instanceId`; release its app when nothing else holds it. */
export function releaseInstance(instanceId: string): void {
  const id = holds.get(instanceId);
  if (id === undefined) return;
  holds.delete(instanceId);
  if (![...holds.values()].includes(id)) setHeldEverywhere(id, false);
}

/** Release app `id` whatever holds it (it was put to sleep). */
export function releaseApp(id: string): void {
  for (const [instanceId, appId] of [...holds]) {
    if (appId === id) holds.delete(instanceId);
  }
  setHeldEverywhere(id, false);
}

/**
 * Keep app `id` awake in `win` while instance `instanceId` lives. The core
 * fires OS_INSTANCE_DESTROYED_TOPIC (data: instance id) when it ends.
 */
export function holdForInstance(
  win: RailWindow,
  id: string,
  instanceId: string,
): void {
  if (!holdObserver) {
    holdObserver = {
      observe: (_s, _t, data) => releaseInstance(data),
    };
    Services.obs.addObserver(
      holdObserver as unknown as nsIObserver,
      OS_INSTANCE_DESTROYED_TOPIC,
    );
  }
  holds.set(instanceId, id);
  win.floorpPanelSidebarHold?.(id, true);
}

export function heldInstances(): ReadonlyMap<string, string> {
  return holds;
}

// -- Privileged evaluation -----------------------------------------------------

/** Longest outerHTML kept for a DOM node result. */
const NODE_HTML_CHARS = 2000;

type ErrorLike = { name?: unknown; message: string; stack?: unknown };

/** An Error, also from another compartment (instanceof fails there). */
export function isErrorLike(value: unknown): value is ErrorLike {
  return !!value && typeof value === "object" &&
    typeof (value as ErrorLike).message === "string" &&
    ("stack" in (value as object) || "name" in (value as object));
}

type NodeLike = { nodeName: string; nodeType: number; outerHTML?: string };

function isNodeLike(value: unknown): value is NodeLike {
  return !!value && typeof value === "object" &&
    typeof (value as NodeLike).nodeName === "string" &&
    typeof (value as NodeLike).nodeType === "number";
}

/** Text of an error thrown by evaluated code (any compartment). */
export function describeError(error: unknown): string {
  if (isErrorLike(error)) {
    const name = typeof error.name === "string" ? error.name : "Error";
    const stack = typeof error.stack === "string" && error.stack
      ? `\n${error.stack}`
      : "";
    return `${name}: ${error.message}${stack}`;
  }
  return String(error);
}

/** JSON-safe copy of an evaluation result. */
export function toJsonSafe(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "function") return String(value);
  if (typeof value === "bigint") return value.toString();
  if (isNodeLike(value)) {
    const html = typeof value.outerHTML === "string" ? value.outerHTML : "";
    return {
      nodeName: value.nodeName,
      ...(html
        ? {
          outerHTML: html.length > NODE_HTML_CHARS
            ? `${html.slice(0, NODE_HTML_CHARS)}…`
            : html,
        }
        : {}),
    };
  }
  if (isErrorLike(value)) {
    return {
      name: typeof value.name === "string" ? value.name : "Error",
      message: value.message,
      ...(typeof value.stack === "string" ? { stack: value.stack } : {}),
    };
  }
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : JSON.parse(text);
  } catch {
    return String(value);
  }
}

/** The code run for `async: true`: top-level await and return allowed. */
export function wrapAsync(code: string): string {
  return `(async () => {\n${code}\n})()`;
}

/**
 * Evaluate privileged JavaScript with a browser window as the global
 * (`gBrowser`, `Services`, `document` of the chrome). The completion value
 * is the result; a returned promise is awaited. With `async: true` the code
 * is the body of an async function (`await`, `return`).
 */
export async function evalInChrome(
  code: string,
  win: Window | null,
  options: ChromeEvalOptions = {},
): Promise<unknown> {
  const sandbox = Cu.Sandbox(
    Services.scriptSecurityManager.getSystemPrincipal(),
    {
      sandboxName: "trome-chrome-eval",
      wantXrays: false,
      wantGlobalProperties: ["fetch", "URL", "TextEncoder", "TextDecoder"],
      ...(win ? { sandboxPrototype: win } : {}),
    },
  ) as unknown as Record<string, unknown>;
  sandbox.Services = Services;
  sandbox.ChromeUtils = ChromeUtils;
  let result: unknown = Cu.evalInSandbox(
    options.async ? wrapAsync(code) : code,
    sandbox as unknown as object,
    "latest",
    "trome-chrome-eval",
    1,
  );
  if (
    result && typeof (result as { then?: unknown }).then === "function"
  ) {
    result = await (result as Promise<unknown>);
  }
  return result;
}

const TabManagerModule = () =>
  ChromeUtils.importESModule(
    "resource://noraneko/modules/os-apis/web/TabManagerServices.sys.mjs",
  ) as { TabManagerServices: TabAttacher };

export const defaultTromeDeps: TromeRouteDeps = {
  railWindows: findRailWindows,
  claudeWindowId: findClaudeWindowId,
  tabManager: () => TabManagerModule().TabManagerServices,
  boolPref: (name, fallback) => Services.prefs.getBoolPref(name, fallback),
  intPref: (name, fallback) => Services.prefs.getIntPref(name, fallback),
  chromeEval: (code, options) =>
    evalInChrome(
      code,
      findRailWindow() ??
        (Services.wm.getMostRecentWindow("navigator:browser") as Window | null),
      options,
    ),
  attachLoadTimeoutMs: 20_000,
};
