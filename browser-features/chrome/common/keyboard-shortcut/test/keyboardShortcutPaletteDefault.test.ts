// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  COMMAND_PALETTE_ACTION,
  createCommandPaletteShortcut,
  createDefaultConfig,
} from "../defaults.ts";
import { upgradePaletteShortcut } from "../migration.ts";
import type { KeyboardShortcutConfig, ShortcutConfig } from "../type.ts";

const none = { alt: false, ctrl: false, meta: false, shift: false };

const f2: ShortcutConfig = {
  key: "F2",
  modifiers: { ...none },
  action: COMMAND_PALETTE_ACTION,
};

function config(
  shortcuts: Record<string, ShortcutConfig>,
): KeyboardShortcutConfig {
  return { schemaVersion: 2, enabled: true, shortcuts };
}

function testDefaultsPerPlatform(): void {
  const win = createCommandPaletteShortcut("win");
  assertEquals(win.key, "Space", "Windows: Space");
  assertEquals(win.modifiers.ctrl, true, "Windows: with Ctrl");
  assertEquals(win.modifiers.shift || win.modifiers.alt, false, "Ctrl only");
  // Ctrl+Space switches input sources on macOS and Linux (IBus).
  assertEquals(createCommandPaletteShortcut("macosx").key, "F2", "macOS: F2");
  assertEquals(createCommandPaletteShortcut("linux").key, "F2", "Linux: F2");
  assertEquals(
    createDefaultConfig("win").shortcuts[COMMAND_PALETTE_ACTION].key,
    "Space",
    "fresh Windows profiles get Ctrl+Space",
  );
}

function testUntouchedF2IsUpgraded(): void {
  const upgraded = upgradePaletteShortcut(
    config({ [COMMAND_PALETTE_ACTION]: f2 }),
    createDefaultConfig("win"),
  );
  const shortcut = upgraded.shortcuts[COMMAND_PALETTE_ACTION];
  assertEquals(shortcut.key, "Space", "moved to Space");
  assertEquals(shortcut.modifiers.ctrl, true, "with Ctrl");
}

function testRebindingIsKept(): void {
  const rebound = { ...f2, key: "KeyP", modifiers: { ...none, ctrl: true } };
  const kept = upgradePaletteShortcut(
    config({ [COMMAND_PALETTE_ACTION]: rebound }),
    createDefaultConfig("win"),
  );
  assertEquals(
    kept.shortcuts[COMMAND_PALETTE_ACTION].key,
    "KeyP",
    "a user's own key stays",
  );
  const deleted = upgradePaletteShortcut(
    config({}),
    createDefaultConfig("win"),
  );
  assertEquals(
    Object.keys(deleted.shortcuts).length,
    0,
    "a deleted shortcut stays deleted",
  );
}

function testTakenComboIsNotStolen(): void {
  const other: ShortcutConfig = {
    key: "Space",
    modifiers: { ...none, ctrl: true },
    action: "floorp-toggle-zen-mode",
  };
  const kept = upgradePaletteShortcut(
    config({ [COMMAND_PALETTE_ACTION]: f2, zen: other }),
    createDefaultConfig("win"),
  );
  assertEquals(
    kept.shortcuts[COMMAND_PALETTE_ACTION].key,
    "F2",
    "Ctrl+Space already used: keep F2",
  );
}

function testOtherPlatformsUnchanged(): void {
  const kept = upgradePaletteShortcut(
    config({ [COMMAND_PALETTE_ACTION]: f2 }),
    createDefaultConfig("linux"),
  );
  assertEquals(kept.shortcuts[COMMAND_PALETTE_ACTION].key, "F2", "linux F2");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "defaults per platform", fn: testDefaultsPerPlatform },
    { name: "untouched F2 is upgraded", fn: testUntouchedF2IsUpgraded },
    { name: "rebinding is kept", fn: testRebindingIsKept },
    { name: "taken combo is not stolen", fn: testTakenComboIsNotStolen },
    { name: "other platforms unchanged", fn: testOtherPlatformsUnchanged },
  ];
  await runTests("keyboardShortcutPaletteDefault.test.ts", tests);
}
