// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  assertThrows,
  runTests,
  type TestCase,
} from "../../../../chrome/test/utils/test_harness.ts";
import { parseKeySequence, textToChords } from "../KeyCombo.ts";

function same(actual: unknown, expected: unknown, message: string): void {
  assertEquals(JSON.stringify(actual), JSON.stringify(expected), message);
}

function testSingleNamedKey(): void {
  same(parseKeySequence("Enter"), [{
    modifiers: [],
    key: "Enter",
    code: "Enter",
    keyCode: 13,
    printable: false,
  }], "Enter is a named key with keyCode 13");
}

function testControlA(): void {
  same(parseKeySequence("Control+A"), [{
    modifiers: ["Control"],
    key: "a",
    code: "KeyA",
    keyCode: 65,
    printable: false,
  }], "a letter without Shift is lower case; Control makes it a command");
}

function testShiftLetterIsUpperCase(): void {
  const [chord] = parseKeySequence("shift+a");
  assertEquals(chord.key, "A", "Shift makes the letter upper case");
  same(chord.modifiers, ["Shift"], "modifier names are case-insensitive");
}

function testAliases(): void {
  same(
    parseKeySequence("Ctrl+Shift+Tab")[0].modifiers,
    ["Control", "Shift"],
    "Ctrl is Control",
  );
  assertEquals(parseKeySequence("Esc")[0].key, "Escape", "Esc");
  assertEquals(parseKeySequence("Del")[0].key, "Delete", "Del");
  assertEquals(parseKeySequence("Up")[0].key, "ArrowUp", "Up");
  assertEquals(parseKeySequence("Return")[0].key, "Enter", "Return");
  same(parseKeySequence("Cmd+K")[0].modifiers, ["Meta"], "Cmd is Meta");
  same(parseKeySequence("Option+X")[0].modifiers, ["Alt"], "Option is Alt");
}

function testModifiersAreOrderedAndDeduplicated(): void {
  same(
    parseKeySequence("Shift+Control+Shift+End")[0].modifiers,
    ["Control", "Shift"],
    "modifiers in canonical order, once",
  );
}

function testSequence(): void {
  const chords = parseKeySequence("Control+A Backspace");
  assertEquals(chords.length, 2, "whitespace separates chords");
  assertEquals(chords[1].key, "Backspace", "second chord");
  assertEquals(chords[1].keyCode, 8, "Backspace keyCode");
}

function testSpaceAndPlus(): void {
  assertEquals(parseKeySequence("Space")[0].key, " ", "Space is a space");
  assertEquals(parseKeySequence("Space")[0].code, "Space", "Space code");
  assertEquals(parseKeySequence("Control+Plus")[0].key, "+", "Plus alias");
  assertEquals(parseKeySequence("Control++")[0].key, "+", "trailing ++");
}

function testDigitsPunctuationAndFunctionKeys(): void {
  const digit = parseKeySequence("7")[0];
  assertEquals(digit.code, "Digit7", "digit code");
  assertEquals(digit.keyCode, 55, "digit keyCode");
  assertEquals(parseKeySequence("F5")[0].keyCode, 116, "F5 keyCode");
  assertEquals(parseKeySequence("F5")[0].printable, false, "F5 not printable");
  assertEquals(parseKeySequence(",")[0].printable, true, "comma printable");
}

function testUnknownKeyThrows(): void {
  assertThrows(() => parseKeySequence("Control+Banana"), "unknown key");
  assertThrows(() => parseKeySequence(""), "empty sequence");
  assertThrows(() => parseKeySequence("Control+"), "modifier only");
}

function testModifierAlone(): void {
  const [chord] = parseKeySequence("Shift");
  same(chord.modifiers, [], "a lone modifier is the key itself");
  assertEquals(chord.key, "Shift", "lone Shift");
  assertEquals(chord.keyCode, 16, "Shift keyCode");
}

function testTextToChords(): void {
  const chords = textToChords("aB\nế");
  assertEquals(chords.length, 4, "one chord per character");
  assertEquals(chords[0].key, "a", "plain letter");
  assertEquals(chords[1].key, "B", "upper case kept");
  assertEquals(chords[1].code, "KeyB", "upper case code");
  assertEquals(chords[2].key, "Enter", "newline is Enter");
  assertEquals(chords[3].key, "ế", "Vietnamese letter typed as is");
  assertEquals(chords[3].keyCode, 0, "no US keyCode for it");
  assertEquals(textToChords("a\r\nb").length, 3, "CRLF is one Enter");
  assertEquals(textToChords("😀").length, 1, "astral char is one chord");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "single named key", fn: testSingleNamedKey },
    { name: "Control+A", fn: testControlA },
    { name: "Shift letter upper case", fn: testShiftLetterIsUpperCase },
    { name: "aliases", fn: testAliases },
    {
      name: "modifiers ordered and deduplicated",
      fn: testModifiersAreOrderedAndDeduplicated,
    },
    { name: "sequence", fn: testSequence },
    { name: "space and plus", fn: testSpaceAndPlus },
    {
      name: "digits punctuation function keys",
      fn: testDigitsPunctuationAndFunctionKeys,
    },
    { name: "unknown key throws", fn: testUnknownKeyThrows },
    { name: "modifier alone", fn: testModifierAlone },
    { name: "text to chords", fn: testTextToChords },
  ];
  await runTests("KeyCombo.test.ts", tests);
}
