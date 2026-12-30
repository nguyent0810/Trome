/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * One focus session ("Tĩnh") as the user sees it: started for 25/45/90
 * minutes or by the weekly schedule, until when it lasts, and how many
 * messages arrived meanwhile. "Waiting" messages are the rise of each app's
 * unread count since the session began: counts are compared, nothing is
 * scanned. Pure; callers pass `now`.
 */

import {
  nextFocusChange,
  nextScheduleBoundary,
  resolveFocusMode,
} from "./focus-mode.ts";
import { nextMuteExpiry } from "./app-mute.ts";
import type {
  AppMutes,
  FocusOverride,
  FocusPendingApp,
  FocusSchedule,
  UnreadState,
} from "./type.ts";

/** Quick durations offered by the leaf button, the palette and Alt+M. */
export const FOCUS_QUICK_MINUTES = [25, 45, 90] as const;

/** Apps allowed through focus mode: JSON array of panel ids. */
export const FOCUS_ALLOWED_PREF = "trome.panelSidebar.focusAllowed";

export function focusOverrideFor(minutes: number, now: Date): FocusOverride {
  return { active: true, until: now.getTime() + minutes * 60_000 };
}

/** Whether focus is on, and until when (null: no end in sight). */
export function focusStatus(
  schedule: FocusSchedule,
  override: FocusOverride | null,
  now: Date,
): { active: boolean; until: number | null } {
  const active = resolveFocusMode(schedule, override, now);
  if (!active) return { active, until: null };
  const live = override &&
      (override.until === null || now.getTime() < override.until)
    ? override
    : null;
  if (live) return { active, until: live.until };
  return {
    active,
    until: nextScheduleBoundary(schedule, now)?.getTime() ?? null,
  };
}

type UnreadEntry = { id: string; unreadCount: number; unreadDot: boolean };

/**
 * What arrived since `baseline` (each app's unread at the session start):
 * the total of new counts, and the apps with anything new, most first.
 */
export function focusPending(
  baseline: Readonly<Record<string, UnreadState>>,
  entries: readonly UnreadEntry[],
): { total: number; apps: FocusPendingApp[] } {
  const apps: FocusPendingApp[] = [];
  let total = 0;
  for (const entry of entries) {
    const before = baseline[entry.id] ?? { count: 0, dot: false };
    const added = Math.max(0, entry.unreadCount - before.count);
    const dot = added === 0 && entry.unreadCount === 0 && entry.unreadDot &&
      !before.dot;
    if (added > 0 || dot) {
      apps.push({ id: entry.id, added, dot });
      total += added;
    }
  }
  apps.sort((a, b) => b.added - a.added);
  return { total, apps };
}

export function parsePanelIdList(raw: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.filter((id): id is string => typeof id === "string")),
  ];
}

/**
 * The one moment anything quiet may change by itself: focus mode switching
 * (override end or schedule boundary) or a mute ending. Null: no timer.
 */
export function nextQuietChange(
  schedule: FocusSchedule,
  override: FocusOverride | null,
  mutes: AppMutes,
  now: Date,
): number | null {
  const times = [
    nextFocusChange(schedule, override, now)?.getTime(),
    nextMuteExpiry(mutes, now.getTime()),
  ].filter((t): t is number => typeof t === "number");
  return times.length > 0 ? Math.min(...times) : null;
}
