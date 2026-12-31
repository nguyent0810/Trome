// SPDX-License-Identifier: MPL-2.0

/**
 * Binds the page-tool plan to a browser window: reads the selected tab's
 * state off Gecko when the palette opens, and runs Gecko's own tools (Tab
 * Notes, Reader View, Translations, Mini Window) or the sidebar rail's
 * pop-out. Nothing here runs before the palette opens.
 */

import i18next from "i18next";
import type { PageToolPlan, PageToolState, PaletteCommand } from "../types.ts";
import { isLanguage, planPageTools, TRANSLATE_TARGET } from "./plan.ts";

interface LanguagePair {
  sourceLanguage: string;
  targetLanguage: string;
}

interface TranslationsActor {
  languageState?: {
    detectedLanguages?: { docLangTag?: string } | null;
    requestedLanguagePair?: LanguagePair | null;
  } | null;
  getLangTags?(): Promise<{ docLangTag?: string } | null>;
  translate(pair: LanguagePair, reportAsAutoTranslate: boolean): Promise<void>;
  restorePage(): void;
}

interface PageBrowser {
  isArticle?: boolean;
  currentURI?: { spec: string; scheme: string };
}

interface PageTab {
  canonicalUrl?: string;
}

type PageToolWindow = Window & {
  gBrowser?: {
    selectedTab?: PageTab;
    selectedBrowser?: PageBrowser;
    tabNoteMenu?: { openPanel(tab: PageTab): void } | null;
  };
  floorpPanelSidebarPopOut?: (panelId?: string) => boolean;
  AboutReaderParent?: {
    toggleReaderMode(event: { target: Element }): void;
  };
  TranslationsParent?: {
    getIsTranslationsEngineSupported(): boolean;
    isFullPageTranslationsRestrictedForPage(browser: PageBrowser): boolean;
    getTranslationsActor(browser: PageBrowser): TranslationsActor;
  };
  FullPageTranslationsPanel?: {
    open(event: Event): Promise<void>;
  };
};

const MINI_WINDOW_MODULE =
  "moz-src:///browser/components/miniwindow/MiniWindowManager.sys.mjs";

const WEB_SCHEMES: ReadonlySet<string> = new Set(["http", "https", "file"]);

function readBoolPref(name: string): boolean {
  try {
    return Services.prefs.getBoolPref(name, false);
  } catch {
    return false;
  }
}

function canParseUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function translationsActor(win: PageToolWindow): TranslationsActor | null {
  const browser = win.gBrowser?.selectedBrowser;
  if (!browser || !win.TranslationsParent) return null;
  try {
    return win.TranslationsParent.getTranslationsActor(browser);
  } catch {
    return null;
  }
}

function readTranslations(
  win: PageToolWindow,
): Pick<
  PageToolState,
  "translationsEnabled" | "translatable" | "pageLanguage" | "translatedTo"
> {
  const none = {
    translationsEnabled: false,
    translatable: false,
    pageLanguage: null,
    translatedTo: null,
  };
  const parent = win.TranslationsParent;
  const browser = win.gBrowser?.selectedBrowser;
  if (!parent || !browser || !readBoolPref("browser.translations.enable")) {
    return none;
  }
  try {
    if (!parent.getIsTranslationsEngineSupported()) return none;
    // The actor exists only where Translations may run (no about: pages).
    const actor = parent.isFullPageTranslationsRestrictedForPage(browser)
      ? null
      : translationsActor(win);
    if (!actor) return { ...none, translationsEnabled: true };
    const state = actor.languageState;
    return {
      translationsEnabled: true,
      translatable: true,
      pageLanguage: state?.detectedLanguages?.docLangTag ?? null,
      translatedTo: state?.requestedLanguagePair?.targetLanguage ?? null,
    };
  } catch {
    return none;
  }
}

/**
 * Reads what decides the page tools. Call it before the palette takes focus:
 * whether the user was in the sidebar app is read from the focused element.
 */
export function readPageToolState(win: Window): PageToolState {
  const w = win as PageToolWindow;
  const tab = w.gBrowser?.selectedTab;
  const browser = w.gBrowser?.selectedBrowser;
  const spec = browser?.currentURI?.spec ?? "";
  const scheme = browser?.currentURI?.scheme ?? "";
  const doc = w.document;
  const panelBox = doc?.getElementById("panel-sidebar-box") ?? null;
  const panelShown = !!panelBox && !panelBox.hidden &&
    panelBox.getBoundingClientRect().width > 0;
  const active = doc?.activeElement ?? null;
  return {
    notesEnabled: readBoolPref("browser.tabs.notes.enabled") &&
      !!w.gBrowser?.tabNoteMenu,
    noteEligible: canParseUrl(tab?.canonicalUrl),
    readerArticle: browser?.isArticle === true && !!w.AboutReaderParent,
    inReader: spec.startsWith("about:reader") && !!w.AboutReaderParent,
    ...readTranslations(w),
    panelPopOut: typeof w.floorpPanelSidebarPopOut === "function",
    panelShown,
    panelFocused: panelShown && !!active && !!panelBox?.contains(active),
    miniWindow: readBoolPref("browser.mini-window.enabled") &&
      !doc?.documentElement?.hasAttribute("mini-window"),
    tabPoppable: WEB_SCHEMES.has(scheme),
  };
}

/** The state read when the palette last opened in each window. */
const openedState = new WeakMap<Window, PageToolState>();
/** Rows built per state, so every keystroke reuses the same objects. */
const builtRows = new WeakMap<PageToolState, PaletteCommand[]>();

/** Called when the palette opens, before it takes focus. */
export function capturePageToolState(win: Window): void {
  try {
    openedState.set(win, readPageToolState(win));
  } catch (e) {
    console.error("[command-palette] Failed to read page tools", e);
    openedState.delete(win);
  }
}

const t = (key: string, defaultValue: string): string =>
  i18next.t(`commandPalette.trome.${key}`, { defaultValue });

async function translateToVietnamese(win: PageToolWindow): Promise<void> {
  const actor = translationsActor(win);
  if (!actor) return;
  const tags = actor.languageState?.detectedLanguages ??
    await actor.getLangTags?.();
  const source = tags?.docLangTag;
  if (source && !isLanguage(source, TRANSLATE_TARGET)) {
    await actor.translate(
      { sourceLanguage: source, targetLanguage: TRANSLATE_TARGET },
      false,
    );
    return;
  }
  // The language is unknown: let the user pick it in Firefox's own panel.
  const appMenu = win.document.getElementById("PanelUI-menu-button");
  await win.FullPageTranslationsPanel?.open(
    {
      type: "command",
      target: appMenu,
      stopPropagation() {},
    } as unknown as Event,
  );
}

function popOutTab(win: PageToolWindow): void {
  const tab = win.gBrowser?.selectedTab;
  if (!tab) return;
  const { MiniWindowManager } = ChromeUtils.importESModule(
    MINI_WINDOW_MODULE,
  ) as {
    MiniWindowManager: {
      popTabs(tabs: PageTab[], entryPoint: string): Promise<void>;
    };
  };
  MiniWindowManager.popTabs([tab], "tab_context_menu").catch((e) =>
    console.error("[command-palette] Mini Window failed", e)
  );
}

function rowFor(tool: PageToolPlan): PaletteCommand {
  const base = { category: "page" };
  switch (tool.id) {
    case "trome-tab-note":
      return {
        ...base,
        id: tool.id,
        label: t("tabNote", "Note on This Page"),
        description: t(
          "tabNoteDescription",
          "Jot down a note that shows again when you come back to this page",
        ),
        keywords: ["ghi chu", "ghi chu trang", "note", "tab note", "memo"],
        fn: (win) => {
          const w = win as PageToolWindow;
          const tab = w.gBrowser?.selectedTab;
          if (tab) w.gBrowser?.tabNoteMenu?.openPanel(tab);
        },
      };
    case "trome-reader-view":
      return {
        ...base,
        id: tool.id,
        label: tool.action === "exit"
          ? t("readerExit", "Close Reader View")
          : t("readerEnter", "Reader View"),
        description: tool.action === "exit"
          ? t("readerExitDescription", "Back to the original page")
          : t(
            "readerEnterDescription",
            "Show only the article, without ads and menus",
          ),
        keywords: ["che do doc", "doc bai", "reader", "reader view", "doc"],
        fn: (win) => {
          (win as PageToolWindow).AboutReaderParent?.toggleReaderMode({
            target: win.document.documentElement,
          });
        },
      };
    case "trome-translate-vi":
      return {
        ...base,
        id: tool.id,
        label: tool.action === "restore"
          ? t("translateRestore", "Show the Original Page")
          : t("translate", "Translate Page to Vietnamese"),
        description: tool.action === "restore"
          ? t(
            "translateRestoreDescription",
            "Remove the Vietnamese translation",
          )
          : t(
            "translateDescription",
            "Translated on this computer; the page is not sent anywhere",
          ),
        keywords: [
          "dich",
          "dich trang",
          "tieng viet",
          "ban goc",
          "translate",
          "vietnamese",
        ],
        fn: (win) => {
          const w = win as PageToolWindow;
          if (tool.action === "restore") {
            translationsActor(w)?.restorePage();
            return;
          }
          translateToVietnamese(w).catch((e) =>
            console.error("[command-palette] Translation failed", e)
          );
        },
      };
    case "trome-pop-out":
      return {
        ...base,
        id: tool.id,
        label: tool.target === "panel"
          ? t("popOutPanel", "Pop Out App to a Floating Window")
          : t("popOutTab", "Pop Out Tab to a Floating Window"),
        description: tool.target === "panel"
          ? t(
            "popOutPanelDescription",
            "Move the open sidebar app to a small window of its own",
          )
          : t(
            "popOutTabDescription",
            "Move this tab to a small window that stays on top",
          ),
        keywords: [
          "tach",
          "tach ra",
          "cua so noi",
          "cua so nho",
          "pop out",
          "mini window",
          "pip",
        ],
        fn: (win) => {
          const w = win as PageToolWindow;
          if (tool.target === "panel") {
            w.floorpPanelSidebarPopOut?.();
          } else {
            popOutTab(w);
          }
        },
      };
  }
}

/**
 * Page-tool rows for this window: from the state read when the palette
 * opened, or read now when it has not opened yet (a shortcut lookup).
 */
export function getPageToolCommands(win: Window | undefined): PaletteCommand[] {
  if (!win) return [];
  let state = openedState.get(win);
  if (!state) {
    try {
      state = readPageToolState(win);
    } catch {
      return [];
    }
  }
  let rows = builtRows.get(state);
  if (!rows) {
    rows = planPageTools(state).map(rowFor);
    builtRows.set(state, rows);
  }
  return rows;
}

/**
 * Every page tool, whether or not it applies to the current tab: the
 * settings page offers them all for @prefix shortcuts.
 */
export function pageToolCatalogue(): PaletteCommand[] {
  const all: PageToolPlan[] = [
    { id: "trome-tab-note" },
    { id: "trome-reader-view", action: "enter" },
    { id: "trome-translate-vi", action: "translate" },
    { id: "trome-pop-out", target: "tab" },
  ];
  return all.map(rowFor);
}

const PAGE_TOOL_IDS: ReadonlySet<string> = new Set([
  "trome-tab-note",
  "trome-reader-view",
  "trome-translate-vi",
  "trome-pop-out",
]);

export function isPageToolCommand(id: string): boolean {
  return PAGE_TOOL_IDS.has(id);
}
