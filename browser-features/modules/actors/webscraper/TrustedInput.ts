/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Trusted keyboard input through nsITextInputProcessor.
 *
 * Events come out with `isTrusted === true` and go through the editor the
 * way a real keyboard's do, so React-controlled inputs and contenteditable
 * composers see the change. It needs no OS focus: it works while the window
 * is minimized or covered. Runs in the content process (NRWebScraperChild).
 */

import { deepQuerySelector } from "./utils.ts";
import { type KeyChord, parseKeySequence, textToChords } from "./KeyCombo.ts";
import type { TrustedInputResult } from "./types.ts";

interface TextInputProcessor {
  beginInputTransactionForTests(
    win: Window,
    callback: (
      tip: TextInputProcessor,
      notification: { type: string },
    ) => boolean,
  ): boolean;
  beginInputTransaction(
    win: Window,
    callback: (
      tip: TextInputProcessor,
      notification: { type: string },
    ) => boolean,
  ): boolean;
  keydown(event: KeyboardEvent, flags?: number): number;
  keyup(event: KeyboardEvent, flags?: number): boolean;
  commitCompositionWith(text: string): boolean;
  commitComposition(): void;
  cancelComposition(): void;
}

type KeyboardEventCtor = new (
  type: string,
  init: Record<string, unknown>,
) => KeyboardEvent;

/** nsITextInputProcessor flag: `key` holds a key name, not text. */
const KEY_NON_PRINTABLE_KEY = 0x02;

export interface TrustedInputDeps {
  win: Window;
  doc: Document;
  sleep(ms: number): Promise<void>;
}

function createTip(): TextInputProcessor {
  return (Cc as unknown as Record<
    string,
    { createInstance(iid: unknown): TextInputProcessor }
  >)["@mozilla.org/text-input-processor;1"].createInstance(
    (Ci as unknown as Record<string, unknown>).nsITextInputProcessor,
  );
}

/**
 * Starts an input transaction for `win`. The callback answers IME requests
 * from the editor (commit or cancel a composition) the way an IME would.
 */
function beginTransaction(
  win: Window,
  forTests: boolean,
): TextInputProcessor | null {
  const tip = createTip();
  const callback = (
    processor: TextInputProcessor,
    notification: { type: string },
  ) => {
    switch (notification.type) {
      case "request-to-commit":
        processor.commitComposition();
        return true;
      case "request-to-cancel":
        processor.cancelComposition();
        return true;
      default:
        return true;
    }
  };
  const began = forTests
    ? tip.beginInputTransactionForTests(win, callback)
    : tip.beginInputTransaction(win, callback);
  return began ? tip : null;
}

function readValue(el: Element | null): string | null {
  if (!el) return null;
  const value = (el as HTMLInputElement).value;
  if (typeof value === "string") return value;
  return el.textContent;
}

function isTextControl(el: Element): el is HTMLInputElement {
  return typeof (el as HTMLInputElement).setSelectionRange === "function" &&
    typeof (el as HTMLInputElement).value === "string";
}

/** Put the caret at the end, or select everything when `selectAll`. */
function placeCaret(doc: Document, el: HTMLElement, selectAll: boolean): void {
  if (isTextControl(el)) {
    try {
      const end = el.value.length;
      el.setSelectionRange(selectAll ? 0 : end, end);
    } catch {
      // Inputs like type=email refuse selection ranges; typing still works.
    }
    return;
  }
  const selection = doc.getSelection();
  if (!selection) return;
  if (selectAll) {
    selection.selectAllChildren(el);
  } else {
    selection.selectAllChildren(el);
    selection.collapseToEnd();
  }
}

function isNotAvailable(e: unknown): boolean {
  return (e as { result?: number } | null)?.result === 0x80040111 ||
    /NS_ERROR_NOT_AVAILABLE/.test(String(e));
}

/**
 * Presses chords in one input transaction.
 *
 * A normal (non-test) transaction only lasts while the window is the active
 * one: in a background or minimized window the content process's own IME
 * handling ends it right after the first keydown ("notify-end-input-
 * transaction", then NS_ERROR_NOT_AVAILABLE). So a window without focus
 * gets a test transaction from the start; its events are just as trusted
 * (isTrusted, editor input). A focused window starts normal and switches if
 * Gecko still refuses.
 */
class KeyPresser {
  private tip: TextInputProcessor | null = null;
  transaction: "native" | "tests";

  constructor(
    private win: Window,
    private KE: KeyboardEventCtor,
    focused: boolean,
  ) {
    this.transaction = focused ? "native" : "tests";
  }

  begin(): boolean {
    this.tip = beginTransaction(this.win, this.transaction === "tests");
    if (!this.tip && this.transaction === "native") {
      this.transaction = "tests";
      this.tip = beginTransaction(this.win, true);
    }
    return !!this.tip;
  }

  private event(key: string, code: string, keyCode: number): KeyboardEvent {
    return new this.KE("", { key, code, keyCode });
  }

  private pressOnce(chord: KeyChord): boolean {
    const tip = this.tip!;
    const modifierKeys = chord.modifiers.map((m) => parseKeySequence(m)[0]);
    for (const mod of modifierKeys) {
      tip.keydown(
        this.event(mod.key, mod.code, mod.keyCode),
        KEY_NON_PRINTABLE_KEY,
      );
    }
    // A key name ("Enter", "ArrowUp") rather than one character of text.
    const flags = Array.from(chord.key).length > 1 ? KEY_NON_PRINTABLE_KEY : 0;
    const result = tip.keydown(
      this.event(chord.key, chord.code, chord.keyCode),
      flags,
    );
    tip.keyup(this.event(chord.key, chord.code, chord.keyCode), flags);
    for (const mod of modifierKeys.reverse()) {
      tip.keyup(
        this.event(mod.key, mod.code, mod.keyCode),
        KEY_NON_PRINTABLE_KEY,
      );
    }
    // KEYDOWN_IS_CONSUMED (bit 0): the page called preventDefault().
    return (result & 0x01) === 0;
  }

  /** Press one chord; true when the page did not cancel its keydown. */
  press(chord: KeyChord): boolean {
    try {
      return this.pressOnce(chord);
    } catch (e) {
      if (this.transaction !== "native" || !isNotAvailable(e)) throw e;
      this.transaction = "tests";
      if (!this.begin()) throw e;
      return this.pressOnce(chord);
    }
  }

  commit(text: string): void {
    try {
      this.tip!.commitCompositionWith(text);
    } catch (e) {
      if (this.transaction !== "native" || !isNotAvailable(e)) throw e;
      this.transaction = "tests";
      if (!this.begin()) throw e;
      this.tip!.commitCompositionWith(text);
    }
  }
}

function keyboardCtor(win: Window): KeyboardEventCtor {
  return (win as unknown as { KeyboardEvent: KeyboardEventCtor })
    .KeyboardEvent;
}

function resolveTarget(
  doc: Document,
  selector: string | undefined,
): HTMLElement | null {
  if (selector) return deepQuerySelector(doc, selector) as HTMLElement | null;
  return (doc.activeElement as HTMLElement | null) ?? doc.body;
}

/**
 * Type `text` into the element. `clear` empties it first (select all, then
 * Backspace, so the page sees a normal delete). `delayMs` waits between keys
 * for editors that debounce. `mode: "ime"` commits the whole text at once
 * as an input method would (fast; fires beforeinput/input, no key events).
 */
export async function typeTrusted(
  deps: TrustedInputDeps,
  selector: string | undefined,
  text: string,
  options: { delayMs?: number; clear?: boolean; ime?: boolean } = {},
): Promise<TrustedInputResult> {
  const { win, doc } = deps;
  const el = resolveTarget(doc, selector);
  if (!el) return { ok: false, stage: "no-element" };
  try {
    el.focus();
    const presser = new KeyPresser(win, keyboardCtor(win), doc.hasFocus());
    if (!presser.begin()) return { ok: false, stage: "begin-failed" };
    const before = readValue(el) ?? "";
    if (options.clear && before.length > 0) {
      placeCaret(doc, el, true);
      presser.press(parseKeySequence("Backspace")[0]);
    } else {
      placeCaret(doc, el, false);
    }
    const delay = Math.max(0, Math.min(options.delayMs ?? 0, 5000));
    let pressed = 0;
    if (options.ime) {
      presser.commit(text);
    } else {
      for (const chord of textToChords(text)) {
        presser.press(chord);
        pressed++;
        if (delay > 0) await deps.sleep(delay);
      }
    }
    return {
      ok: true,
      stage: "done",
      keys: pressed,
      value: readValue(el),
      activeIsTarget: doc.activeElement === el,
      transaction: presser.transaction,
    };
  } catch (e) {
    return { ok: false, stage: "threw", error: String(e) };
  }
}

/**
 * Press chords such as "Control+A", "Shift+Tab" or "Control+A Backspace" on
 * the focused element, or on `selector` after focusing it.
 */
export async function pressTrusted(
  deps: TrustedInputDeps,
  keys: string,
  selector?: string,
  delayMs = 0,
): Promise<TrustedInputResult> {
  const { win, doc } = deps;
  let chords: KeyChord[];
  try {
    chords = parseKeySequence(keys);
  } catch (e) {
    return { ok: false, stage: "bad-keys", error: String(e) };
  }
  try {
    if (selector) {
      const el = deepQuerySelector(doc, selector) as HTMLElement | null;
      if (!el) return { ok: false, stage: "no-element" };
      el.focus();
    }
    const presser = new KeyPresser(win, keyboardCtor(win), doc.hasFocus());
    if (!presser.begin()) return { ok: false, stage: "begin-failed" };
    let notPrevented = 0;
    for (const chord of chords) {
      if (presser.press(chord)) notPrevented++;
      if (delayMs > 0) await deps.sleep(Math.min(delayMs, 5000));
    }
    const active = doc.activeElement;
    return {
      ok: true,
      stage: "done",
      keys: chords.length,
      notPrevented,
      value: readValue(active),
      transaction: presser.transaction,
    };
  } catch (e) {
    return { ok: false, stage: "threw", error: String(e) };
  }
}
