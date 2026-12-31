/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Which apps run in a floating window ("Tách ra cửa sổ nổi"), for every
 * browser window at once.
 *
 * The floating window itself is the record: its root carries the panel id
 * in POPPED_PANEL_ATTR, so the state is shared by all windows, needs no
 * module of its own, and ends when the window closes, however it closes.
 * While an app is popped out, no sidebar loads it: the rail click and
 * "pop out" again focus the floating window, and preloads skip it.
 */

import type { PoppedOutEvent } from "./type.ts";

/** On the floating window's root: the id of the panel it runs. */
export const POPPED_PANEL_ATTR = "trome-popped-panel";

/**
 * Notified with the panel id when an app pops out: every window unloads
 * its sidebar copy (see panel-sidebar.tsx).
 */
export const POPPED_OUT_TOPIC = "trome-panel-popped-out";

/**
 * Notified with the panel id when a pop-out fails: every window loads back
 * the kept copy it dropped (see panel-sidebar.tsx).
 */
export const POPPED_IN_TOPIC = "trome-panel-popped-in";

/**
 * On the floating window's root, why it closed without ending the app:
 * "tab" (put back as a tab) or "quit" (the browser quits; nothing reloads).
 */
export const POPPED_KEEP_ATTR = "trome-popped-keep";

/**
 * The panel id whose floating window just closed and whose sidebar copies
 * should come back, or null. Read by every window from its own
 * "domwindowclosed" observer, so it works whichever windows are still
 * open, including after the window the app was popped from has closed.
 */
export function panelToRestoreOnClose(closed: unknown): string | null {
  const root = (closed as Window | null)?.document?.documentElement;
  const panelId = root?.getAttribute(POPPED_PANEL_ATTR);
  if (!panelId || root?.hasAttribute(POPPED_KEEP_ATTR)) return null;
  return panelId;
}

/**
 * The apps running in a floating window after `event`. An app counts from
 * the moment it pops out (its sidebar copy goes then), until the pop-out
 * fails or its window closes, put back as a tab included.
 */
export function nextPoppedOut(
  ids: ReadonlySet<string>,
  event: PoppedOutEvent,
): ReadonlySet<string> {
  const { panelId } = event;
  if (panelId === null) return ids;
  const has = ids.has(panelId);
  if (event.kind === "out") {
    return has ? ids : new Set([...ids, panelId]);
  }
  if (!has) return ids;
  const next = new Set(ids);
  next.delete(panelId);
  return next;
}

/** Whether this runtime can pop apps out (Gecko's Mini Window is on). */
export function canPopOut(): boolean {
  return Services.prefs.getBoolPref("browser.mini-window.enabled", false);
}

/** The floating window `panelId` runs in, from any window, or null. */
export function poppedOutWindow(panelId: string): Window | null {
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const window = win as unknown as Window;
    if (
      !window.closed &&
      window.document?.documentElement?.getAttribute(POPPED_PANEL_ATTR) ===
        panelId
    ) {
      return window;
    }
  }
  return null;
}

/** Bring the app's floating window forward; false when it has none. */
export function focusPoppedOut(panelId: string): boolean {
  const floating = poppedOutWindow(panelId);
  if (!floating) return false;
  floating.focus();
  return true;
}

/** A Mini Window: the window Gecko opens for a popped-out tab. */
export function isMiniWindow(win: Window): boolean {
  const root = win.document?.documentElement;
  if (root?.hasAttribute("mini-window")) return true;
  // Set by browser-init during load; the tab it adopts says so earlier.
  const init = (win as Window & {
    gBrowserInit?: { getTabToAdopt?: () => Element | null };
  }).gBrowserInit;
  try {
    return !!init?.getTabToAdopt?.()?.hasAttribute?.("mini-window");
  } catch {
    return false;
  }
}
