// SPDX-License-Identifier: MPL-2.0

/**
 * Accent-insensitive text for palette search: "Tin chưa đọc" -> "tin chua doc".
 *
 * Lowercases, strips the marks of Latin letters (Vietnamese tones and vowel
 * marks, "é", ...) and folds "đ"/"Đ" to "d". Marks on other scripts stay:
 * Japanese dakuten tell different words apart.
 */

const LATIN = /\p{Script=Latin}/u;
const MARK = /\p{M}/u;
const MARKS = /\p{M}/gu;
// deno-lint-ignore no-control-regex -- the whole ASCII range, NUL included, is intended.
const ASCII = /^[\x00-\x7f]*$/;

/** Labels repeat across keystrokes; fold each one once. */
const CACHE_LIMIT = 4000;
const cache = new Map<string, string>();

function foldChar(lower: string): string {
  const decomposed = lower.normalize("NFD");
  if (!LATIN.test(decomposed[0] ?? "")) return lower;
  return decomposed.replace(MARKS, "").replace(/đ/g, "d");
}

export interface FoldedText {
  folded: string;
  /**
   * `map[i]` is the index in the original text where folded character `i`
   * starts; `map[folded.length]` is the original length, so
   * `original.slice(map[a], map[b])` is the original of `folded.slice(a, b)`.
   */
  map: number[];
}

export function foldTextWithMap(text: string): FoldedText {
  let folded = "";
  const map: number[] = [];
  let latinBase = false;
  let i = 0;
  for (const ch of text) {
    if (latinBase && MARK.test(ch)) {
      // A decomposed mark after a Latin letter: drop it, the letter's range
      // in the original grows to include it.
      i += ch.length;
      continue;
    }
    const lower = ch.toLowerCase();
    const out = foldChar(lower);
    latinBase = LATIN.test(lower.normalize("NFD")[0] ?? "");
    for (let k = 0; k < out.length; k++) map.push(i);
    folded += out;
    i += ch.length;
  }
  map.push(text.length);
  return { folded, map };
}

export function foldText(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase();
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  const { folded } = foldTextWithMap(text);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(text, folded);
  return folded;
}
