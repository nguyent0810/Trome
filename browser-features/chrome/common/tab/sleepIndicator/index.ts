/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Makes sleeping (unloaded) tabs visible: a faded look with a small moon
 * (style.css), and "Đang ngủ, bấm để đánh thức" at the end of the tab
 * tooltip. Firefox builds the tab's accessible description from the same
 * tooltip text, so screen readers hear it too.
 *
 * Cost: one stylesheet and a wrapper around `gBrowser.getTabTooltip`, which
 * only runs when a tooltip or a focused tab asks for it. No timers, no
 * listeners.
 */

import i18next from "i18next";
import style from "./style.css?inline";
import { isTabAsleep, type SleepTabLike, withSleepHint } from "./state.ts";

const HINT_KEY = "tab-sleep.hint";
const FALLBACK_HINT = "Asleep, click to wake";
const STYLE_ID = "trome-tab-sleep-indicator";

type TooltipFn = (tab: SleepTabLike, includeLabel?: boolean) => string;
type TooltipBrowser = { getTabTooltip?: TooltipFn };

function hint(): string {
  const text = i18next.t(HINT_KEY);
  return text && text !== HINT_KEY ? text : FALLBACK_HINT;
}

export class TabSleepIndicator {
  private restoreTooltip: (() => void) | null = null;

  constructor() {
    this.injectStyle();
    this.wrapTooltip();
  }

  private injectStyle(): void {
    const head = document?.head;
    if (!head || document.getElementById(STYLE_ID)) {
      return;
    }
    const element = document.createElement("style");
    element.id = STYLE_ID;
    element.textContent = style;
    head.appendChild(element);
  }

  private wrapTooltip(): void {
    const browser = globalThis.gBrowser as unknown as TooltipBrowser;
    const original = browser?.getTabTooltip;
    if (typeof original !== "function") {
      console.warn("[TabSleepIndicator] gBrowser.getTabTooltip is missing.");
      return;
    }
    const wrapped: TooltipFn = function (
      this: unknown,
      tab: SleepTabLike,
      includeLabel?: boolean,
    ) {
      const text = original.call(this, tab, includeLabel);
      try {
        return withSleepHint(text, isTabAsleep(tab), hint());
      } catch {
        return text;
      }
    };
    const hadOwn = Object.hasOwn(browser, "getTabTooltip");
    browser.getTabTooltip = wrapped;
    this.restoreTooltip = () => {
      if (browser.getTabTooltip !== wrapped) return;
      if (hadOwn) {
        browser.getTabTooltip = original;
      } else {
        delete browser.getTabTooltip;
      }
    };
  }

  /** Undoes the tooltip wrapper and removes the stylesheet. */
  dispose(): void {
    this.restoreTooltip?.();
    this.restoreTooltip = null;
    document.getElementById(STYLE_ID)?.remove();
  }
}
