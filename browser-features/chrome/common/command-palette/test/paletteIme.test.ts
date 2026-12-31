// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { CommandPaletteController } from "../controller.ts";
import { createImeAwareInput } from "../utils/ime-input.ts";
import type { PaletteCommand } from "../types.ts";
import {
  COMMAND_PALETTE_FREQUENCY_PREF,
  COMMAND_PALETTE_RECENT_PREF,
} from "../config.ts";

/** Running a command records it in recents; keep the profile's prefs as found. */
function withPrefsRestored(fn: () => void): void {
  const saved = [COMMAND_PALETTE_RECENT_PREF, COMMAND_PALETTE_FREQUENCY_PREF]
    .map((pref) => ({
      pref,
      value: Services.prefs.prefHasUserValue(pref)
        ? Services.prefs.getStringPref(pref)
        : null,
    }));
  try {
    fn();
  } finally {
    for (const { pref, value } of saved) {
      if (value !== null) Services.prefs.setStringPref(pref, value);
      else if (Services.prefs.prefHasUserValue(pref)) {
        Services.prefs.clearUserPref(pref);
      }
    }
  }
}

function makeInput(): HTMLInputElement {
  return document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "input",
  ) as HTMLInputElement;
}

function inputEvent(isComposing: boolean): InputEvent {
  return new InputEvent("input", { isComposing, bubbles: true });
}

function testInputWhileComposingIsHeld(): void {
  const seen: string[] = [];
  const input = makeInput();
  const handlers = createImeAwareInput((value) => seen.push(value));
  input.addEventListener("input", handlers.onInput);
  input.addEventListener("compositionstart", handlers.onCompositionStart);
  input.addEventListener("compositionend", handlers.onCompositionEnd);

  input.dispatchEvent(new CompositionEvent("compositionstart"));
  input.value = "tie";
  input.dispatchEvent(inputEvent(true));
  input.value = "tiế";
  input.dispatchEvent(inputEvent(true));
  assertEquals(seen.length, 0, "no search while the IME is composing");

  input.value = "tiếng";
  input.dispatchEvent(new CompositionEvent("compositionend", { data: "tiếng" }));
  assertEquals(seen.join("|"), "tiếng", "committed text is searched once");

  // Gecko may fire a trailing non-composing input with the same value.
  input.dispatchEvent(inputEvent(false));
  assertEquals(seen.join("|"), "tiếng", "no duplicate search after commit");

  input.value = "tiếng v";
  input.dispatchEvent(inputEvent(false));
  assertEquals(seen.join("|"), "tiếng|tiếng v", "plain typing searches");
}

function testComposingFlagAlone(): void {
  // Some IMEs only mark the input event (no compositionstart seen first).
  const seen: string[] = [];
  const input = makeInput();
  const handlers = createImeAwareInput((value) => seen.push(value));
  input.addEventListener("input", handlers.onInput);
  input.value = "a";
  input.dispatchEvent(inputEvent(true));
  assertEquals(seen.length, 0, "isComposing input is held");
}

function testStuckCompositionDoesNotBlockTyping(): void {
  // A compositionstart whose compositionend never comes (focus moved, IME
  // switched) must not swallow later plain typing.
  const seen: string[] = [];
  const input = makeInput();
  const handlers = createImeAwareInput((value) => seen.push(value));
  input.addEventListener("input", handlers.onInput);
  input.addEventListener("compositionstart", handlers.onCompositionStart);
  input.dispatchEvent(new CompositionEvent("compositionstart"));
  input.value = "zalo";
  input.dispatchEvent(inputEvent(false));
  assertEquals(seen.join("|"), "zalo", "plain input still searches");
}

function testNewCompositionForgetsOldCommit(): void {
  const seen: string[] = [];
  const input = makeInput();
  const handlers = createImeAwareInput((value) => seen.push(value));
  input.addEventListener("input", handlers.onInput);
  input.addEventListener("compositionstart", handlers.onCompositionStart);
  input.addEventListener("compositionend", handlers.onCompositionEnd);
  input.value = "a";
  input.dispatchEvent(new CompositionEvent("compositionend"));
  input.dispatchEvent(new CompositionEvent("compositionstart"));
  // The composition was cancelled back to the committed text.
  input.dispatchEvent(inputEvent(false));
  assertEquals(seen.join("|"), "a|a", "not mistaken for the commit's echo");
}

function testBlurForgetsCommit(): void {
  // Closing the palette blurs the box; reopening and typing the same text
  // as the last commit must still search.
  const seen: string[] = [];
  const input = makeInput();
  const handlers = createImeAwareInput((value) => seen.push(value));
  input.addEventListener("input", handlers.onInput);
  input.addEventListener("compositionend", handlers.onCompositionEnd);
  input.addEventListener("blur", handlers.onBlur);
  input.value = "a";
  input.dispatchEvent(new CompositionEvent("compositionend"));
  input.dispatchEvent(new FocusEvent("blur"));
  input.dispatchEvent(inputEvent(false));
  assertEquals(seen.join("|"), "a|a", "typing after blur searches");
}

let ran = 0;
const COMMAND: PaletteCommand = {
  id: "__ime-test__",
  label: "IME test",
  description: "",
  category: "test",
  keywords: [],
  fn: () => {
    ran++;
  },
};

function keydown(key: string, isComposing: boolean): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key,
    isComposing,
    bubbles: true,
    cancelable: true,
  });
}

function testEnterWhileComposingDoesNotRun(): void {
  withPrefsRestored(enterWhileComposing);
}

function enterWhileComposing(): void {
  const ctrl = new CommandPaletteController(window);
  try {
    ctrl.state.setIsVisible(true);
    ctrl.state.setFilteredCommands([COMMAND]);
    ctrl.state.setSelectedIndex(0);
    ran = 0;

    const composingEnter = keydown("Enter", true);
    // deno-lint-ignore no-window-prefix -- the browser chrome Window, not the test sandbox.
    window.dispatchEvent(composingEnter);
    assertEquals(ran, 0, "Enter that commits IME text does not run");
    assert(!composingEnter.defaultPrevented, "the IME keeps its Enter");

    const composingEscape = keydown("Escape", true);
    // deno-lint-ignore no-window-prefix -- the browser chrome Window, not the test sandbox.
    window.dispatchEvent(composingEscape);
    assert(ctrl.state.isVisible(), "Escape that cancels IME text keeps it open");

    const processKey = keydown("Process", false);
    // deno-lint-ignore no-window-prefix -- the browser chrome Window, not the test sandbox.
    window.dispatchEvent(processKey);
    assertEquals(ran, 0, "IME Process key is ignored");

    // deno-lint-ignore no-window-prefix -- the browser chrome Window, not the test sandbox.
    window.dispatchEvent(keydown("Enter", false));
    assertEquals(ran, 1, "plain Enter runs the command");
  } finally {
    ctrl.state.setIsVisible(false);
    ctrl.destroy();
  }
}

const tests: TestCase[] = [
  { name: "input while composing is held", fn: testInputWhileComposingIsHeld },
  { name: "isComposing flag alone holds input", fn: testComposingFlagAlone },
  { name: "stuck composition does not block typing", fn: testStuckCompositionDoesNotBlockTyping },
  { name: "new composition forgets the old commit", fn: testNewCompositionForgetsOldCommit },
  { name: "blur forgets the commit", fn: testBlurForgetsCommit },
  { name: "Enter while composing does not run", fn: testEnterWhileComposingDoesNotRun },
];

export async function runAllTests(): Promise<void> {
  await runTests("paletteIme.test.ts", tests);
}
