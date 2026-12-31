/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Whether audio or a call is live anywhere in the browser.
 *
 * A reclaim runs GC/CC several times and purges every process: a second or
 * more of main-thread work that makes music stutter and calls drop frames.
 * Input inactivity says nothing about either (watching a film, listening on
 * a call), so automatic reclaims wait until both have stopped.
 *
 * Tabs and web panels are covered alike: each web panel is a browser window
 * embedded in the sidebar, with its own tabbrowser, so its tab carries the
 * same "soundplaying" attribute. Mini windows and pop-out chats are ordinary
 * browser windows. WebRTC streams are tracked browser-wide by webrtcUI.
 */

import type { MediaActivityWindow } from "./types.ts";

/** Embedded web panel hosts in a browser window (see panel-sidebar). */
const PANEL_HOST_SELECTOR = ".sidebar-panel-browser";

function tabsPlayAudio(win: MediaActivityWindow | null | undefined): boolean {
  for (const tab of win?.gBrowser?.tabs ?? []) {
    if (tab.hasAttribute("soundplaying")) return true;
  }
  return false;
}

/**
 * Whether any tab, or any web panel, of these browser windows plays sound.
 * Muted media counts as well: video still stutters during a reclaim.
 */
export function anyAudioPlaying(
  windows: Iterable<MediaActivityWindow>,
): boolean {
  for (const win of windows) {
    if (tabsPlayAudio(win)) return true;
    const hosts = win.document?.querySelectorAll(PANEL_HOST_SELECTOR) ?? [];
    for (const host of hosts) {
      const panelWindow = (host as Element & {
        contentWindow?: MediaActivityWindow | null;
      }).contentWindow;
      if (tabsPlayAudio(panelWindow)) return true;
    }
  }
  return false;
}

type WebRtcUiLike = {
  getActiveStreams(
    camera: boolean,
    microphone: boolean,
    screen: boolean,
    tab: boolean,
    window?: boolean,
  ): unknown[];
};

/** Camera, microphone or screen sharing in use by any page. */
export function anyWebRtcActive(webrtcUI: WebRtcUiLike | null): boolean {
  try {
    return (webrtcUI?.getActiveStreams(true, true, true, true, true).length ??
      0) > 0;
  } catch {
    // An unreadable state must not let a reclaim interrupt a call.
    return true;
  }
}

function loadedWebRtcUi(): WebRtcUiLike | null {
  try {
    return (ChromeUtils.importESModule(
      "resource:///modules/webrtcUI.sys.mjs",
    ) as { webrtcUI: WebRtcUiLike }).webrtcUI;
  } catch {
    return null;
  }
}

/** Audio or a call anywhere: automatic reclaims wait. */
export function isMediaActive(
  windows: Iterable<MediaActivityWindow> = Services.wm.getEnumerator(
    "navigator:browser",
  ) as unknown as Iterable<MediaActivityWindow>,
  webrtcUI: () => WebRtcUiLike | null = loadedWebRtcUi,
): boolean {
  return anyAudioPlaying(windows) || anyWebRtcActive(webrtcUI());
}
