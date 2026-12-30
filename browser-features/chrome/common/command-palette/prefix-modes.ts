// SPDX-License-Identifier: MPL-2.0

/**
 * Two palette modes typed with a leading symbol, as in VS Code and Arc:
 *
 * - `>` lists commands only (no open tabs, apps or pages): "> dong bo".
 * - `?` lists every key bound in Settings › Keyboard shortcuts, so the keys
 *   can be learned or looked up: "? alt".
 */

import i18next from "i18next";
import { fuzzySearch } from "./fuzzy.ts";
import { isTabCommand } from "./tab-provider.ts";
import { isAppCommand, SOCIAL_CATEGORY } from "./social/social-apps.ts";
import { getActionDisplayName } from "../mouse-gesture/utils/gestures.ts";
import {
  getKeyboardShortcutAction,
  INLINE_TAB_URL_ACTION_ID,
} from "../keyboard-shortcut/actions.ts";
import {
  COMMAND_PALETTE_ACTION,
  FOCUS_MODE_ACTION,
  INBOX_ACTION,
  LATEST_UNREAD_ACTION,
  WEB_PANEL_ACTION_PREFIX,
} from "../keyboard-shortcut/defaults.ts";
import type { PaletteCommand } from "./types.ts";

export const COMMANDS_CATEGORY = "commands";
export const KEYBOARD_SHORTCUTS_CATEGORY = "keyboard-shortcuts";

export type PrefixMode =
  | { kind: "commands"; args: string }
  | { kind: "shortcuts"; args: string };

export function parsePrefixMode(trimmedQuery: string): PrefixMode | null {
  const symbol = trimmedQuery[0];
  if (symbol !== ">" && symbol !== "?") return null;
  const args = trimmedQuery.slice(1).trim();
  return symbol === ">"
    ? { kind: "commands", args }
    : { kind: "shortcuts", args };
}

function isPlainCommand(command: PaletteCommand): boolean {
  return !isTabCommand(command.id) && !isAppCommand(command.id) &&
    command.category !== SOCIAL_CATEGORY && !command.id.startsWith("__");
}

/**
 * Commands only, best match first, in one "Commands" group: a single list
 * keeps the best match on top, where per-category groups would not.
 */
export function commandModeRows(
  args: string,
  commands: readonly PaletteCommand[],
): PaletteCommand[] {
  const plain = commands.filter(isPlainCommand);
  const matched = args ? fuzzySearch(args, plain, plain.length) : plain;
  return matched.map((command) => ({ ...command, category: COMMANDS_CATEGORY }));
}

/** A readable name for an action that is not itself a palette command. */
function keyboardActionLabel(action: string): string {
  if (action.startsWith(WEB_PANEL_ACTION_PREFIX)) {
    const n = action.slice(WEB_PANEL_ACTION_PREFIX.length);
    return i18next.t("commandPalette.keyboardOnly.webPanel", {
      defaultValue: "Open or close sidebar app {{n}}",
      n,
    });
  }
  switch (action) {
    case COMMAND_PALETTE_ACTION:
      return i18next.t("commandPalette.keyboardOnly.togglePalette", {
        defaultValue: "Open or close the command palette",
      });
    case FOCUS_MODE_ACTION:
      return i18next.t("commandPalette.keyboardOnly.focusMode", {
        defaultValue: "Turn Focus on or off",
      });
    case INBOX_ACTION:
      return i18next.t("commandPalette.keyboardOnly.inbox", {
        defaultValue: "Open or close the Inbox",
      });
    case LATEST_UNREAD_ACTION:
      return i18next.t("commandPalette.keyboardOnly.latestUnread", {
        defaultValue: "Jump to the latest unread message",
      });
    case INLINE_TAB_URL_ACTION_ID:
      return i18next.t("commandPalette.keyboardOnly.editTabUrl", {
        defaultValue: "Edit the tab's address",
      });
  }
  return getActionDisplayName(action);
}

export const SHORTCUTS_OFF_ROW_ID = "__info:shortcuts-off";
const OPEN_SETTINGS_COMMAND_ID = "floorp-open-settings";

/**
 * With keyboard shortcuts turned off, "?" says so instead of an empty list;
 * Enter opens the settings where they are turned back on. Category
 * "shortcut" keeps the row out of recents.
 */
function shortcutsOffRow(openSettings: PaletteCommand | undefined): PaletteCommand {
  return {
    id: SHORTCUTS_OFF_ROW_ID,
    label: i18next.t("commandPalette.keyboardOnly.shortcutsOff", {
      defaultValue: "Keyboard shortcuts are turned off",
    }),
    description: i18next.t("commandPalette.keyboardOnly.shortcutsOffHint", {
      defaultValue: "Press Enter to open Settings and turn them on",
    }),
    category: "shortcut",
    keywords: [],
    fn: (win: Window) => openSettings?.fn(win),
  };
}

/**
 * One row per bound action, in the order of the shortcut config. Rows reuse
 * the palette command when there is one, so Enter runs the same thing as
 * the key; the key itself shows in the row's shortcut column.
 */
export function shortcutModeRows(
  args: string,
  commands: readonly PaletteCommand[],
  shortcuts: ReadonlyMap<string, string>,
  enabled = true,
): PaletteCommand[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  if (!enabled) return [shortcutsOffRow(byId.get(OPEN_SETTINGS_COMMAND_ID))];
  const rows: PaletteCommand[] = [];
  for (const [action, key] of shortcuts) {
    const command = byId.get(action);
    rows.push({
      ...(command ?? {
        id: action,
        label: keyboardActionLabel(action),
        description: "",
        fn: (win: Window) => {
          getKeyboardShortcutAction(action)?.(win);
        },
      }),
      category: KEYBOARD_SHORTCUTS_CATEGORY,
      keywords: [key, ...(command?.keywords ?? [])],
    });
  }
  return args ? fuzzySearch(args, rows, rows.length) : rows;
}
