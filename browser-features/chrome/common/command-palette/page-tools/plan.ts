// SPDX-License-Identifier: MPL-2.0

/**
 * Which of Gecko's page tools the palette offers for the selected tab.
 *
 * Pure: window-api.ts reads the state off Gecko when the palette opens, and
 * this module only decides, so a tool that does not apply never shows a row.
 */

import type { PageToolPlan, PageToolState } from "../types.ts";

/** The language "Dịch trang sang tiếng Việt" translates to. */
export const TRANSLATE_TARGET = "vi";

/** "vi", "vi-VN" and "VI" are all Vietnamese. */
export function isLanguage(tag: string | null, language: string): boolean {
  return tag !== null &&
    tag.split("-")[0].toLowerCase() === language.toLowerCase();
}

function readerPlan(s: PageToolState): PageToolPlan | null {
  if (s.inReader) return { id: "trome-reader-view", action: "exit" };
  if (s.readerArticle) return { id: "trome-reader-view", action: "enter" };
  return null;
}

function translatePlan(s: PageToolState): PageToolPlan | null {
  if (!s.translationsEnabled || !s.translatable) return null;
  if (isLanguage(s.translatedTo, TRANSLATE_TARGET)) {
    return { id: "trome-translate-vi", action: "restore" };
  }
  // A page already in Vietnamese has nothing to translate. An undetected
  // language is offered: running the command detects it.
  if (s.translatedTo === null && isLanguage(s.pageLanguage, TRANSLATE_TARGET)) {
    return null;
  }
  return { id: "trome-translate-vi", action: "translate" };
}

/**
 * The app the user was in pops out first, then the tab (Mini Window), then
 * the app shown beside the page.
 */
function popOutPlan(s: PageToolState): PageToolPlan | null {
  if (s.panelPopOut && s.panelShown && s.panelFocused) {
    return { id: "trome-pop-out", target: "panel" };
  }
  if (s.miniWindow && s.tabPoppable) {
    return { id: "trome-pop-out", target: "tab" };
  }
  if (s.panelPopOut && s.panelShown) {
    return { id: "trome-pop-out", target: "panel" };
  }
  return null;
}

/** The page tools that apply, in a stable order. */
export function planPageTools(s: PageToolState): PageToolPlan[] {
  const note: PageToolPlan | null = s.notesEnabled && s.noteEligible
    ? { id: "trome-tab-note" }
    : null;
  return [note, readerPlan(s), translatePlan(s), popOutPlan(s)].filter(
    (tool): tool is PageToolPlan => tool !== null,
  );
}
