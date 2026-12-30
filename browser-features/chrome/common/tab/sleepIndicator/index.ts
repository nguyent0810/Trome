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
 * Firefox's tab hover preview (on by default) replaces the tooltip on hover,
 * so the same hint is also written into the preview panel while it shows.
 *
 * Cost: one stylesheet, a wrapper around `gBrowser.getTabTooltip` that only
 * runs when a tooltip or a focused tab asks for it, and listeners on the
 * preview panel's own popup events. No timers.
 */

import i18next from "i18next";
import style from "./style.css?inline";
import {
  isTabAsleep,
  previewHint,
  type SleepTabLike,
  withSleepHint,
} from "./state.ts";

const HINT_KEY = "tab-sleep.hint";
const FALLBACK_HINT = "Asleep, click to wake";
const STYLE_ID = "trome-tab-sleep-indicator";
const PREVIEW_HINT_CLASS = "trome-tab-preview-sleep";

type TooltipFn = (tab: SleepTabLike, includeLabel?: boolean) => string;
type TooltipBrowser = { getTabTooltip?: TooltipFn };

function hint(): string {
  const text = i18next.t(HINT_KEY);
  return text && text !== HINT_KEY ? text : FALLBACK_HINT;
}

export class TabSleepIndicator {
  private restoreTooltip: (() => void) | null = null;
  private previewPanel: XULPopupElement | null = null;
  private previewObserver: MutationObserver | null = null;
  private readonly onPreviewShowing = () => this.watchPreview();
  private readonly onPreviewHidden = () => this.unwatchPreview();

  constructor() {
    this.injectStyle();
    this.wrapTooltip();
    this.hookPreview();
  }

  /** Follows Firefox's tab hover preview panel while it is open. */
  private hookPreview(): void {
    const panel = document.getElementById(
      "tab-preview-panel",
    ) as XULPopupElement | null;
    if (!panel) return;
    this.previewPanel = panel;
    panel.addEventListener("popupshowing", this.onPreviewShowing);
    panel.addEventListener("popuphidden", this.onPreviewHidden);
  }

  private watchPreview(): void {
    const panel = this.previewPanel;
    const title = panel?.querySelector(".tab-preview-title");
    if (!panel || !title) return;
    // The panel stays open when the pointer moves to the next tab; Firefox
    // then rewrites the title, so the hint follows the title.
    this.previewObserver?.disconnect();
    this.previewObserver = new MutationObserver(() => this.updatePreview());
    this.previewObserver.observe(title, { childList: true });
    this.updatePreview();
  }

  private unwatchPreview(): void {
    this.previewObserver?.disconnect();
    this.previewObserver = null;
  }

  private updatePreview(): void {
    const panel = this.previewPanel;
    const uri = panel?.querySelector(".tab-preview-uri");
    if (!panel || !uri) return;
    const anchor = (panel as unknown as { anchorNode?: SleepTabLike | null })
      .anchorNode;
    const text = previewHint(anchor, hint());
    let line = panel.querySelector(`.${PREVIEW_HINT_CLASS}`);
    if (!text) {
      line?.remove();
      return;
    }
    if (!line) {
      line = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
      line.className = PREVIEW_HINT_CLASS;
      uri.after(line);
    }
    line.textContent = text;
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
    this.unwatchPreview();
    this.previewPanel?.removeEventListener(
      "popupshowing",
      this.onPreviewShowing,
    );
    this.previewPanel?.removeEventListener("popuphidden", this.onPreviewHidden);
    this.previewPanel?.querySelector(`.${PREVIEW_HINT_CLASS}`)?.remove();
    this.previewPanel = null;
    document.getElementById(STYLE_ID)?.remove();
  }
}
