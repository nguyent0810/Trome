/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * "Chia đôi" toolbar button (Trome): splits the current tab with Firefox's
 * open-tabs picker, or separates the split view the current tab is in.
 * Customizable like any toolbar button; it only listens to tab events while
 * a window is open, and does nothing else.
 */

import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import { getGBrowser } from "../data/types.js";
import {
  type EntryGBrowser,
  toggleSplitView,
} from "../utils/split-entry.ts";

export const SPLIT_ENTRY_WIDGET_ID = "trome-split-view-button";

const { CustomizableUI } = ChromeUtils.importESModule(
  "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
);

const TAB_EVENTS = [
  "TabSelect",
  "TabSplitViewActivate",
  "TabSplitViewDeactivate",
] as const;

/** `ownerGlobal` is not exposed to this scope; the document's view is. */
function windowOf(
  node: Element | null,
): (Window & { gBrowser?: EntryGBrowser }) | null {
  return (node?.ownerDocument?.defaultView as
    | (Window & { gBrowser?: EntryGBrowser })
    | null) ?? null;
}

function buttonIn(doc: Document | null | undefined): XULElement | null {
  return (doc?.getElementById(SPLIT_ENTRY_WIDGET_ID) as XULElement | null) ??
    null;
}

/** Pressed while the current tab is in a split view; label says what a click does. */
function syncButton(node?: XULElement): void {
  const button = node ?? buttonIn(document);
  if (!button) return;
  // The widget is shared by all windows: read the button's own window.
  const win = windowOf(button);
  const active = !!win?.gBrowser?.selectedTab?.splitview;
  button.toggleAttribute("checked", active);
  button.setAttribute("aria-pressed", String(active));
  button.setAttribute(
    "label",
    i18next.t("splitView.toolbarButton.label", { defaultValue: "Split View" }),
  );
  button.setAttribute(
    "tooltiptext",
    active
      ? i18next.t("splitView.toolbarButton.tooltipActive", {
        defaultValue: "Separate split view",
      })
      : i18next.t("splitView.toolbarButton.tooltip", {
        defaultValue: "Split view: show two tabs side by side",
      }),
  );
}

function onTabEvent(): void {
  syncButton();
}

export function initSplitEntryButton(): void {
  // Widgets are per profile; later windows reuse the one created first.
  const widget = CustomizableUI.getWidget(SPLIT_ENTRY_WIDGET_ID);
  if (!widget || widget.type === "custom") {
    CustomizableUI.createWidget({
      id: SPLIT_ENTRY_WIDGET_ID,
      type: "button",
      label: i18next.t("splitView.toolbarButton.label", {
        defaultValue: "Split View",
      }),
      tooltiptext: i18next.t("splitView.toolbarButton.tooltip", {
        defaultValue: "Split view: show two tabs side by side",
      }),
      removable: true,
      defaultArea: CustomizableUI.AREA_NAVBAR,
      onCommand: (event: Event) => {
        const gBrowser = windowOf(event.target as Element | null)?.gBrowser;
        if (!gBrowser) return;
        try {
          toggleSplitView(gBrowser);
        } catch (error) {
          console.error("[split-view] Split view button failed", error);
        }
      },
      onCreated: (node: XULElement) => {
        syncButton(node);
      },
    });
  }

  const tabContainer = getGBrowser()?.tabContainer;
  for (const type of TAB_EVENTS) {
    tabContainer?.addEventListener(type, onTabEvent);
  }
  // An effect owned by the split-view feature: disposed with it.
  addI18nObserver(() => syncButton());
}

export function destroySplitEntryButton(): void {
  const tabContainer = getGBrowser()?.tabContainer;
  for (const type of TAB_EVENTS) {
    tabContainer?.removeEventListener(type, onTabEvent);
  }
}
