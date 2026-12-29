// SPDX-License-Identifier: MPL-2.0

/**
 * IME-safe typing for the palette search box.
 *
 * While an input method is composing (Windows Vietnamese Telex, Japanese,
 * Chinese...), the box holds half-typed text such as "tie" on the way to
 * "tiếng". Searching on every composing step flickers the list and can move
 * the selection under the user's finger, and the Enter that commits the text
 * must not run the selected command.
 *
 * UniKey and EVKey do not compose: they rewrite the text with backspaces, so
 * every step is a plain input event. Accent-insensitive search
 * (`text-fold.ts`) keeps those intermediate steps matching.
 */

/** True for a key event that belongs to an IME composition. */
export function isImeKeyEvent(event: KeyboardEvent): boolean {
  // keyCode 229 / "Process" is what Windows IMEs report for keys they eat.
  return event.isComposing || event.key === "Process" ||
    event.keyCode === 229;
}

export interface ImeAwareInputHandlers {
  onInput: (event: Event) => void;
  onCompositionStart: (event: Event) => void;
  onCompositionEnd: (event: Event) => void;
  /** Forget a pending commit echo (the box lost focus or the palette hid). */
  onBlur: () => void;
}

/**
 * Calls `onValue` with the box's value for plain typing and once per
 * committed composition, never for composing steps.
 */
export function createImeAwareInput(
  onValue: (value: string) => void,
): ImeAwareInputHandlers {
  // Gecko may follow compositionend with a plain input event carrying the
  // same value; skip that one echo only (the box can also be set by code).
  let committed: string | null = null;

  const valueOf = (target: EventTarget | null) =>
    (target as HTMLInputElement | null)?.value ?? "";

  return {
    // No "composing" flag of our own: a compositionend that never comes
    // (focus moved, IME switched) would leave it stuck. Gecko marks every
    // input event of a composition with isComposing.
    onInput(event) {
      if ((event as InputEvent).isComposing) return;
      const value = valueOf(event.target);
      const echo = committed === value;
      committed = null;
      if (!echo) onValue(value);
    },
    onCompositionStart() {
      committed = null;
    },
    onCompositionEnd(event) {
      committed = valueOf(event.target);
      onValue(committed);
    },
    onBlur() {
      committed = null;
    },
  };
}
