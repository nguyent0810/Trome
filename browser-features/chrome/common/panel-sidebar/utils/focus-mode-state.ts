/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Focus mode for this window, read from the two prefs every window shares.
 * Each window recomputes on a pref change and at the one moment the mode can
 * change by itself (a schedule boundary or the end of an override): a single
 * timeout, never a polling loop. The rail, the taskbar overlay and panel
 * audio follow `isFocusMode()`.
 */

import { createSignal, onCleanup } from "solid-js";
import { createRootHMR } from "@nora/solid-xul";
import {
  DEFAULT_FOCUS_SCHEDULE,
  FOCUS_OVERRIDE_PREF,
  FOCUS_SCHEDULE_PREF,
  nextFocusChange,
  parseFocusOverride,
  parseFocusSchedule,
  resolveFocusMode,
  serializeFocusSchedule,
  toggledFocusOverride,
} from "./focus-mode.ts";
import type { FocusOverride, FocusSchedule } from "./type.ts";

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

function createFocusMode() {
  const [focus, setFocus] = createSignal(false);
  const [schedule, setSchedule] = createSignal<FocusSchedule>(readSchedule());
  let timer: ReturnType<typeof setTimeout> | undefined;

  const evaluate = () => {
    const now = new Date();
    const currentSchedule = readSchedule();
    const override = readOverride();
    setSchedule(currentSchedule);
    setFocus(resolveFocusMode(currentSchedule, override, now));

    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const next = nextFocusChange(currentSchedule, override, now);
    if (next) {
      const wait = Math.min(
        Math.max(next.getTime() - now.getTime(), 0) + BOUNDARY_SLACK_MS,
        MAX_WAIT_MS,
      );
      timer = setTimeout(evaluate, wait);
    }
  };

  // Timers pause while the machine sleeps: look again on waking, and when
  // the window comes back to the front.
  const wakeObserver = { observe: () => evaluate() };

  evaluate();
  Services.prefs.addObserver(FOCUS_OVERRIDE_PREF, evaluate);
  Services.prefs.addObserver(FOCUS_SCHEDULE_PREF, evaluate);
  Services.obs.addObserver(wakeObserver, "wake_notification");
  globalThis.addEventListener("activate", evaluate);
  onCleanup(() => {
    Services.prefs.removeObserver(FOCUS_OVERRIDE_PREF, evaluate);
    Services.prefs.removeObserver(FOCUS_SCHEDULE_PREF, evaluate);
    Services.obs.removeObserver(wakeObserver, "wake_notification");
    globalThis.removeEventListener("activate", evaluate);
    if (timer !== undefined) clearTimeout(timer);
  });

  return { focus, schedule };
}

const state = createRootHMR(createFocusMode, import.meta.hot);

/** True while the social rail should stay quiet in this window. */
export const isFocusMode = (): boolean => state.focus();

export const focusSchedule = (): FocusSchedule => state.schedule();

/** Flip focus mode now; with a schedule the change lasts until its next boundary. */
export function toggleFocusMode(): void {
  const override = toggledFocusOverride(
    readSchedule(),
    readOverride(),
    new Date(),
  );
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
