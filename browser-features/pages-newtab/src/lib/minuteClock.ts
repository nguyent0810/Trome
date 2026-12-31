// SPDX-License-Identifier: MPL-2.0

import { msUntilNextMinute } from "../components/TromeHome/greeting.ts";

/** The part of `document` the clock needs; tests pass a fake. */
export interface ClockDocument {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/** Time source and timers; tests pass fakes. */
export interface ClockTimers {
  now(): Date;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number | undefined): void;
}

const browserTimers: ClockTimers = {
  now: () => new Date(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
};

/**
 * Calls `onTick` with the current time at every minute boundary while the
 * page is visible, and once right away whenever it becomes visible again.
 *
 * A hidden page holds no timer at all: each window keeps a preloaded New Tab
 * that stays hidden until Ctrl+T, so a clock that kept ticking there would
 * wake the parent process for nothing. Returns a function that stops it.
 */
export function startMinuteClock(
  onTick: (now: Date) => void,
  doc: ClockDocument = document,
  timers: ClockTimers = browserTimers,
): () => void {
  let timer: number | undefined;

  const schedule = (from: Date) => {
    timers.clearTimeout(timer);
    timer = timers.setTimeout(() => {
      timer = undefined;
      if (doc.visibilityState !== "visible") return;
      const now = timers.now();
      onTick(now);
      schedule(now);
    }, msUntilNextMinute(from));
  };

  const onVisibility = () => {
    if (doc.visibilityState === "visible") {
      const now = timers.now();
      onTick(now);
      schedule(now);
    } else {
      timers.clearTimeout(timer);
      timer = undefined;
    }
  };

  doc.addEventListener("visibilitychange", onVisibility);
  if (doc.visibilityState === "visible") schedule(timers.now());

  return () => {
    timers.clearTimeout(timer);
    timer = undefined;
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}
