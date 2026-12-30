/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * What keeps the social rail quiet in this window, read from prefs every
 * window shares: focus mode ("Tĩnh": schedule, override, apps allowed
 * through) and apps muted for a while ("Tắt tiếng Zalo 1 giờ").
 *
 * Each window recomputes on a pref change and at the one moment something
 * can change by itself: the next schedule boundary, end of an override or
 * end of a mute, whichever comes first. A single timeout, never a polling
 * loop, and none at all while nothing is pending. The rail, the Inbox, the
 * taskbar overlay and panel audio follow these signals.
 */

import { createSignal, onCleanup } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import {
  DEFAULT_FOCUS_SCHEDULE,
  FOCUS_OVERRIDE_PREF,
  FOCUS_SCHEDULE_PREF,
  nextFocusChange,
  nextScheduleBoundary,
  parseFocusOverride,
  parseFocusSchedule,
  serializeFocusSchedule,
  toggledFocusOverride,
} from "./focus-mode.ts";
import {
  FOCUS_ALLOWED_PREF,
  focusOverrideFor,
  focusStatus,
  parsePanelIdList,
} from "./focus-session.ts";
import {
  APP_MUTES_PREF,
  DEFAULT_MORNING_HOUR,
  isAppMuted,
  MUTE_MORNING_HOUR_PREF,
  muteUntil,
  nextMuteExpiry,
  parseAppMutes,
  pruneAppMutes,
  serializeAppMutes,
  withAppMute,
  withoutAppMute,
} from "./app-mute.ts";
import type {
  AppMutes,
  FocusOverride,
  FocusSchedule,
  MuteDuration,
} from "./type.ts";

/** Longest single wait; setTimeout overflows past about 24.8 days. */
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;
/** Fire just after a boundary, never just before it. */
const BOUNDARY_SLACK_MS = 500;

function readSchedule(): FocusSchedule {
  return parseFocusSchedule(
    Services.prefs.getStringPref(FOCUS_SCHEDULE_PREF, ""),
  );
}

function readOverride(): FocusOverride | null {
  return parseFocusOverride(
    Services.prefs.getStringPref(FOCUS_OVERRIDE_PREF, ""),
  );
}

function readMutes(): AppMutes {
  return parseAppMutes(Services.prefs.getStringPref(APP_MUTES_PREF, "{}"));
}

function readAllowed(): string[] {
  return parsePanelIdList(
    Services.prefs.getStringPref(FOCUS_ALLOWED_PREF, "[]"),
  );
}

function createQuietState() {
  const [focus, setFocus] = createSignal(false);
  const [focusUntil, setFocusUntil] = createSignal<number | null>(null);
  const [schedule, setSchedule] = createSignal<FocusSchedule>(readSchedule());
  const [mutes, setMutes] = createSignal<AppMutes>({}, {
    equals: (a, b) => serializeAppMutes(a) === serializeAppMutes(b),
  });
  const [allowed, setAllowed] = createSignal<readonly string[]>([], {
    equals: (a, b) => a.join("\n") === b.join("\n"),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;

  const evaluate = () => {
    const now = new Date();
    const currentSchedule = readSchedule();
    const override = readOverride();
    const status = focusStatus(currentSchedule, override, now);
    // Ended mutes are dropped here, so every reader sees live ones only.
    const liveMutes = pruneAppMutes(readMutes(), now.getTime());
    setSchedule(currentSchedule);
    setFocus(status.active);
    setFocusUntil(status.until);
    setMutes(liveMutes);
    setAllowed(readAllowed());

    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const times = [
      nextFocusChange(currentSchedule, override, now)?.getTime(),
      nextMuteExpiry(liveMutes, now.getTime()),
    ].filter((t): t is number => typeof t === "number");
    if (times.length > 0) {
      const wait = Math.min(
        Math.max(Math.min(...times) - now.getTime(), 0) + BOUNDARY_SLACK_MS,
        MAX_WAIT_MS,
      );
      timer = setTimeout(evaluate, wait);
    }
  };

  // Timers pause while the machine sleeps: look again on waking, and when
  // the window comes back to the front.
  const wakeObserver = { observe: () => evaluate() };
  const prefs = [
    FOCUS_OVERRIDE_PREF,
    FOCUS_SCHEDULE_PREF,
    APP_MUTES_PREF,
    FOCUS_ALLOWED_PREF,
  ];

  evaluate();
  for (const pref of prefs) Services.prefs.addObserver(pref, evaluate);
  Services.obs.addObserver(wakeObserver, "wake_notification");
  globalThis.addEventListener("activate", evaluate);
  onCleanup(() => {
    for (const pref of prefs) Services.prefs.removeObserver(pref, evaluate);
    Services.obs.removeObserver(wakeObserver, "wake_notification");
    globalThis.removeEventListener("activate", evaluate);
    if (timer !== undefined) clearTimeout(timer);
  });

  return { focus, focusUntil, schedule, mutes, allowed };
}

const state = createRootHMR(createQuietState, import.meta.hot);

/** True while focus mode is on in this window. */
export const isFocusMode = (): boolean => state.focus();

/** When focus mode ends by itself (epoch ms), null when it does not. */
export const focusEndsAt = (): number | null => state.focusUntil();

export const focusSchedule = (): FocusSchedule => state.schedule();

/** Apps allowed through focus mode. */
export const focusAllowedPanels = (): readonly string[] => state.allowed();

/** Apps muted right now (ended mutes already left out). */
export const appMutes = (): AppMutes => state.mutes();

/** Muted until (epoch ms, null: until unmuted); undefined: not muted. */
export function appMutedUntil(panelId: string): number | null | undefined {
  const mutes = state.mutes();
  return isAppMuted(mutes, panelId, Date.now()) ? mutes[panelId] : undefined;
}

/** Focus mode hides this app's badge and mutes it (not allowed through). */
export function isPanelHushedByFocus(panelId: string): boolean {
  return state.focus() && !state.allowed().includes(panelId);
}

/** Sound off for this app: focus mode (unless allowed) or its own mute. */
export function isPanelQuiet(panelId: string): boolean {
  return isPanelHushedByFocus(panelId) ||
    appMutedUntil(panelId) !== undefined;
}

/** Flip focus mode now; with a schedule the change lasts until its next boundary. */
export function toggleFocusMode(): void {
  const override = toggledFocusOverride(
    readSchedule(),
    readOverride(),
    new Date(),
  );
  Services.prefs.setStringPref(FOCUS_OVERRIDE_PREF, JSON.stringify(override));
}

/** Focus mode on for `minutes` (25, 45 or 90 from the quick picker). */
export function startFocusFor(minutes: number): void {
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  Services.prefs.setStringPref(
    FOCUS_OVERRIDE_PREF,
    JSON.stringify(focusOverrideFor(minutes, new Date())),
  );
}

/** Focus mode off now; a schedule takes over again at its next boundary. */
export function stopFocusMode(): void {
  const now = new Date();
  const boundary = nextScheduleBoundary(readSchedule(), now);
  const override: FocusOverride = {
    active: false,
    until: boundary ? boundary.getTime() : null,
  };
  Services.prefs.setStringPref(FOCUS_OVERRIDE_PREF, JSON.stringify(override));
}

/**
 * Turn the work-hours schedule on or off. A manual override is dropped so the
 * schedule takes effect at once.
 */
export function setFocusScheduleEnabled(enabled: boolean): void {
  const current = readSchedule();
  const base = current.days.length > 0 ? current : DEFAULT_FOCUS_SCHEDULE;
  Services.prefs.clearUserPref(FOCUS_OVERRIDE_PREF);
  Services.prefs.setStringPref(
    FOCUS_SCHEDULE_PREF,
    serializeFocusSchedule({ ...base, enabled }),
  );
}

/** Let an app through focus mode (its badge and sound stay), or not. */
export function setPanelAllowedInFocus(panelId: string, allow: boolean): void {
  const ids = readAllowed().filter((id) => id !== panelId);
  if (allow) ids.push(panelId);
  Services.prefs.setStringPref(FOCUS_ALLOWED_PREF, JSON.stringify(ids));
}

/** Mute an app for an hour, until tomorrow morning or until unmuted. */
export function muteApp(panelId: string, duration: MuteDuration): void {
  const now = new Date();
  const until = muteUntil(
    duration,
    now,
    Services.prefs.getIntPref(MUTE_MORNING_HOUR_PREF, DEFAULT_MORNING_HOUR),
  );
  const mutes = pruneAppMutes(readMutes(), now.getTime());
  Services.prefs.setStringPref(
    APP_MUTES_PREF,
    serializeAppMutes(withAppMute(mutes, panelId, until)),
  );
}

export function unmuteApp(panelId: string): void {
  const mutes = pruneAppMutes(readMutes(), Date.now());
  Services.prefs.setStringPref(
    APP_MUTES_PREF,
    serializeAppMutes(withoutAppMute(mutes, panelId)),
  );
}

/** Forget mutes and focus exceptions of an app removed from the rail. */
export function forgetQuietSettings(panelId: string): void {
  if (Object.hasOwn(readMutes(), panelId)) unmuteApp(panelId);
  if (readAllowed().includes(panelId)) setPanelAllowedInFocus(panelId, false);
}
