// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  type ClockDocument,
  type ClockTimers,
  startMinuteClock,
} from "../../src/lib/minuteClock.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

/** A page whose visibility and clock the test drives by hand. */
function fakePage(visible: boolean, start: Date) {
  let state: DocumentVisibilityState = visible ? "visible" : "hidden";
  let listener: (() => void) | null = null;
  let now = start.getTime();
  const pending = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  let scheduled = 0;

  const doc: ClockDocument = {
    get visibilityState() {
      return state;
    },
    addEventListener: (_type, fn) => {
      listener = fn;
    },
    removeEventListener: (_type, fn) => {
      if (listener === fn) listener = null;
    },
  };
  const timers: ClockTimers = {
    now: () => new Date(now),
    setTimeout: (fn, ms) => {
      scheduled++;
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id) => {
      if (id !== undefined) pending.delete(id);
    },
  };

  return {
    doc,
    timers,
    get pendingTimers() {
      return pending.size;
    },
    get scheduledTimers() {
      return scheduled;
    },
    get hasListener() {
      return listener !== null;
    },
    setVisible(value: boolean) {
      state = value ? "visible" : "hidden";
      listener?.();
    },
    /** Moves the clock forward, firing due timers in order. */
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        let due: [number, { at: number; fn: () => void }] | null = null;
        for (const entry of pending) {
          if (entry[1].at <= end && (!due || entry[1].at < due[1].at)) {
            due = entry;
          }
        }
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
  };
}

const tests: TestCase[] = [
  {
    name: "a hidden page (preloaded New Tab) schedules no timer at all",
    fn: () => {
      const page = fakePage(false, new Date(2026, 11, 30, 9, 15, 20));
      const ticks: Date[] = [];
      startMinuteClock((d) => ticks.push(d), page.doc, page.timers);
      page.advance(60 * 60_000);
      assertEquals(page.scheduledTimers, 0, "timers while hidden");
      assertEquals(ticks.length, 0, "ticks while hidden");
    },
  },
  {
    name: "a visible page ticks once at each minute boundary",
    fn: () => {
      const page = fakePage(true, new Date(2026, 11, 30, 9, 15, 20, 500));
      const ticks: Date[] = [];
      startMinuteClock((d) => ticks.push(d), page.doc, page.timers);
      assertEquals(ticks.length, 0, "no extra tick on start");
      page.advance(39_499);
      assertEquals(ticks.length, 0, "not before 9:16");
      page.advance(1);
      assertEquals(ticks.length, 1, "at 9:16:00");
      assertEquals(ticks[0].getSeconds(), 0, "aligned to the minute");
      page.advance(3 * 60_000);
      assertEquals(ticks.length, 4, "one per minute");
      assertEquals(page.pendingTimers, 1, "a single pending timer");
    },
  },
  {
    name: "hiding stops the clock; showing ticks now and realigns",
    fn: () => {
      const page = fakePage(true, new Date(2026, 11, 30, 9, 15, 0));
      const ticks: Date[] = [];
      startMinuteClock((d) => ticks.push(d), page.doc, page.timers);
      page.setVisible(false);
      assertEquals(page.pendingTimers, 0, "timer cleared on hide");
      page.advance(10 * 60_000 + 12_000);
      assertEquals(ticks.length, 0, "no ticks while hidden");
      page.setVisible(true);
      assertEquals(ticks.length, 1, "fresh time on show");
      assertEquals(ticks[0].getMinutes(), 25, "shows 9:25");
      page.advance(48_000);
      assertEquals(ticks.length, 2, "next tick at 9:26:00");
      assertEquals(ticks[1].getSeconds(), 0, "realigned");
    },
  },
  {
    name: "a repeated visible event does not stack timers",
    fn: () => {
      const page = fakePage(true, new Date(2026, 11, 30, 9, 15, 0));
      startMinuteClock(() => {}, page.doc, page.timers);
      page.setVisible(true);
      page.setVisible(true);
      assertEquals(page.pendingTimers, 1, "one timer");
    },
  },
  {
    name: "stop clears the timer and the listener",
    fn: () => {
      const page = fakePage(true, new Date(2026, 11, 30, 9, 15, 0));
      const ticks: Date[] = [];
      const stop = startMinuteClock(
        (d) => ticks.push(d),
        page.doc,
        page.timers,
      );
      stop();
      assertEquals(page.pendingTimers, 0, "timer");
      assertEquals(page.hasListener, false, "listener");
      page.advance(5 * 60_000);
      assertEquals(ticks.length, 0, "no ticks after stop");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("minuteClock.test.ts", tests);
}
