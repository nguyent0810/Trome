/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { KeyboardShortcutConfig, ShortcutConfig } from "./type.ts";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs",
);

export const KEYBOARD_SHORTCUT_SCHEMA_VERSION = 2 as const;
export const COMMAND_PALETTE_ACTION = "floorp-toggle-command-palette";
export const ZEN_MODE_ACTION = "floorp-toggle-zen-mode";
/** Opens or closes the n-th web panel of the sidebar rail (n = 1...9). */
export const WEB_PANEL_ACTION_PREFIX = "floorp-open-web-panel-";
export const WEB_PANEL_SHORTCUT_COUNT = 9;
export const FOCUS_MODE_ACTION = "floorp-toggle-focus-mode";
/** Opens or closes the Inbox ("Hộp Tin") of the sidebar rail. */
export const INBOX_ACTION = "trome-toggle-inbox";
/** Opens the app whose unread message arrived last. */
export const LATEST_UNREAD_ACTION = "trome-jump-to-latest-unread";
/** Actions of createRailShortcuts, offered once to existing profiles. */
export const RAIL_SHORTCUT_ACTIONS: readonly string[] = Object.freeze([
  INBOX_ACTION,
  LATEST_UNREAD_ACTION,
  FOCUS_MODE_ACTION,
]);

export function webPanelActionId(n: number): string {
  return `${WEB_PANEL_ACTION_PREFIX}${n}`;
}

/**
 * Alt+1...9 on Windows (Ctrl+1...8 already select tabs). Ctrl+Option+1...9 on
 * macOS: Option+digit types characters, Cmd+digit selects tabs and
 * Ctrl+digit switches Mission Control desktops. None on Linux, where Firefox
 * selects tabs with Alt+digit.
 */
export function createWebPanelShortcuts(
  platform: string,
): Record<string, ShortcutConfig> {
  if (platform === "linux") {
    return {};
  }
  const isMac = platform === "macosx";
  const shortcuts: Record<string, ShortcutConfig> = {};
  for (let n = 1; n <= WEB_PANEL_SHORTCUT_COUNT; n++) {
    const action = webPanelActionId(n);
    shortcuts[action] = {
      key: `Digit${n}`,
      modifiers: { alt: true, ctrl: isMac, meta: false, shift: false },
      action,
    };
  }
  return shortcuts;
}

/**
 * The rail's keys: Alt+0 the Inbox, Alt+U the latest unread app, Alt+M focus
 * mode ("Tĩnh"). U and M are no menu access key in en-US or vi (F E V S B P
 * T H, plus D and UniKey's Z). Ctrl+Option on macOS, as for the apps; Linux
 * keeps Alt+digit for tabs, so Alt+0 is left out there.
 */
export function createRailShortcuts(
  platform: string,
): Record<string, ShortcutConfig> {
  const isMac = platform === "macosx";
  const modifiers = () => ({
    alt: true,
    ctrl: isMac,
    meta: false,
    shift: false,
  });
  const shortcuts: Record<string, ShortcutConfig> = {};
  if (platform !== "linux") {
    shortcuts[INBOX_ACTION] = {
      key: "Digit0",
      modifiers: modifiers(),
      action: INBOX_ACTION,
    };
  }
  shortcuts[LATEST_UNREAD_ACTION] = {
    key: "KeyU",
    modifiers: modifiers(),
    action: LATEST_UNREAD_ACTION,
  };
  shortcuts[FOCUS_MODE_ACTION] = {
    key: "KeyM",
    modifiers: modifiers(),
    action: FOCUS_MODE_ACTION,
  };
  return shortcuts;
}

/**
 * Alt+K on Windows and Linux: like the Ctrl+K of other command palettes
 * (Firefox keeps Ctrl+K for web search), next to the sidebar apps' Alt+1...9,
 * clear of Firefox's menu-bar letters (F E V S B T H) and of UniKey's
 * Ctrl+Shift / Alt+Z, and no Fn key, which F2 needs on most laptops.
 * Ctrl+Space was tried first: a capture-phase shortcut there breaks column
 * selection in Sheets, code completion in Monaco and IME switching.
 * macOS keeps F2: Cmd+K is Firefox's web search, Option+K types a character.
 */
export function createCommandPaletteShortcut(platform: string): ShortcutConfig {
  if (platform === "win" || platform === "linux") {
    return {
      key: "KeyK",
      modifiers: { alt: true, ctrl: false, meta: false, shift: false },
      action: COMMAND_PALETTE_ACTION,
    };
  }
  return {
    key: "F2",
    modifiers: { alt: false, ctrl: false, meta: false, shift: false },
    action: COMMAND_PALETTE_ACTION,
  };
}

export function createZenModeShortcut(platform: string): ShortcutConfig {
  const isMac = platform === "macosx";

  return {
    key: "KeyZ",
    modifiers: {
      alt: true,
      ctrl: !isMac,
      meta: isMac,
      shift: false,
    },
    action: ZEN_MODE_ACTION,
  };
}

export function createDefaultShortcuts(
  platform: string = AppConstants.platform,
): Record<string, ShortcutConfig> {
  return {
    [COMMAND_PALETTE_ACTION]: createCommandPaletteShortcut(platform),
    [ZEN_MODE_ACTION]: createZenModeShortcut(platform),
    ...createWebPanelShortcuts(platform),
    ...createRailShortcuts(platform),
  };
}

export function createDefaultConfig(
  platform: string = AppConstants.platform,
): KeyboardShortcutConfig {
  return {
    schemaVersion: KEYBOARD_SHORTCUT_SCHEMA_VERSION,
    enabled: true,
    shortcuts: createDefaultShortcuts(platform),
  };
}
