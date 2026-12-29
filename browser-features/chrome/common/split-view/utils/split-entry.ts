/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Ways into split view (Trome): the toolbar button and the palette's
 * "Split with tab…". Both drive Firefox's own split view (`addTabSplitView`,
 * `about:opentabs`); Floorp's split-view patches then add layouts and more
 * panes on top, as for every other way in. Telemetry triggers reuse
 * Firefox's documented values ("menu_add", "menu_open", "menu_separate").
 */

/** The split view a tab belongs to; Firefox's `tab-split-view-wrapper`. */
export interface EntrySplit {
  tabs: EntryTab[];
  addTabs(tabs: EntryTab[]): void;
  unsplitTabs(trigger: string | null): void;
}

export interface EntryTab {
  label: string;
  pinned: boolean;
  hidden: boolean;
  // `object` so tests can pass any stand-in; Firefox gives the wrapper.
  splitview: EntrySplit | object | null;
}

export interface EntryGBrowser {
  tabs: EntryTab[];
  selectedTab: EntryTab;
  addTabSplitView(
    tabs: EntryTab[],
    options?: { insertBefore?: EntryTab | null; trigger?: string },
  ): unknown;
  addTrustedTab(url: string): EntryTab;
}

/** Firefox's picker page for the empty pane of a new split view. */
export const OPEN_TABS_PICKER_URL = "about:opentabs";

/** Pinned and hidden tabs cannot split; Firefox refuses them too. */
function isSplittable(tab: EntryTab): boolean {
  return !tab.pinned && !tab.hidden;
}

/**
 * "Split with tab…" makes a two-pane split only (proposal 2.7); more panes
 * stay in Floorp's layout picker. So it is offered only for a free tab.
 */
export function canSplitWithTab(gBrowser: EntryGBrowser): boolean {
  const selected = gBrowser.selectedTab;
  return !!selected && isSplittable(selected) && !selected.splitview;
}

/** Tabs the current tab can split with: free, visible, not pinned. */
export function splitCandidates(
  tabs: readonly EntryTab[],
  selected: EntryTab,
): EntryTab[] {
  if (!selected || !isSplittable(selected) || selected.splitview) return [];
  return tabs.filter((tab) =>
    tab !== selected && isSplittable(tab) && !tab.splitview
  );
}

function splitOf(tab: EntryTab): EntrySplit | null {
  const split = tab.splitview as Partial<EntrySplit> | null;
  return split && Array.isArray(split.tabs) ? split as EntrySplit : null;
}

export type SplitWithResult = "created" | "in-split" | "invalid";

/** Put `tab` beside the current tab in a new two-pane split view. */
export function splitSelectedWith(
  gBrowser: EntryGBrowser,
  tab: EntryTab,
): SplitWithResult {
  const selected = gBrowser.selectedTab;
  if (selected?.splitview) return "in-split";
  if (
    !selected || tab === selected || !isSplittable(selected) ||
    !isSplittable(tab) || tab.splitview
  ) {
    return "invalid";
  }
  gBrowser.addTabSplitView([selected, tab], {
    insertBefore: selected,
    trigger: "menu_open",
  });
  return "created";
}

export type ToggleResult = "opened" | "separated" | "unavailable";

/**
 * The toolbar button: separate the current split view, or split the current
 * tab with Firefox's open-tabs picker (what Firefox's own "Add Split View"
 * shortcut does).
 */
export function toggleSplitView(gBrowser: EntryGBrowser): ToggleResult {
  const selected = gBrowser.selectedTab;
  const current = splitOf(selected);
  if (current) {
    current.unsplitTabs("menu_separate");
    return "separated";
  }
  if (!selected || !isSplittable(selected)) return "unavailable";
  const picker = gBrowser.addTrustedTab(OPEN_TABS_PICKER_URL);
  gBrowser.addTabSplitView([selected, picker], {
    insertBefore: selected,
    trigger: "menu_add",
  });
  gBrowser.selectedTab = picker;
  return "opened";
}
