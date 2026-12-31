/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * "Chia đôi" toolbar button (Trome): splits the current tab with Firefox's
 * open-tabs picker, or separates the split view the current tab is in.
 * Customizable like any toolbar button; it only listens to tab events while
 * a window is open, and does nothing else.
 *
 * The widget is created once per session but its node exists in every
 * window, and the first window may close first. So the widget definition
 * holds no function at all (no onCommand/onCreated closure would keep the
 * first window alive or run its dead code): CustomizableUI then announces
 * clicks with the "customizedui-widget-command" notification, and each
 * window handles the clicks and state of its own node.
 * (BrowserActionUtils in utils/browser-action.tsx has the same closure
 * pattern for its buttons; left as is.)
 */

import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import { getGBrowser } from "../data/types.js";
import {
  type EntryGBrowser,
  toggleSplitView,
} from "../utils/split-entry.ts";

export const SPLIT_ENTRY_WIDGET_ID = "trome-split-view-button";
const WIDGET_COMMAND_TOPIC = "customizedui-widget-command";

const { CustomizableUI } = ChromeUtils.importESModule(
  "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
);

const TAB_EVENTS = [
  "TabSelect",
  "TabSplitViewActivate",
  "TabSplitViewDeactivate",
] as const;

function label(): string {
  return i18next.t("splitView.toolbarButton.label", {
    defaultValue: "Split View",
  });
}

function tooltip(active: boolean): string {
  return active
    ? i18next.t("splitView.toolbarButton.tooltipActive", {
      defaultValue: "Separate split view",
    })
    : i18next.t("splitView.toolbarButton.tooltip", {
      defaultValue: "Split view: show two tabs side by side",
    });
}

/** This window's button, if it is placed. */
function ownButton(): XULElement | null {
  return (document?.getElementById(SPLIT_ENTRY_WIDGET_ID) as XULElement | null) ??
    null;
}

/** Pressed while the current tab is in a split view; tooltip says what a click does. */
function syncButton(): void {
  const button = ownButton();
  if (!button) return;
  const active = !!getGBrowser()?.selectedTab?.splitview;
  button.toggleAttribute("checked", active);
  button.setAttribute("aria-pressed", String(active));
  button.setAttribute("label", label());
  button.setAttribute("tooltiptext", tooltip(active));
}

/** Clicks on any window's button arrive here; act only on this window's. */
const commandObserver = {
  observe(subject: unknown, topic: string, widgetId: string): void {
    if (topic !== WIDGET_COMMAND_TOPIC || widgetId !== SPLIT_ENTRY_WIDGET_ID) {
      return;
    }
    if ((subject as Element | null)?.ownerDocument !== document) return;
    const gBrowser = getGBrowser() as unknown as EntryGBrowser | null;
    if (!gBrowser) return;
    try {
      toggleSplitView(gBrowser);
    } catch (error) {
      console.error("[split-view] Split view button failed", error);
    }
    // Separating fires no tab event for the tab that stays selected.
    syncButton();
  },
};

/** Node (re)built or moved, customize mode ended: refresh this window's node. */
const customizeListener = {
  onWidgetAfterDOMChange(node: Element) {
    if (node?.id === SPLIT_ENTRY_WIDGET_ID && node.ownerDocument === document) {
      syncButton();
    }
  },
  onCustomizeEnd(win: Window) {
    if (win === window) syncButton();
  },
};

function onTabEvent(): void {
  syncButton();
}

export function initSplitEntryButton(): void {
  const widget = CustomizableUI.getWidget(SPLIT_ENTRY_WIDGET_ID);
  if (!widget || widget.type === "custom") {
    // Strings only: nothing in the definition refers to this window.
    CustomizableUI.createWidget({
      id: SPLIT_ENTRY_WIDGET_ID,
      type: "button",
      label: label(),
      tooltiptext: tooltip(false),
      removable: true,
      defaultArea: CustomizableUI.AREA_NAVBAR,
    });
  }

  Services.obs.addObserver(commandObserver, WIDGET_COMMAND_TOPIC);
  CustomizableUI.addListener(customizeListener);
  const tabContainer = getGBrowser()?.tabContainer;
  for (const type of TAB_EVENTS) {
    tabContainer?.addEventListener(type, onTabEvent);
  }
  // An effect owned by the split-view feature: disposed with it.
  addI18nObserver(() => syncButton());
  // The global observer and listener must not outlive this window.
  // deno-lint-ignore no-window-prefix -- tied to this chrome Window's lifetime.
  window.addEventListener("unload", destroySplitEntryButton, { once: true });
}

export function destroySplitEntryButton(): void {
  // deno-lint-ignore no-window-prefix -- tied to this chrome Window's lifetime.
  window.removeEventListener("unload", destroySplitEntryButton);
  try {
    Services.obs.removeObserver(commandObserver, WIDGET_COMMAND_TOPIC);
  } catch {
    // Already removed (unload after feature cleanup).
  }
  CustomizableUI.removeListener(customizeListener);
  const tabContainer = getGBrowser()?.tabContainer;
  for (const type of TAB_EVENTS) {
    tabContainer?.removeEventListener(type, onTabEvent);
  }
}
