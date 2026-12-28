/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Focus mode decides, for a moment in time, whether the social rail stays
 * quiet: no unread badges, no taskbar count, web panels muted.
 *
 * Two inputs decide it. An optional weekly schedule ("weekdays 09:00-17:00")
 * and an override the user sets with the toggle. The override wins until it
 * expires: with a schedule it lasts until the schedule's next boundary, so
 * pausing during work hours ends at 17:00 and turning it on on a Saturday
 * ends when Monday's hours begin. Without a schedule it lasts until toggled.
 *
 * Nothing here reads the clock; callers pass `now`, and `nextFocusChange`
 * tells them when to look again, so one timeout is enough.
 */

import type { FocusOverride, FocusSchedule } from "./type.ts";

export type { FocusOverride, FocusSchedule } from "./type.ts";

/** Manual override, JSON `{active, until}`; `until` is epoch ms or null. */
export const FOCUS_OVERRIDE_PREF = "floorp.panelSidebar.focusMode.override";
/** Schedule, JSON `{enabled, days, start: "HH:MM", end: "HH:MM"}`. */
export const FOCUS_SCHEDULE_PREF = "floorp.panelSidebar.focusMode.schedule";

/** Weekdays 09:00-17:00, off until the user turns it on. */
export const DEFAULT_FOCUS_SCHEDULE: FocusSchedule = Object.freeze({
  enabled: false,
  days: Object.freeze([1, 2, 3, 4, 5]) as number[],
  start: 9 * 60,
  end: 17 * 60,
});

const OFF: FocusSchedule = { ...DEFAULT_FOCUS_SCHEDULE, enabled: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTime(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Words for `describeScheduleDays`; `names` start at Sunday. */
export type ScheduleDayLabels = {
  everyDay: string;
  weekdays: string;
  weekend: string;
  names: readonly string[];
};

/** "weekdays", "every day", "weekends", or the days listed Monday first. */
export function describeScheduleDays(
  days: readonly number[],
  labels: ScheduleDayLabels,
): string {
  const key = [...new Set(days)].sort((a, b) => a - b).join(",");
  if (key === "0,1,2,3,4,5,6") return labels.everyDay;
  if (key === "1,2,3,4,5") return labels.weekdays;
  if (key === "0,6") return labels.weekend;
  if (key === "") return "";
  return key.split(",").map(Number)
    .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
    .map((day) => labels.names[day] ?? String(day))
    .join(", ");
}

/** 540 -> "09:00". */
export function formatTime(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Read the schedule pref; anything malformed reads as "no schedule". */
export function parseFocusSchedule(raw: string): FocusSchedule {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return OFF;
  }
  if (!isRecord(value)) return OFF;
  const start = parseTime(value.start);
  const end = parseTime(value.end);
  if (start === null || end === null || start === end) return OFF;
  const days = Array.isArray(value.days)
    ? [
      ...new Set(
        value.days.filter((d): d is number =>
          Number.isInteger(d) && d >= 0 && d <= 6
        ),
      ),
    ].sort((a, b) => a - b)
    : [];
  return { enabled: value.enabled === true, days, start, end };
}

export function serializeFocusSchedule(schedule: FocusSchedule): string {
  return JSON.stringify({
    enabled: schedule.enabled,
    days: schedule.days,
    start: formatTime(schedule.start),
    end: formatTime(schedule.end),
  });
}

export function parseFocusOverride(raw: string): FocusOverride | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.active !== "boolean") return null;
  const until = value.until;
  if (
    until !== null && !(typeof until === "number" && Number.isFinite(until))
  ) {
    return null;
  }
  return { active: value.active, until };
}

function minuteOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

function isActiveSchedule(schedule: FocusSchedule): boolean {
  return schedule.enabled && schedule.days.length > 0 &&
    schedule.start !== schedule.end;
}

/**
 * Inside the schedule's hours. A range ending before it starts runs
 * overnight and belongs to the day it starts on.
 */
export function isWithinSchedule(schedule: FocusSchedule, now: Date): boolean {
  if (!isActiveSchedule(schedule)) return false;
  const day = now.getDay();
  const minute = minuteOfDay(now);
  const { days, start, end } = schedule;
  if (start < end) {
    return days.includes(day) && minute >= start && minute < end;
  }
  return (days.includes(day) && minute >= start) ||
    (days.includes((day + 6) % 7) && minute < end);
}

function atMinute(base: Date, dayOffset: number, minute: number): Date {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + dayOffset,
    Math.floor(minute / 60),
    minute % 60,
  );
}

/** The next moment after `now` at which the schedule switches on or off. */
export function nextScheduleBoundary(
  schedule: FocusSchedule,
  now: Date,
): Date | null {
  if (!isActiveSchedule(schedule)) return null;
  const candidates: Date[] = [];
  for (let offset = 0; offset <= 8; offset++) {
    candidates.push(atMinute(now, offset, schedule.start));
    candidates.push(atMinute(now, offset, schedule.end));
  }
  candidates.sort((a, b) => a.getTime() - b.getTime());
  for (const candidate of candidates) {
    if (candidate.getTime() <= now.getTime()) continue;
    const before = new Date(candidate.getTime() - 60_000);
    if (
      isWithinSchedule(schedule, candidate) !==
        isWithinSchedule(schedule, before)
    ) {
      return candidate;
    }
  }
  return null;
}

function liveOverride(
  override: FocusOverride | null,
  now: Date,
): FocusOverride | null {
  if (!override) return null;
  return override.until === null || now.getTime() < override.until
    ? override
    : null;
}

export function resolveFocusMode(
  schedule: FocusSchedule,
  override: FocusOverride | null,
  now: Date,
): boolean {
  return liveOverride(override, now)?.active ??
    isWithinSchedule(schedule, now);
}

/** The override the toggle stores: the opposite of now, until the next boundary. */
export function toggledFocusOverride(
  schedule: FocusSchedule,
  override: FocusOverride | null,
  now: Date,
): FocusOverride {
  const boundary = nextScheduleBoundary(schedule, now);
  return {
    active: !resolveFocusMode(schedule, override, now),
    until: boundary ? boundary.getTime() : null,
  };
}

/** When focus mode may change on its own next, or null when it cannot. */
export function nextFocusChange(
  schedule: FocusSchedule,
  override: FocusOverride | null,
  now: Date,
): Date | null {
  const times: number[] = [];
  const live = liveOverride(override, now);
  if (live?.until != null) times.push(live.until);
  const boundary = nextScheduleBoundary(schedule, now);
  if (boundary) times.push(boundary.getTime());
  return times.length > 0 ? new Date(Math.min(...times)) : null;
}
