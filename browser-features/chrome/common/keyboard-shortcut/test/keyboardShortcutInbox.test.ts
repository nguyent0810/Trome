// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  createDefaultConfig,
  createRailShortcuts,
  FOCUS_MODE_ACTION,
  INBOX_ACTION,
  LATEST_UNREAD_ACTION,
  RAIL_SHORTCUT_ACTIONS,
} from "../defaults.ts";
import { addMissingDefaultShortcuts } from "../migration.ts";
import { getKeyboardShortcutAction } from "../actions.ts";
import type { KeyboardShortcutConfig, ShortcutConfig } from "../type.ts";

function combo(shortcut: ShortcutConfig): string {
  const m = shortcut.modifiers;
  return `${m.ctrl}${m.alt}${m.shift}${m.meta}${shortcut.key}`;
}

/** Alt+letter keys the menu bar owns, in en-US and vi (R5-V-accesskeys.md). */
const MENU_LETTERS = ["F", "E", "V", "S", "B", "P", "T", "H", "D", "Z", "K"];

function testWindowsDefaults(): void {
  const rail = createRailShortcuts("win");
  const key = (action: string) => {
    const s = rail[action];
    return s ? `${s.modifiers.alt ? "Alt+" : ""}${s.key}` : "";
  };
  assertEquals(key(INBOX_ACTION), "Alt+Digit0", "Alt+0 opens the Inbox");
  assertEquals(key(LATEST_UNREAD_ACTION), "Alt+KeyU", "Alt+U jumps");
  assertEquals(key(FOCUS_MODE_ACTION), "Alt+KeyM", "Alt+M toggles focus");
  for (const shortcut of Object.values(rail)) {
    assert(
      !MENU_LETTERS.includes(shortcut.key.replace(/^Key/, "")),
      `${shortcut.key} is not a menu access key`,
    );
  }
}

function testNoDuplicateDefaults(): void {
  for (const platform of ["win", "linux", "macosx"]) {
    const shortcuts = Object.values(createDefaultConfig(platform).shortcuts);
    const combos = shortcuts.map(combo);
    assertEquals(
      new Set(combos).size,
      combos.length,
      `no two defaults share a key on ${platform}`,
    );
  }
  assert(
    !Object.hasOwn(createRailShortcuts("linux"), INBOX_ACTION),
    "Linux keeps Alt+digit for tabs",
  );
}

function config(
  shortcuts: Record<string, ShortcutConfig>,
): KeyboardShortcutConfig {
  return { schemaVersion: 2, enabled: true, shortcuts };
}

function testExistingProfilesGetThem(): void {
  const mine: ShortcutConfig = {
    key: "KeyU",
    modifiers: { alt: true, ctrl: false, meta: false, shift: false },
    action: "gecko-reload",
  };
  const merged = addMissingDefaultShortcuts(
    config({ "my-reload": mine }),
    createDefaultConfig("win"),
    RAIL_SHORTCUT_ACTIONS,
  );
  assert(Object.hasOwn(merged.shortcuts, INBOX_ACTION), "Alt+0 added");
  assert(Object.hasOwn(merged.shortcuts, FOCUS_MODE_ACTION), "Alt+M added");
  assert(
    !Object.hasOwn(merged.shortcuts, LATEST_UNREAD_ACTION),
    "Alt+U is the user's: left alone",
  );
  assertEquals(merged.shortcuts["my-reload"].action, "gecko-reload", "kept");
  assertEquals(Object.keys(merged.shortcuts).length, 3, "nothing else added");
}

function testUserAltMKeepsItsMeaning(): void {
  const mine: ShortcutConfig = {
    key: "KeyM",
    modifiers: { alt: true, ctrl: false, meta: false, shift: false },
    action: "gecko-mute-tab",
  };
  const merged = addMissingDefaultShortcuts(
    config({ "my-mute": mine }),
    createDefaultConfig("win"),
    RAIL_SHORTCUT_ACTIONS,
  );
  assert(
    !Object.hasOwn(merged.shortcuts, FOCUS_MODE_ACTION),
    "Alt+M is the user's: Focus gets no default key",
  );
  assertEquals(merged.shortcuts["my-mute"].action, "gecko-mute-tab", "kept");
  assert(Object.hasOwn(merged.shortcuts, INBOX_ACTION), "Alt+0 still added");
}

function testActionsCallTheRail(): void {
  const calls: string[] = [];
  const win = {
    floorpPanelSidebarToggleInbox: () => {
      calls.push("inbox");
      return true;
    },
    floorpPanelSidebarJumpToLatestUnread: () => {
      calls.push("jump");
      return true;
    },
    floorpPanelSidebarFocusKey: () => calls.push("focus"),
    floorpPanelSidebarToggleFocusMode: () => calls.push("toggle"),
  } as unknown as Window;
  getKeyboardShortcutAction(INBOX_ACTION)!(win);
  getKeyboardShortcutAction(LATEST_UNREAD_ACTION)!(win);
  getKeyboardShortcutAction(FOCUS_MODE_ACTION)!(win);
  assertEquals(calls.join(), "inbox,jump,focus", "each key reaches the rail");
  const older = {
    floorpPanelSidebarToggleFocusMode: () => calls.push("toggle"),
  } as unknown as Window;
  getKeyboardShortcutAction(FOCUS_MODE_ACTION)!(older);
  assertEquals(calls.at(-1), "toggle", "falls back to the plain toggle");
  assertEquals(
    getKeyboardShortcutAction(INBOX_ACTION)!({} as Window),
    false,
    "no rail: nothing happens",
  );
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "windows defaults", fn: testWindowsDefaults },
    { name: "no duplicate defaults", fn: testNoDuplicateDefaults },
    { name: "existing profiles", fn: testExistingProfilesGetThem },
    { name: "user's Alt+M kept", fn: testUserAltMKeepsItsMeaning },
    { name: "actions call the rail", fn: testActionsCallTheRail },
  ];
  const failures: string[] = [];
  for (const test of tests) {
    try {
      test.fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${test.name}: ${message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `keyboardShortcutInbox.test.ts failures: ${failures.join(" | ")}`,
    );
  }
}
