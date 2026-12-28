/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Focus mode mutes every loaded web panel, including ones that load while it
 * is on, and unmutes on leaving only what it muted itself: a panel the user
 * muted before stays muted, and one whose sound the user changes by hand
 * during focus mode keeps the user's choice (see FocusMuteLedger).
 */

import { createEffect, onCleanup } from "solid-js";
import { isFocusMode } from "./focus-mode-state.ts";
import { FocusMuteLedger } from "./focus-mute-ledger.ts";
import { panelLiveStates } from "./panel-live-state.ts";
import {
  getWebPanelContentBrowser,
  setWebPanelMuted,
  type WebPanelBrowserElement,
} from "./web-panel-browser.ts";

const ledger = new FocusMuteLedger<WebPanelBrowserElement>();

/** Call when the user mutes or unmutes a panel themselves. */
export function forgetFocusMute(panelId: string): void {
  ledger.forget(panelId);
}

function restore(): void {
  for (const [, browser] of ledger.takeRestorable()) {
    try {
      if (browser.isConnected && browser.audioMuted) {
        setWebPanelMuted(browser, false);
      }
    } catch (error) {
      console.warn("[PanelSidebar] Failed to unmute web panel", error);
    }
  }
}

export function watchFocusModeAudio(): void {
  createEffect(() => {
    const focus = isFocusMode();
    // Re-run when panels load or unload.
    const states = panelLiveStates();
    if (!focus) {
      restore();
      return;
    }
    for (const panelId of states.keys()) {
      const browser = getWebPanelContentBrowser(panelId);
      if (!browser) continue;
      try {
        if (ledger.observe(panelId, browser, browser.audioMuted === true)) {
          setWebPanelMuted(browser, true);
        }
      } catch (error) {
        ledger.forget(panelId);
        console.warn("[PanelSidebar] Failed to mute web panel", error);
      }
    }
  });

  onCleanup(restore);
}
