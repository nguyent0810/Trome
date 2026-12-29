// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { formatShortcut, shortcutIndex } from "../utils/shortcut-label.ts";
import type { ShortcutConfig } from "../../keyboard-shortcut/type.ts";

const mods = (m: Partial<ShortcutConfig["modifiers"]>) => ({
  alt: false,
  ctrl: false,
  meta: false,
  shift: false,
  ...m,
});

function shortcut(
  key: string,
  m: Partial<ShortcutConfig["modifiers"]>,
  action = "a",
): ShortcutConfig {
  return { key, modifiers: mods(m), action };
}

function testKeyCodesReadAsKeys(): void {
  assertEquals(formatShortcut(shortcut("KeyK", { alt: true })), "Alt+K", "KeyK");
  assertEquals(formatShortcut(shortcut("Digit3", { alt: true })), "Alt+3", "Digit3");
  assertEquals(formatShortcut(shortcut("F2", {})), "F2", "function key");
  assertEquals(
    formatShortcut(shortcut("KeyZ", { alt: true, ctrl: true })),
    "Ctrl+Alt+Z",
    "Ctrl comes first, as Firefox menus write it",
  );
  assertEquals(
    formatShortcut(shortcut("ArrowLeft", { alt: true, shift: true })),
    "Alt+Shift+←",
    "arrow",
  );
  assertEquals(formatShortcut(shortcut("k", { ctrl: true })), "Ctrl+K", "legacy");
  assertEquals(formatShortcut(shortcut("Comma", { ctrl: true })), "Ctrl+,", "punct");
}

function testMetaKeyName(): void {
  const meta = shortcut("KeyE", { meta: true });
  assertEquals(formatShortcut(meta, "win"), "Win+E", "Windows key");
  assertEquals(formatShortcut(meta, "macosx"), "Cmd+E", "Command key");
  assertEquals(formatShortcut(meta, "linux"), "Meta+E", "Linux");
}

function testIndexFollowsConfig(): void {
  const config = {
    enabled: true,
    shortcuts: {
      one: shortcut("KeyK", { alt: true }, "floorp-toggle-command-palette"),
      two: shortcut("Digit1", { alt: true }, "floorp-open-web-panel-1"),
    },
  };
  const index = shortcutIndex(config, true);
  assertEquals(index.get("floorp-toggle-command-palette"), "Alt+K", "palette");
  assertEquals(index.get("floorp-open-web-panel-1"), "Alt+1", "panel");
  assertEquals(index.get("gecko-reload"), undefined, "unbound action");
  assertEquals(shortcutIndex(config, true), index, "same config, same index");
  assertEquals(shortcutIndex(config, false).size, 0, "shortcuts turned off");
}

const tests: TestCase[] = [
  { name: "key codes read as keys", fn: testKeyCodesReadAsKeys },
  { name: "meta key is named per platform", fn: testMetaKeyName },
  { name: "index follows the shortcut config", fn: testIndexFollowsConfig },
];

export async function runAllTests(): Promise<void> {
  await runTests("shortcutLabel.test.ts", tests);
}
