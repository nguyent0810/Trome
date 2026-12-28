/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Focus mode mutes every loaded web panel, including ones that load while it
 * is on, and unmutes on leaving only what it muted itself: a panel the user
 * muted before stays muted, and one the user unmuted during focus mode is
 * not muted again.
 */

import { createEffect, onCleanup } from "solid-js";
import { isFocusMode } from "./focus-mode-state.ts";
import { panelLiveStates } from "./panel-live-state.ts";
import {
  getWebPanelContentBrowser,
  setWebPanelMuted,
  type WebPanelBrowserElement,
} from "./web-panel-browser.ts";

export function watchFocusModeAudio(): void {
  /** Browsers seen during this focus session, muted by us or not. */
  let seen = new WeakSet<WebPanelBrowserElement>();
  /** What focus mode muted, to restore on leaving it. */
  const mutedByFocus = new Map<string, WebPanelBrowserElement>();

  const restore = () => {
    for (const browser of mutedByFocus.values()) {
      try {
        if (browser.isConnected && browser.audioMuted) {
          setWebPanelMuted(browser, false);
        }
      } catch (error) {
        console.warn("[PanelSidebar] Failed to unmute web panel", error);
      }
    }
    mutedByFocus.clear();
    seen = new WeakSet();
  };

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
      if (!browser || seen.has(browser)) continue;
      seen.add(browser);
      try {
        if (!browser.audioMuted) {
          setWebPanelMuted(browser, true);
          mutedByFocus.set(panelId, browser);
        }
      } catch (error) {
        console.warn("[PanelSidebar] Failed to mute web panel", error);
      }
    }
  });

  onCleanup(restore);
}
