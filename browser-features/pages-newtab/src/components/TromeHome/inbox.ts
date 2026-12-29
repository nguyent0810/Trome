// SPDX-License-Identifier: MPL-2.0

import { pageBrowserWindow } from "./pageWindow.ts";

/**
 * The "Open Inbox · Alt+0" link. The Inbox (Hộp Tin) belongs to the panel
 * sidebar and may not exist in this build, so the link only shows when one
 * of these is a function:
 *
 * - `floorpPanelSidebarOpenInbox()` on this page's own browser window, next
 *   to the other `floorpPanelSidebar*` rail functions (installed start page);
 * - `NROpenInbox(callback)` exported to the page by an actor (dev server).
 */

type InboxWindow = { floorpPanelSidebarOpenInbox?: () => unknown };

type Page = {
  NROpenInbox?: (callback: (data: string) => void) => void;
};

const page = globalThis as unknown as Page;

function windowOpener(): (() => unknown) | null {
  const win = pageBrowserWindow<InboxWindow>();
  const open = win?.floorpPanelSidebarOpenInbox;
  return typeof open === "function" ? () => open.call(win) : null;
}

export function inboxAvailable(): boolean {
  return windowOpener() !== null || typeof page.NROpenInbox === "function";
}

export function openInbox(): void {
  try {
    const open = windowOpener();
    if (open) {
      open();
      return;
    }
    page.NROpenInbox?.(() => {});
  } catch (e) {
    console.error("[TromeHome] Opening the Inbox failed:", e);
  }
}
