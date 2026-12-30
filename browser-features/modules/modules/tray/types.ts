// SPDX-License-Identifier: MPL-2.0

/** Main thread to worker window: show the menu whose HMENU is in wParam. */
export const WM_TRAY_MENU = 0x8002; // WM_APP + 2
/** Main thread to worker window: remove the icon and end the worker. */
export const WM_TRAY_CLOSE = 0x8003; // WM_APP + 3

export type TrayWorkerInit = {
  /** Trome's executable, whose first icon the tray shows. */
  exePath: string;
  tooltip: string;
};

export type TrayWorkerEvent =
  /** The icon is up; `hwnd` is the worker's window, as a decimal string. */
  | { type: "ready"; hwnd: string }
  | { type: "failed"; message: string }
  /** The icon was clicked. */
  | { type: "activate" }
  /** The icon was right-clicked. */
  | { type: "menu" }
  /** The menu closed; `command` is the chosen item, 0 when dismissed. */
  | { type: "menu-closed"; command: number };
