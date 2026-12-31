// SPDX-License-Identifier: MPL-2.0

export type TrayIconOptions = {
  /** Trome's executable, whose icon the tray shows. */
  exePath: string;
  tooltip: string;
  /** The icon was clicked. */
  onActivate(): void;
  /** The menu's items, read each time it opens. */
  menuItems(): TrayMenuItem[];
  /** A menu item was chosen. */
  onCommand(id: number): void;
};

export type TrayMenuItem =
  | { type: "item"; id: number; label: string; checked?: boolean }
  | { type: "separator" };
