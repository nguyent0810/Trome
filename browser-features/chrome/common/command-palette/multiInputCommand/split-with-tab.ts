// SPDX-License-Identifier: MPL-2.0

import i18next from "i18next";
import type {
  CommandStepChoice,
  PaletteCommand,
  StepChoicesResult,
} from "#features-chrome/common/command-palette/types.ts";
import {
  canSplitWithTab,
  type EntryGBrowser,
  type EntryTab,
  splitCandidates,
  splitSelectedWith,
} from "#features-chrome/common/split-view/utils/split-entry.ts";
import { getTabIdentity } from "#features-chrome/utils/tab-identity.ts";

export const SPLIT_WITH_TAB_COMMAND_ID = "trome-split-with-tab";

type SplitTab = EntryTab & XULElement & {
  linkedBrowser?: { currentURI?: { spec?: string } };
};

interface SplitGBrowser extends EntryGBrowser {
  tabs: SplitTab[];
}

function gBrowserOf(win: Window): SplitGBrowser | null {
  return (win as Window & { gBrowser?: SplitGBrowser }).gBrowser ?? null;
}

function isSplitViewEnabled(): boolean {
  return Services.prefs.getBoolPref("browser.tabs.splitView.enabled", false);
}

/**
 * Listed only when it can act: split view on and the current tab free (not
 * pinned, not already split). It never adds a third pane.
 */
export function isSplitWithTabAvailable(win?: Window): boolean {
  const gBrowser = win ? gBrowserOf(win) : null;
  return !!gBrowser?.selectedTab && isSplitViewEnabled() &&
    canSplitWithTab(gBrowser);
}

function loadSplitChoices(
  win: Window = globalThis as unknown as Window,
): Promise<CommandStepChoice[] | StepChoicesResult> {
  const gBrowser = gBrowserOf(win);
  if (!gBrowser) return Promise.resolve([]);
  const choices = (splitCandidates(gBrowser.tabs, gBrowser.selectedTab) as SplitTab[])
    .map((tab) => ({
      label: tab.label,
      value: getTabIdentity(tab),
      description: tab.linkedBrowser?.currentURI?.spec ?? "",
    }));
  return Promise.resolve(choices);
}

/** "Chia đôi với thẻ…": pick an open tab to show beside the current one. */
export const splitWithTabCommand: PaletteCommand = {
  id: SPLIT_WITH_TAB_COMMAND_ID,
  get label() {
    return i18next.t("commandPalette.splitWithTab", {
      defaultValue: "Split with Tab…",
    });
  },
  get description() {
    return i18next.t("commandPalette.splitWithTabDescription", {
      defaultValue: "Show an open tab beside the current one",
    });
  },
  category: "tabs",
  keywords: ["split", "split view", "side by side", "chia doi", "chia man hinh"],
  get steps() {
    return [
      {
        id: "tab",
        label: i18next.t("commandPalette.splitWithTabStepLabel", {
          defaultValue: "Choose a tab to show beside this one",
        }),
        placeholder: i18next.t("commandPalette.splitWithTabStepPlaceholder", {
          defaultValue: "Type a tab name…",
        }),
        choicesLoader: loadSplitChoices,
      },
    ];
  },
  fn: (win: Window, args?: Record<string, string>) => {
    const identity = args?.tab;
    const gBrowser = gBrowserOf(win);
    if (!identity || !gBrowser) return;
    const tab = gBrowser.tabs.find((candidate) =>
      getTabIdentity(candidate) === identity
    );
    if (!tab) return;
    try {
      const result = splitSelectedWith(gBrowser, tab);
      if (result !== "created") {
        console.warn("[CommandPalette] Split with tab not possible:", result);
      }
    } catch (error) {
      console.error("[CommandPalette] Split with tab failed", error);
    }
  },
};
