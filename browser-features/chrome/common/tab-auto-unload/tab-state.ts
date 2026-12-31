/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Reads one tab's sleep-relevant state off Gecko objects. No Gecko globals
 * are touched here: the tab and helpers are passed in, so tests can use
 * plain objects.
 */

import type {
  FormDataRecord,
  GeckoHelpers,
  SleepableTab,
  TabSleepState,
} from "./types.ts";

export type { GeckoHelpers, SleepableTab };

/** Attribute marking tabs this feature made undiscardable. */
export const EXCLUDED_ATTRIBUTE = "floorp-auto-unload-excluded";

/** Current URL of a tab, or "" while it has no usable URI. */
export function tabUrl(tab: SleepableTab): string {
  try {
    return tab.linkedBrowser?.currentURI?.spec ?? "";
  } catch {
    return "";
  }
}

/**
 * Whether session restore recorded typed input for this page or one of its
 * frames: fields by id or XPath, or a whole `designMode` document
 * (`innerHTML`, as in iframe-based mail editors).
 *
 * Limit: session restore does not record `contenteditable` elements in a
 * normal page, so a draft typed into one (many chat composers) is not seen.
 */
export function hasTypedFormData(
  formdata: FormDataRecord | null | undefined,
): boolean {
  if (!formdata) {
    return false;
  }
  if (
    Object.keys(formdata.id ?? {}).length > 0 ||
    Object.keys(formdata.xpath ?? {}).length > 0 ||
    Boolean(formdata.innerHTML)
  ) {
    return true;
  }
  return (formdata.children ?? []).some((child) => hasTypedFormData(child));
}

/**
 * Whether the page holds typed input, from session restore's tab state.
 * Reading it serializes the tab's state, so it is only done for a tab about
 * to sleep. Unreadable state counts as typed: a lost draft is worse than a
 * missed sleep.
 */
function hasTypedInput(tab: SleepableTab, helpers: GeckoHelpers): boolean {
  try {
    const raw = helpers.sessionStore?.getTabState(tab);
    if (!raw) {
      return false;
    }
    const state = JSON.parse(raw) as { formdata?: FormDataRecord | null };
    return hasTypedFormData(state.formdata);
  } catch {
    return true;
  }
}

/**
 * Whether the tab has camera, microphone, screen or peer connections, read
 * the way TabUnloader does. Any error counts as a call: a call must never be
 * cut off.
 */
function usesWebRTC(tab: SleepableTab, helpers: GeckoHelpers): boolean {
  const browser = tab.linkedBrowser;
  if (!browser) {
    return false;
  }
  try {
    return Boolean(
      helpers.webrtcUI?.browserHasStreams(browser) ||
        browser.browsingContext?.currentWindowGlobal
          ?.hasActivePeerConnections?.(),
    );
  } catch {
    return true;
  }
}

/** Exact match, as the site panel shows it: a grant is per origin. */
const NOTIFICATION_HELPER: NonNullable<GeckoHelpers["notifications"]> = {
  allowed: (principal) =>
    Services.perms.testExactPermissionFromPrincipal(
      principal as nsIPrincipal,
      "desktop-notification",
    ) === Services.perms.ALLOW_ACTION,
};

/**
 * Helpers for deciding whether to keep the check timer: only the cheap
 * permission lookup, so a window whose background tabs may all notify (a
 * lasting reason) lets the timer stop instead of waking every minute.
 */
export const ARMING_HELPERS: GeckoHelpers = Object.freeze({
  notifications: NOTIFICATION_HELPER,
});

/**
 * Whether the page's site may show desktop notifications. An error counts as
 * no permission: one broken lookup must not keep every tab awake for good.
 */
function allowsNotifications(
  tab: SleepableTab,
  helpers: GeckoHelpers,
): boolean {
  if (!helpers.notifications) {
    return false;
  }
  try {
    // The getter throws for a pending parent-process tab (about:preferences
    // restored by session restore): it has no remote browser and no document.
    const principal = tab.linkedBrowser?.contentPrincipal;
    return !!principal && helpers.notifications.allowed(principal);
  } catch {
    return false;
  }
}

/**
 * What the decision needs to know about one tab. `withTypedInput` also reads
 * session restore's form data, which is costly, so only for a tab about to
 * sleep.
 */
export function readTabState(
  key: string,
  tab: SleepableTab,
  helpers: GeckoHelpers,
  now: number,
  withTypedInput: boolean,
): TabSleepState {
  const browser = tab.linkedBrowser;
  let visible = false;
  let privateBrowsing = false;
  try {
    visible = Boolean(browser?.docShellIsActive);
    privateBrowsing = Boolean(
      browser && helpers.privateBrowsing?.isBrowserPrivate(browser),
    );
  } catch {
    privateBrowsing = true;
  }
  // The selected tab reports Infinity.
  const lastAccessed = typeof tab.lastAccessed === "number" &&
      Number.isFinite(tab.lastAccessed)
    ? tab.lastAccessed
    : now;
  return {
    key,
    url: tabUrl(tab),
    lastAccessed,
    selected: Boolean(tab.selected),
    visible,
    inSplitView: Boolean(tab.splitview),
    pinned: Boolean(tab.pinned),
    soundPlaying: Boolean(tab.soundPlaying),
    pictureInPicture: Boolean(tab.pictureinpicture),
    usingWebRTC: usesWebRTC(tab, helpers),
    hasUnsavedInput: withTypedInput && hasTypedInput(tab, helpers),
    loading: tab.hasAttribute("busy"),
    privateBrowsing,
    discarded: !tab.linkedPanel || tab.hasAttribute("pending") ||
      !browser?.isConnected,
    undiscardable: Boolean(tab.undiscardable) &&
      tab.getAttribute(EXCLUDED_ATTRIBUTE) !== "true",
    notificationsAllowed: allowsNotifications(tab, helpers),
  };
}
