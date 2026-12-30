/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Muting one app for a while ("Tắt tiếng Zalo 1 giờ"): its sound is off, its
 * unread count leaves the Inbox total and the taskbar, and "jump to the
 * latest unread" skips it. The rail still shows its badge, greyed.
 *
 * Stored as one JSON pref, `{panelId: until}`, `until` in epoch ms or null
 * for "until I unmute". Nothing here reads the clock; callers pass `now`.
 */

import type { AppMutes, MuteDuration } from "./type.ts";

export type { AppMutes, MuteDuration } from "./type.ts";

export const APP_MUTES_PREF = "trome.panelSidebar.appMutes";
/** Hour "until tomorrow morning" ends at (0-23). */
export const MUTE_MORNING_HOUR_PREF = "trome.panelSidebar.muteMorningHour";
export const DEFAULT_MORNING_HOUR = 7;

const HOUR_MS = 60 * 60 * 1000;

/** When a mute chosen at `now` ends; null lasts until unmuted. */
export function muteUntil(
  duration: MuteDuration,
  now: Date,
  morningHour = DEFAULT_MORNING_HOUR,
): number | null {
  switch (duration) {
    case "hour":
      return now.getTime() + HOUR_MS;
    case "morning": {
      const hour = Number.isInteger(morningHour) && morningHour >= 0 &&
          morningHour <= 23
        ? morningHour
        : DEFAULT_MORNING_HOUR;
      const today = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        hour,
      );
      if (today.getTime() > now.getTime()) return today.getTime();
      return new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        hour,
      ).getTime();
    }
    case "forever":
      return null;
  }
}

/** Read the pref; anything malformed is left out. */
export function parseAppMutes(raw: string): AppMutes {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const mutes: Record<string, number | null> = {};
  for (const [id, until] of Object.entries(value)) {
    if (until === null || (typeof until === "number" && until > 0)) {
      mutes[id] = until;
    }
  }
  return mutes;
}

export function serializeAppMutes(mutes: AppMutes): string {
  return JSON.stringify(mutes);
}

export function isAppMuted(mutes: AppMutes, panelId: string, now: number) {
  if (!Object.hasOwn(mutes, panelId)) return false;
  const until = mutes[panelId];
  return until === null || now < until;
}

export function withAppMute(
  mutes: AppMutes,
  panelId: string,
  until: number | null,
): AppMutes {
  return { ...mutes, [panelId]: until };
}

export function withoutAppMute(mutes: AppMutes, panelId: string): AppMutes {
  const next = { ...mutes };
  delete next[panelId];
  return next;
}

/** The soonest end of a mute still running, for the one timer. */
export function nextMuteExpiry(mutes: AppMutes, now: number): number | null {
  let next: number | null = null;
  for (const until of Object.values(mutes)) {
    if (until !== null && until > now && (next === null || until < next)) {
      next = until;
    }
  }
  return next;
}

/** Drop ended mutes, and those of apps no longer on the rail. */
export function pruneAppMutes(
  mutes: AppMutes,
  now: number,
  panelIds?: ReadonlySet<string>,
): AppMutes {
  const next: Record<string, number | null> = {};
  for (const [id, until] of Object.entries(mutes)) {
    if (panelIds && !panelIds.has(id)) continue;
    if (until !== null && until <= now) continue;
    next[id] = until;
  }
  return next;
}

/** At `now`, "until morning" ends today ("tới 7:00 sáng nay"), not tomorrow. */
export function morningMuteIsToday(
  now: Date,
  morningHour = DEFAULT_MORNING_HOUR,
): boolean {
  return now.getHours() < morningHour;
}
