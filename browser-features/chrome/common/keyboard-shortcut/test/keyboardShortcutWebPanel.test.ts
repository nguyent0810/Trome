// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  createDefaultConfig,
  createWebPanelShortcuts,
  FOCUS_MODE_ACTION,
  webPanelActionId,
} from "../defaults.ts";
import { addMissingWebPanelShortcuts } from "../migration.ts";
import {
  getKeyboardShortcutAction,
  KEYBOARD_ONLY_ACTIONS,
} from "../actions.ts";
import type { KeyboardShortcutConfig, ShortcutConfig } from "../type.ts";
import { KeyboardShortcutController } from "../controller.ts";
import {
  KEYBOARD_SHORTCUT_CONFIG_PREF,
  KEYBOARD_SHORTCUT_ENABLED_PREF,
  setConfig,
  setEnabled,
} from "../config.ts";

function testDefaultsPerPlatform(): void {
  const win = createWebPanelShortcuts("win");
  assertEquals(Object.keys(win).length, 9, "Alt+1...9 on Windows");
  const first = win[webPanelActionId(1)];
  assertEquals(first.key, "Digit1", "physical digit code");
  assertEquals(first.modifiers.alt, true, "Alt");
  assertEquals(first.modifiers.ctrl, false, "no Ctrl: Ctrl+1...8 are tabs");
  assertEquals(first.action, webPanelActionId(1), "action matches id");
  assertEquals(win[webPanelActionId(9)].key, "Digit9", "ninth");

  const mac = createWebPanelShortcuts("macosx")[webPanelActionId(2)];
  assertEquals(mac.modifiers.ctrl, true, "Ctrl+Option+digit on macOS");
  assertEquals(
    mac.modifiers.alt,
    true,
    "plain Ctrl+digit is Mission Control's desktop switch",
  );
  assertEquals(mac.modifiers.meta, false, "Cmd+digit selects tabs");

  assertEquals(
    Object.keys(createWebPanelShortcuts("linux")).length,
    0,
    "Linux keeps Alt+digit for tab selection",
  );
  assert(
    Object.hasOwn(createDefaultConfig("win").shortcuts, webPanelActionId(5)),
    "fresh Windows defaults include the panel shortcuts",
  );
}

function config(
  shortcuts: Record<string, ShortcutConfig>,
): KeyboardShortcutConfig {
  return { schemaVersion: 2, enabled: true, shortcuts };
}

function testExistingUsersGetMissingDefaults(): void {
  const custom: ShortcutConfig = {
    key: "KeyP",
    modifiers: { alt: false, ctrl: true, meta: false, shift: true },
    action: "floorp-toggle-command-palette",
  };
  const merged = addMissingWebPanelShortcuts(
    config({ "floorp-toggle-command-palette": custom }),
    createDefaultConfig("win"),
  );
  assertEquals(
    JSON.stringify(merged.shortcuts["floorp-toggle-command-palette"]),
    JSON.stringify(custom),
    "custom binding kept",
  );
  assertEquals(Object.keys(merged.shortcuts).length, 10, "nine added");
  assertEquals(merged.enabled, true, "enabled kept");
}

function testNoConflictsAreCreated(): void {
  const altThree: ShortcutConfig = {
    key: "Digit3",
    modifiers: { alt: true, ctrl: false, meta: false, shift: false },
    action: "gecko-back",
  };
  const reboundFirst: ShortcutConfig = {
    key: "KeyQ",
    modifiers: { alt: true, ctrl: false, meta: false, shift: false },
    action: webPanelActionId(1),
  };
  const merged = addMissingWebPanelShortcuts(
    config({ "my-back": altThree, "my-first": reboundFirst }),
    createDefaultConfig("win"),
  );
  assert(
    !Object.hasOwn(merged.shortcuts, webPanelActionId(3)),
    "Alt+3 already taken by the user",
  );
  assert(
    !Object.hasOwn(merged.shortcuts, webPanelActionId(1)),
    "action already bound elsewhere",
  );
  assertEquals(
    merged.shortcuts["my-first"].key,
    "KeyQ",
    "the user's own binding stays",
  );
  assertEquals(Object.keys(merged.shortcuts).length, 9, "2 kept + 7 added");
}

function testActionsResolve(): void {
  for (let n = 1; n <= 9; n++) {
    assert(
      typeof getKeyboardShortcutAction(webPanelActionId(n)) === "function",
      `panel action ${n} resolves`,
    );
  }
  assert(
    typeof getKeyboardShortcutAction(FOCUS_MODE_ACTION) === "function",
    "focus mode action resolves",
  );
  assert(Object.isFrozen(KEYBOARD_ONLY_ACTIONS), "catalog stays frozen");

  const calls: string[] = [];
  const fakeWindow = {
    floorpPanelSidebarToggleNth: (n: number) => {
      calls.push(`nth:${n}`);
      return true;
    },
    floorpPanelSidebarToggleFocusMode: () => calls.push("focus"),
  } as unknown as Window;
  getKeyboardShortcutAction(webPanelActionId(4))!(fakeWindow);
  getKeyboardShortcutAction(FOCUS_MODE_ACTION)!(fakeWindow);
  assertEquals(calls.join(","), "nth:4,focus", "actions call the rail API");
  // A window without the panel sidebar ignores the keys.
  getKeyboardShortcutAction(webPanelActionId(1))!({} as Window);
}

function testMacMigrationSkipsTakenChord(): void {
  const taken: ShortcutConfig = {
    key: "Digit4",
    modifiers: { alt: true, ctrl: true, meta: false, shift: false },
    action: "gecko-back",
  };
  const merged = addMissingWebPanelShortcuts(
    config({ mine: taken }),
    createDefaultConfig("macosx"),
  );
  assert(
    !Object.hasOwn(merged.shortcuts, webPanelActionId(4)),
    "Ctrl+Option+4 already belongs to the user",
  );
  assert(
    Object.hasOwn(merged.shortcuts, webPanelActionId(5)),
    "other digits are added",
  );
}

/** Press Alt+9 on a detached window with a controller bound to panel 9. */
function pressAltNine(win: EventTarget): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "9",
    code: "Digit9",
    altKey: true,
    bubbles: true,
    cancelable: true,
  });
  win.dispatchEvent(event);
  return event;
}

function testUnhandledDigitPassesThrough(): void {
  const prefs = [KEYBOARD_SHORTCUT_ENABLED_PREF, KEYBOARD_SHORTCUT_CONFIG_PREF];
  const saved = prefs.map((pref) =>
    Services.prefs.prefHasUserValue(pref)
      ? Services.prefs.getPrefType(pref) === Services.prefs.PREF_BOOL
        ? Services.prefs.getBoolPref(pref)
        : Services.prefs.getStringPref(pref)
      : null
  );
  const controllers: KeyboardShortcutController[] = [];
  try {
    const shortcuts = createWebPanelShortcuts("win");
    const testConfig = config({
      [webPanelActionId(9)]: shortcuts[webPanelActionId(9)],
    });
    Services.prefs.setBoolPref(KEYBOARD_SHORTCUT_ENABLED_PREF, true);
    Services.prefs.setStringPref(
      KEYBOARD_SHORTCUT_CONFIG_PREF,
      JSON.stringify(testConfig),
    );
    setEnabled(true);
    setConfig(testConfig);

    const make = (api?: (n: number) => boolean) => {
      const win = new EventTarget() as EventTarget & {
        floorpPanelSidebarToggleNth?: (n: number) => boolean;
      };
      if (api) win.floorpPanelSidebarToggleNth = api;
      controllers.push(
        new KeyboardShortcutController(win as unknown as Window, null, "win"),
      );
      return win;
    };
    assertEquals(
      pressAltNine(make(() => true)).defaultPrevented,
      true,
      "an opened panel consumes the key",
    );
    assertEquals(
      pressAltNine(make(() => false)).defaultPrevented,
      false,
      "fewer than nine panels: the key passes through",
    );
    assertEquals(
      pressAltNine(make()).defaultPrevented,
      false,
      "a window without the sidebar lets the key through",
    );
  } finally {
    for (const controller of controllers) controller.destroy();
    prefs.forEach((pref, index) => {
      const value = saved[index];
      if (value === null) Services.prefs.clearUserPref(pref);
      else if (typeof value === "boolean") {
        Services.prefs.setBoolPref(pref, value);
      } else Services.prefs.setStringPref(pref, value);
    });
  }
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "defaults per platform", fn: testDefaultsPerPlatform },
    { name: "existing users", fn: testExistingUsersGetMissingDefaults },
    { name: "no conflicts", fn: testNoConflictsAreCreated },
    { name: "actions resolve", fn: testActionsResolve },
    { name: "mac migration", fn: testMacMigrationSkipsTakenChord },
    { name: "unhandled digit passes", fn: testUnhandledDigitPassesThrough },
  ];
  await runTests("keyboardShortcutWebPanel.test.ts", tests);
}
