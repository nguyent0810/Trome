// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { planPageTools } from "../page-tools/plan.ts";
import type { PageToolPlan, PageToolState } from "../types.ts";

/** A plain web page in a window with every Gecko tool switched off. */
function state(overrides: Partial<PageToolState> = {}): PageToolState {
  return {
    notesEnabled: false,
    noteEligible: false,
    readerArticle: false,
    inReader: false,
    translationsEnabled: false,
    translatable: false,
    pageLanguage: null,
    translatedTo: null,
    panelPopOut: false,
    panelFocused: false,
    panelShown: false,
    miniWindow: false,
    tabPoppable: false,
    ...overrides,
  };
}

function plan(overrides: Partial<PageToolState>): string {
  return planPageTools(state(overrides)).map(describe).join(" ");
}

function describe(tool: PageToolPlan): string {
  switch (tool.id) {
    case "trome-tab-note":
      return "note";
    case "trome-reader-view":
      return `reader:${tool.action}`;
    case "trome-translate-vi":
      return `translate:${tool.action}`;
    case "trome-pop-out":
      return `popout:${tool.target}`;
  }
}

/** Nothing is offered where nothing applies: no dead rows in the palette. */
function testNothingApplies(): void {
  assertEquals(plan({}), "", "a page with every tool off");
}

/** Tab Notes need the Labs pref and a page a note can attach to. */
function testNotes(): void {
  assertEquals(plan({ notesEnabled: true, noteEligible: true }), "note", "on");
  assertEquals(plan({ notesEnabled: false, noteEligible: true }), "", "off");
  assertEquals(
    plan({ notesEnabled: true, noteEligible: false }),
    "",
    "a page without a canonical URL (New Tab)",
  );
}

/** Reader View is offered on articles, and to leave it once inside. */
function testReader(): void {
  assertEquals(plan({ readerArticle: true }), "reader:enter", "an article");
  assertEquals(plan({ inReader: true }), "reader:exit", "inside Reader View");
  assertEquals(plan({ readerArticle: false }), "", "not an article");
}

/** Translation to Vietnamese, or back to the original once translated. */
function testTranslate(): void {
  const on = { translationsEnabled: true, translatable: true };
  assertEquals(
    plan({ ...on, pageLanguage: "en" }),
    "translate:translate",
    "an English page",
  );
  assertEquals(
    plan({ ...on, pageLanguage: null }),
    "translate:translate",
    "language not detected yet: the command finds out",
  );
  assertEquals(plan({ ...on, pageLanguage: "vi" }), "", "already Vietnamese");
  assertEquals(
    plan({ ...on, pageLanguage: "vi-VN" }),
    "",
    "a regional Vietnamese tag",
  );
  assertEquals(
    plan({ ...on, pageLanguage: "en", translatedTo: "vi" }),
    "translate:restore",
    "translated to Vietnamese: show the original",
  );
  assertEquals(
    plan({ ...on, pageLanguage: "en", translatedTo: "fr" }),
    "translate:translate",
    "translated to another language",
  );
  assertEquals(
    plan({ translationsEnabled: true, translatable: false }),
    "",
    "about: pages and PDFs",
  );
  assertEquals(
    plan({ translationsEnabled: false, translatable: true }),
    "",
    "Translations off or no engine",
  );
}

/**
 * The focused app pops out first; else the tab, through Mini Window; else
 * the app shown beside the page.
 */
function testPopOut(): void {
  assertEquals(
    plan({ panelPopOut: true, panelShown: true, panelFocused: true }),
    "popout:panel",
    "the focused app",
  );
  assertEquals(
    plan({
      panelPopOut: true,
      panelShown: true,
      panelFocused: true,
      miniWindow: true,
      tabPoppable: true,
    }),
    "popout:panel",
    "the focused app wins over the tab",
  );
  assertEquals(
    plan({
      panelPopOut: true,
      panelShown: true,
      miniWindow: true,
      tabPoppable: true,
    }),
    "popout:tab",
    "the tab when the app is not focused",
  );
  assertEquals(
    plan({ panelPopOut: true, panelShown: true }),
    "popout:panel",
    "the shown app when the tab cannot pop",
  );
  assertEquals(
    plan({ miniWindow: true, tabPoppable: true }),
    "popout:tab",
    "a web page with Mini Window on",
  );
  assertEquals(
    plan({ miniWindow: false, tabPoppable: true }),
    "",
    "Mini Window off",
  );
  assertEquals(
    plan({ panelPopOut: false, panelShown: true, panelFocused: true }),
    "",
    "the rail does not publish a pop-out",
  );
  assertEquals(
    plan({ panelPopOut: true, panelShown: false }),
    "",
    "no app shown",
  );
}

/** Rows come in a stable order, whatever applies. */
function testOrder(): void {
  assertEquals(
    plan({
      notesEnabled: true,
      noteEligible: true,
      readerArticle: true,
      translationsEnabled: true,
      translatable: true,
      miniWindow: true,
      tabPoppable: true,
    }),
    "note reader:enter translate:translate popout:tab",
    "note, reader, translate, pop-out",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "nothing applies", fn: testNothingApplies },
    { name: "tab notes", fn: testNotes },
    { name: "reader view", fn: testReader },
    { name: "translate to Vietnamese", fn: testTranslate },
    { name: "pop out to a floating window", fn: testPopOut },
    { name: "stable order", fn: testOrder },
  ];
  await runTests("pageTools.test.ts", tests);
}
