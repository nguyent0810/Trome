// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * "Bật/tắt Claude điều khiển Trome" flips the local OS API pref; "Mở cửa sổ
 * Claude" is offered only while that server is on. Both are in the palette.
 */

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import {
  CLAUDE_TOGGLE_COMMAND_ID,
  CLAUDE_WINDOW_COMMAND_ID,
  claudeCommands,
} from "../claude-commands.ts";
import { getPaletteCommands } from "../command-registry.ts";

/** The pref the toggle writes; OS_PREF also runs the server but fetches Floorp OS. */
const PREF = "floorp.mcp.enabled";
const OS_PREF = "floorp.os.enabled";

/** Sets floorp.mcp.enabled (and floorp.os.enabled off), then restores both. */
function withPref(value: boolean, body: () => void): void {
  const saved = [PREF, OS_PREF].map((name) => ({
    name,
    had: Services.prefs.prefHasUserValue(name),
    value: Services.prefs.getBoolPref(name, false),
  }));
  try {
    Services.prefs.setBoolPref(OS_PREF, false);
    Services.prefs.setBoolPref(PREF, value);
    body();
  } finally {
    for (const pref of saved) {
      if (pref.had) Services.prefs.setBoolPref(pref.name, pref.value);
      else Services.prefs.clearUserPref(pref.name);
    }
  }
}

const ids = () => claudeCommands().map((command) => command.id);

function testToggleFlipsPref(): void {
  withPref(false, () => {
    assertEquals(ids().join(), CLAUDE_TOGGLE_COMMAND_ID, "off: toggle only");
    claudeCommands()[0].fn(window);
    assertEquals(Services.prefs.getBoolPref(PREF), true, "turned on");
    assertEquals(
      Services.prefs.getBoolPref(OS_PREF),
      false,
      "never turns on floorp.os.enabled (Floorp OS download)",
    );
    assertEquals(
      ids().join(),
      `${CLAUDE_TOGGLE_COMMAND_ID},${CLAUDE_WINDOW_COMMAND_ID}`,
      "on: the Claude window command too",
    );
    claudeCommands()[0].fn(window);
    assertEquals(Services.prefs.getBoolPref(PREF), false, "turned off");
    Services.prefs.setBoolPref(OS_PREF, true);
    assert(ids().includes(CLAUDE_WINDOW_COMMAND_ID), "os pref counts as on");
    claudeCommands()[0].fn(window);
    assertEquals(
      Services.prefs.getBoolPref(OS_PREF),
      false,
      "off clears floorp.os.enabled too",
    );
  });
}

function testInPalette(): void {
  withPref(true, () => {
    const all = getPaletteCommands(window).map((command) => command.id);
    assert(all.includes(CLAUDE_TOGGLE_COMMAND_ID), "toggle listed");
    assert(all.includes(CLAUDE_WINDOW_COMMAND_ID), "window listed");
  });
  const toggle = claudeCommands()[0];
  assert(toggle.label.length > 0 && toggle.description.length > 0, "labels");
  assert(toggle.keywords.includes("claude"), "found by typing claude");
}

const tests: TestCase[] = [
  { name: "toggle flips floorp.mcp.enabled", fn: testToggleFlipsPref },
  { name: "listed in the palette", fn: testInPalette },
];

export async function runAllTests(): Promise<void> {
  await runTests("claudeCommands.test.ts", tests);
}
