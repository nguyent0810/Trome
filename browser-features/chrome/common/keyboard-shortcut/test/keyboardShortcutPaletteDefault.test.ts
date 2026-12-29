// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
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

const ctrlSpace: ShortcutConfig = {
  key: "Space",
  modifiers: { ...none, ctrl: true },
  action: COMMAND_PALETTE_ACTION,
};

function config(
  shortcuts: Record<string, ShortcutConfig>,
): KeyboardShortcutConfig {
  return { schemaVersion: 2, enabled: true, shortcuts };
}

function isAltK(shortcut: ShortcutConfig | undefined): boolean {
  return shortcut?.key === "KeyK" && shortcut.modifiers.alt &&
    !shortcut.modifiers.ctrl && !shortcut.modifiers.meta &&
    !shortcut.modifiers.shift;
}

function testDefaultsPerPlatform(): void {
  assert(isAltK(createCommandPaletteShortcut("win")), "Windows: Alt+K");
  assert(isAltK(createCommandPaletteShortcut("linux")), "Linux: Alt+K");
  // Cmd+K is Firefox's web search on macOS; Option+K types a character.
  assertEquals(createCommandPaletteShortcut("macosx").key, "F2", "macOS: F2");
  assert(
    isAltK(createDefaultConfig("win").shortcuts[COMMAND_PALETTE_ACTION]),
    "fresh Windows profiles get Alt+K",
  );
}

function testOldDefaultsAreUpgraded(): void {
  for (const old of [f2, ctrlSpace]) {
    const upgraded = upgradePaletteShortcut(
      config({ [COMMAND_PALETTE_ACTION]: old }),
      createDefaultConfig("win"),
    );
    assert(
      isAltK(upgraded.shortcuts[COMMAND_PALETTE_ACTION]),
      `${old.key} moves to Alt+K`,
    );
  }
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
    key: "KeyK",
    modifiers: { ...none, alt: true },
    action: "floorp-toggle-zen-mode",
  };
  const kept = upgradePaletteShortcut(
    config({ [COMMAND_PALETTE_ACTION]: f2, zen: other }),
    createDefaultConfig("win"),
  );
  assertEquals(
    kept.shortcuts[COMMAND_PALETTE_ACTION].key,
    "F2",
    "Alt+K already used: keep F2",
  );
}

function testMacKeepsF2(): void {
  const kept = upgradePaletteShortcut(
    config({ [COMMAND_PALETTE_ACTION]: f2 }),
    createDefaultConfig("macosx"),
  );
  assertEquals(kept.shortcuts[COMMAND_PALETTE_ACTION].key, "F2", "mac F2");
}

function testDefaultsDoNotCollide(): void {
  for (const platform of ["win", "linux", "macosx"]) {
    const shortcuts = Object.values(createDefaultConfig(platform).shortcuts);
    const combos = shortcuts.map((s) =>
      `${s.key}|${s.modifiers.alt}|${s.modifiers.ctrl}|${s.modifiers.meta}|${s.modifiers.shift}`
    );
    assertEquals(
      new Set(combos).size,
      combos.length,
      `${platform}: every default key is unique`,
    );
  }
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "defaults per platform", fn: testDefaultsPerPlatform },
    { name: "old defaults are upgraded", fn: testOldDefaultsAreUpgraded },
    { name: "rebinding is kept", fn: testRebindingIsKept },
    { name: "taken combo is not stolen", fn: testTakenComboIsNotStolen },
    { name: "mac keeps F2", fn: testMacKeepsF2 },
    { name: "defaults do not collide", fn: testDefaultsDoNotCollide },
  ];
  await runTests("keyboardShortcutPaletteDefault.test.ts", tests);
}
