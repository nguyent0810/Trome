// SPDX-License-Identifier: MPL-2.0

/**
 * The "Open Inbox · Alt+0" link. The Inbox (Hộp Tin) belongs to the panel
 * sidebar and may not exist in this build, so the link only shows when one
 * of these is a function:
 *
 * - `floorpPanelSidebarOpenInbox()` on the browser window, next to the
 *   other `floorpPanelSidebar*` rail functions (installed start page, which
 *   has `Services`);
 * - `NROpenInbox(callback)` exported to the page by an actor (dev server).
 */

type InboxWindow = { floorpPanelSidebarOpenInbox?: () => unknown };

type Page = {
  Services?: {
    wm?: { getMostRecentWindow(type: string): InboxWindow | null };
  };
  NROpenInbox?: (callback: (data: string) => void) => void;
};

const page = globalThis as unknown as Page;

function windowOpener(): (() => unknown) | null {
  try {
    const win = page.Services?.wm?.getMostRecentWindow("navigator:browser");
    const open = win?.floorpPanelSidebarOpenInbox;
    return typeof open === "function" ? () => open.call(win) : null;
  } catch {
    return null;
  }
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
