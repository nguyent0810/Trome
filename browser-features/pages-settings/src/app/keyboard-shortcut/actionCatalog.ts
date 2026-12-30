/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import type {
  KeyboardShortcutActionDefinition,
  KeyboardShortcutActionOption,
  KeyboardShortcutConfig,
} from "../../types/pref.ts";
import { createDefaultKeyboardShortcutConfig as createDefaultKeyboardShortcutConfigWithPlatform } from "../../types/pref.ts";

export const INLINE_TAB_URL_ACTION_ID = "floorp-edit-tab-url" as const;
/** Mirrors chrome keyboard-shortcut/defaults.ts. */
export const WEB_PANEL_ACTION_IDS: readonly string[] = Object.freeze(
  Array.from({ length: 9 }, (_, index) => `floorp-open-web-panel-${index + 1}`),
);
export const FOCUS_MODE_ACTION_ID = "floorp-toggle-focus-mode" as const;
/** Mirrors INBOX_ACTION / LATEST_UNREAD_ACTION (Alt+0, Alt+U). */
export const INBOX_ACTION_ID = "trome-toggle-inbox" as const;
export const LATEST_UNREAD_ACTION_ID = "trome-jump-to-latest-unread" as const;

function keyboardOnlyAction(id: string): KeyboardShortcutActionDefinition {
  return Object.freeze({
    id,
    translationKey: `keyboardShortcut.actionLabels.${id}`,
  });
}

export const KEYBOARD_ONLY_ACTION_DEFINITIONS:
  readonly KeyboardShortcutActionDefinition[] = Object.freeze([
    keyboardOnlyAction(INLINE_TAB_URL_ACTION_ID),
    ...WEB_PANEL_ACTION_IDS.map(keyboardOnlyAction),
    keyboardOnlyAction(FOCUS_MODE_ACTION_ID),
    keyboardOnlyAction(INBOX_ACTION_ID),
    keyboardOnlyAction(LATEST_UNREAD_ACTION_ID),
  ]);

export function getKeyboardShortcutActionOptions(
  translate: (key: string, fallback: string) => string,
  existingOptions: readonly KeyboardShortcutActionOption[] = [],
): KeyboardShortcutActionOption[] {
  const existingIds = new Set(existingOptions.map((option) => option.id));
  const keyboardOnlyOptions = KEYBOARD_ONLY_ACTION_DEFINITIONS.map((
    action,
  ) => ({
    id: action.id,
    name: translate(action.translationKey, action.id),
  })).filter((action) => !existingIds.has(action.id));
  return [...existingOptions, ...keyboardOnlyOptions];
}

export function createDefaultKeyboardShortcutConfig(
  enabled: boolean,
): KeyboardShortcutConfig {
  // Delegate to the single source of truth in pref.ts, which requires a
  // platform string. Detect platform the same way the settings hook does.
  const platform = typeof navigator !== "undefined" &&
      navigator.platform.toUpperCase().includes("MAC")
    ? "macosx"
    : "other";

  return createDefaultKeyboardShortcutConfigWithPlatform(enabled, platform);
}
