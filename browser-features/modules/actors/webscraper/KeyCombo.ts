/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Key names for trusted keyboard input.
 *
 * Pure: turns "Control+A Backspace" or a text into the chords that
 * TrustedInput presses through nsITextInputProcessor. No Gecko globals.
 */

export type ModifierName = "Control" | "Shift" | "Alt" | "Meta";

/** One key press, with the modifiers held while it goes down. */
export interface KeyChord {
  modifiers: ModifierName[];
  /** DOM `KeyboardEvent.key`. */
  key: string;
  /** DOM `KeyboardEvent.code`, "" when no US-layout key produces it. */
  code: string;
  /** Legacy `keyCode`, 0 when unknown. */
  keyCode: number;
  /** The key inserts `key` as text (no modifier other than Shift held). */
  printable: boolean;
}

const MODIFIER_ORDER: ModifierName[] = ["Control", "Alt", "Shift", "Meta"];

const MODIFIER_ALIASES: Record<string, ModifierName> = {
  control: "Control",
  ctrl: "Control",
  shift: "Shift",
  alt: "Alt",
  option: "Alt",
  meta: "Meta",
  cmd: "Meta",
  command: "Meta",
  super: "Meta",
  win: "Meta",
  os: "Meta",
};

interface NamedKey {
  key: string;
  code: string;
  keyCode: number;
}

const NAMED_KEYS: Record<string, NamedKey> = {
  enter: { key: "Enter", code: "Enter", keyCode: 13 },
  return: { key: "Enter", code: "Enter", keyCode: 13 },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  del: { key: "Delete", code: "Delete", keyCode: 46 },
  insert: { key: "Insert", code: "Insert", keyCode: 45 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  contextmenu: { key: "ContextMenu", code: "ContextMenu", keyCode: 93 },
  control: { key: "Control", code: "ControlLeft", keyCode: 17 },
  shift: { key: "Shift", code: "ShiftLeft", keyCode: 16 },
  alt: { key: "Alt", code: "AltLeft", keyCode: 18 },
  meta: { key: "Meta", code: "MetaLeft", keyCode: 91 },
};

/** US-layout code and keyCode of punctuation keys, unshifted and shifted. */
const PUNCTUATION: Record<string, [string, number]> = {
  "-": ["Minus", 173],
  "_": ["Minus", 173],
  "=": ["Equal", 61],
  "+": ["Equal", 61],
  "[": ["BracketLeft", 219],
  "{": ["BracketLeft", 219],
  "]": ["BracketRight", 221],
  "}": ["BracketRight", 221],
  "\\": ["Backslash", 220],
  "|": ["Backslash", 220],
  ";": ["Semicolon", 59],
  ":": ["Semicolon", 59],
  "'": ["Quote", 222],
  '"': ["Quote", 222],
  ",": ["Comma", 188],
  "<": ["Comma", 188],
  ".": ["Period", 190],
  ">": ["Period", 190],
  "/": ["Slash", 191],
  "?": ["Slash", 191],
  "`": ["Backquote", 192],
  "~": ["Backquote", 192],
};

const SHIFTED_DIGITS = ")!@#$%^&*(";

/** Chord for one printable character, as a US keyboard would type it. */
function charChord(ch: string, modifiers: ModifierName[]): KeyChord {
  const printable = modifiers.every((m) => m === "Shift");
  const upper = ch.toUpperCase();
  if (ch.length === 1 && upper >= "A" && upper <= "Z") {
    const key = modifiers.includes("Shift") ? upper : ch;
    return {
      modifiers,
      key,
      code: `Key${upper}`,
      keyCode: upper.charCodeAt(0),
      printable,
    };
  }
  if (ch >= "0" && ch <= "9" && ch.length === 1) {
    return {
      modifiers,
      key: ch,
      code: `Digit${ch}`,
      keyCode: ch.charCodeAt(0),
      printable,
    };
  }
  const shiftedDigit = SHIFTED_DIGITS.indexOf(ch);
  if (shiftedDigit >= 0) {
    return {
      modifiers,
      key: ch,
      code: `Digit${shiftedDigit}`,
      keyCode: 48 + shiftedDigit,
      printable,
    };
  }
  if (ch === " ") {
    return { modifiers, key: " ", code: "Space", keyCode: 32, printable };
  }
  const punct = PUNCTUATION[ch];
  if (punct) {
    return { modifiers, key: ch, code: punct[0], keyCode: punct[1], printable };
  }
  // Any other character (Vietnamese letters, emoji): no US key makes it.
  return { modifiers, key: ch, code: "", keyCode: 0, printable };
}

function functionKey(lower: string): NamedKey | null {
  const m = /^f([1-9]|1[0-9]|2[0-4])$/.exec(lower);
  if (!m) return null;
  const n = Number(m[1]);
  return { key: `F${n}`, code: `F${n}`, keyCode: 111 + n };
}

function keyFromName(name: string, modifiers: ModifierName[]): KeyChord {
  const lower = name.toLowerCase();
  if (lower === "space") return charChord(" ", modifiers);
  if (lower === "plus") return charChord("+", modifiers);
  const named = NAMED_KEYS[lower] ?? functionKey(lower);
  if (named) return { modifiers, ...named, printable: false };
  if (Array.from(name).length === 1) {
    // In a combination a letter names the key: "Control+A" is Control+a.
    const ch = /^[A-Za-z]$/.test(name) ? name.toLowerCase() : name;
    return charChord(ch, modifiers);
  }
  throw new Error(`Unknown key: ${name}`);
}

function parseChord(token: string): KeyChord {
  // "Control++" means Control and the "+" key.
  let rest = token;
  let trailingPlus = false;
  if (rest.length > 1 && rest.endsWith("++")) {
    rest = rest.slice(0, -2);
    trailingPlus = true;
  }
  const parts = rest === "+" ? ["+"] : rest.split("+");
  if (trailingPlus) parts.push("+");
  if (parts.some((p) => p.length === 0)) {
    throw new Error(`Malformed key combination: ${token}`);
  }
  const keyName = parts[parts.length - 1];
  const held = new Set<ModifierName>();
  for (const part of parts.slice(0, -1)) {
    const mod = MODIFIER_ALIASES[part.toLowerCase()];
    if (!mod) throw new Error(`Unknown modifier: ${part}`);
    held.add(mod);
  }
  const modifiers = MODIFIER_ORDER.filter((m) => held.has(m));
  return keyFromName(keyName, modifiers);
}

/**
 * Parse whitespace-separated chords such as "Control+A Backspace",
 * "Shift+Tab" or "Enter". Throws on an unknown key or an empty input.
 */
export function parseKeySequence(keys: string): KeyChord[] {
  const tokens = keys.trim().split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length === 0) throw new Error("No keys given");
  return tokens.map(parseChord);
}

/** One chord per character of `text`; a newline (LF or CRLF) is Enter. */
export function textToChords(text: string): KeyChord[] {
  const chords: KeyChord[] = [];
  const chars = Array.from(text.replace(/\r\n?/g, "\n"));
  for (const ch of chars) {
    if (ch === "\n") {
      chords.push({ modifiers: [], ...NAMED_KEYS.enter, printable: false });
    } else {
      chords.push(charChord(ch, []));
    }
  }
  return chords;
}
