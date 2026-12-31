/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * What a screen reader announces for an app button on the rail. The badge,
 * the dimmed "asleep" look and the muted look are visual only, so the label
 * says them: "Messenger · Facebook, 3 unread, asleep, muted until 17:30".
 */

import type { AppButtonLabelState } from "./type.ts";

export const APP_BUTTON_KEYS = {
  unread: "panelSidebar.appButton.unread",
  activity: "panelSidebar.appButton.activity",
  sleeping: "panelSidebar.appButton.sleeping",
  muted: "panelSidebar.appButton.muted",
  mutedUntil: "panelSidebar.appButton.mutedUntil",
} as const;

export type Translate = (
  key: string,
  options?: Record<string, string | number>,
) => string;

/**
 * The accessible name of an app button.
 * `unread` is what the badge shows: null when Focus hides it.
 * `mutedUntil` is undefined when not muted, null when muted until unmuted.
 */
export function appButtonLabel(
  state: AppButtonLabelState,
  t: Translate,
  formatTime: (epochMs: number) => string,
): string {
  const parts = [state.name];
  const unread = state.unread;
  if (unread && unread.count > 0) {
    parts.push(t(APP_BUTTON_KEYS.unread, { count: unread.count }));
  } else if (unread?.dot) {
    parts.push(t(APP_BUTTON_KEYS.activity));
  }
  if (state.sleeping) {
    parts.push(t(APP_BUTTON_KEYS.sleeping));
  }
  if (state.mutedUntil === null) {
    parts.push(t(APP_BUTTON_KEYS.muted));
  } else if (state.mutedUntil !== undefined) {
    parts.push(
      t(APP_BUTTON_KEYS.mutedUntil, { time: formatTime(state.mutedUntil) }),
    );
  }
  return parts.filter((part) => part !== "").join(", ");
}
