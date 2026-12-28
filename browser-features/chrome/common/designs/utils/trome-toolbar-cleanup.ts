/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import type {
  TromeHandledWidgetStore,
  TromeToolbarPlacements,
} from "../type.ts";

/**
 * Buttons the Trome design takes out of the default nav-bar (plan Q9). Each
 * stays reachable from menus: the account and profiles in the app menu,
 * recently closed tabs in the History menu. Customize mode puts them back.
 */
export const TROME_CLUTTER_WIDGETS = [
  "fxa-toolbar-menu-button",
  "profile-manager-button",
  "undo-closed-tab",
] as const;

/** Comma-separated ids the tidy-up has already handled. */
export const TROME_CLEANUP_PREF = "floorp.design.trome.toolbarCleanup";

/**
 * Remove each clutter button from the nav-bar, once per button ever. A button
 * counts as handled as soon as its placement is known, wherever it is, so a
 * user who adds it back (or moved it elsewhere) keeps it. Buttons whose widget
 * does not exist yet are left for a later run. Returns the removed ids.
 */
export function tidyTromeToolbar(
  toolbar: TromeToolbarPlacements,
  store: TromeHandledWidgetStore,
): string[] {
  const handled = new Set(store.read());
  const removed: string[] = [];
  let changed = false;
  for (const id of TROME_CLUTTER_WIDGETS) {
    if (handled.has(id)) continue;
    const placement = toolbar.getPlacementOfWidget(id);
    if (!placement) continue;
    if (placement.area === "nav-bar") {
      toolbar.removeWidgetFromArea(id);
      removed.push(id);
    }
    handled.add(id);
    changed = true;
  }
  if (changed) store.write([...handled]);
  return removed;
}

/** True once every clutter button has been handled. */
export function isTromeToolbarTidy(store: TromeHandledWidgetStore): boolean {
  const handled = new Set(store.read());
  return TROME_CLUTTER_WIDGETS.every((id) => handled.has(id));
}

export function createPrefHandledWidgetStore(
  pref: string = TROME_CLEANUP_PREF,
): TromeHandledWidgetStore {
  return {
    read: () =>
      Services.prefs.getStringPref(pref, "").split(",").filter(Boolean),
    write: (ids) => Services.prefs.setStringPref(pref, ids.join(",")),
  };
}

type CustomizableUIListener = {
  onWidgetAfterCreation?: (id: string) => void;
};

type CustomizableUIModule = TromeToolbarPlacements & {
  addListener(listener: CustomizableUIListener): void;
  removeListener(listener: CustomizableUIListener): void;
};

/**
 * Run the tidy-up now and again whenever one of the buttons is created later
 * in the session (Floorp creates some widgets after the window opens). Returns
 * the teardown.
 */
export function installTromeToolbarCleanup(): () => void {
  const store = createPrefHandledWidgetStore();
  if (isTromeToolbarTidy(store)) return () => {};

  const { CustomizableUI } = ChromeUtils.importESModule(
    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
  ) as { CustomizableUI: CustomizableUIModule };

  const run = () => {
    try {
      tidyTromeToolbar(CustomizableUI, store);
    } catch (error) {
      console.error("[Designs] Trome toolbar tidy-up failed:", error);
    }
  };

  run();
  if (isTromeToolbarTidy(store)) return () => {};

  const listener: CustomizableUIListener = {
    onWidgetAfterCreation(id) {
      if ((TROME_CLUTTER_WIDGETS as readonly string[]).includes(id)) {
        run();
        if (isTromeToolbarTidy(store)) remove();
      }
    },
  };
  let active = true;
  const remove = () => {
    if (!active) return;
    active = false;
    CustomizableUI.removeListener(listener);
  };
  CustomizableUI.addListener(listener);
  return remove;
}
