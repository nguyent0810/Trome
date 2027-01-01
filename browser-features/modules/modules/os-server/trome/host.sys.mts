/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Where the `/trome` routes find the browser: the window whose sidebar app
 * bar they drive, the Claude window, TabManagerServices and privileged
 * evaluation. Kept apart from the routes so tests can replace each part.
 */

import type { RailWindow, TabAttacher, TromeRouteDeps } from "./types.ts";

/** Attribute agent A1 puts on the Claude window's root element. */
export const CLAUDE_WINDOW_ATTR = "trome-claude-window";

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
 * The window whose app bar the routes drive: the user's most recent window
 * with the rail published; the Claude window only when no other has one.
 */
export function findRailWindow(): RailWindow | null {
  const withRail = browserWindows().filter((win) =>
    typeof (win as RailWindow).floorpPanelSidebarAppDetails === "function"
  ) as RailWindow[];
  return withRail.find((win) => !isClaudeWindow(win)) ?? withRail[0] ?? null;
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

/** JSON-safe copy of an evaluation result. */
export function toJsonSafe(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "function") return String(value);
  if (typeof value === "bigint") return value.toString();
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : JSON.parse(text);
  } catch {
    return String(value);
  }
}

/**
 * Evaluate privileged JavaScript with a browser window as the global
 * (`gBrowser`, `Services`, `document` of the chrome). The completion value
 * is the result; a returned promise is awaited.
 */
export async function evalInChrome(
  code: string,
  win: Window | null,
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
    code,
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
  railWindow: findRailWindow,
  claudeWindowId: findClaudeWindowId,
  tabManager: () => TabManagerModule().TabManagerServices,
  boolPref: (name, fallback) => Services.prefs.getBoolPref(name, fallback),
  intPref: (name, fallback) => Services.prefs.getIntPref(name, fallback),
  chromeEval: (code) =>
    evalInChrome(
      code,
      findRailWindow() ??
        (Services.wm.getMostRecentWindow("navigator:browser") as Window | null),
    ),
  attachLoadTimeoutMs: 20_000,
};
