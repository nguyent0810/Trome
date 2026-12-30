/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * A quiet app is muted: in focus mode every loaded web panel not allowed
 * through, including ones that load while it is on, and any app muted for a
 * while. When an app stops being quiet it is unmuted only if this muted it
 * itself: a panel the user muted before stays muted, and one whose sound the
 * user changes by hand meanwhile keeps the user's choice (see
 * FocusMuteLedger).
 */

import { createEffect, onCleanup } from "solid-js";
import { isPanelQuiet } from "./focus-mode-state.ts";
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

function unmute(browser: WebPanelBrowserElement | null): void {
  try {
    if (browser?.isConnected && browser.audioMuted) {
      setWebPanelMuted(browser, false);
    }
  } catch (error) {
    console.warn("[PanelSidebar] Failed to unmute web panel", error);
  }
}

function restoreAll(): void {
  for (const [, browser] of ledger.takeRestorable()) unmute(browser);
}

export function watchFocusModeAudio(): void {
  createEffect(() => {
    // Re-run when panels load or unload, and when quiet settings change.
    const states = panelLiveStates();
    for (const panelId of states.keys()) {
      const browser = getWebPanelContentBrowser(panelId);
      if (!isPanelQuiet(panelId)) {
        unmute(ledger.release(panelId, browser ?? undefined));
        continue;
      }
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
    // Unloaded panels: nothing to unmute, just let go.
    for (const panelId of ledger.heldPanelIds()) {
      if (!states.has(panelId)) ledger.release(panelId);
    }
  });

  onCleanup(restoreAll);
}
