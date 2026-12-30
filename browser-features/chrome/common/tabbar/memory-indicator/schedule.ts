/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** When the memory line reads memory. Pure. */

import type { MeasureGate } from "./types.ts";

export type { MeasureGate };

/** At most one reading every 30 seconds. */
export const MEASURE_INTERVAL_MS = 30_000;

/**
 * Memory is only read while someone can see the line: the window is in
 * front and the tab column is open. Otherwise no timer runs at all.
 */
export function canMeasure(gate: MeasureGate): boolean {
  return gate.enabled && gate.windowActive && gate.columnOpen;
}

/** Milliseconds until the next reading may be taken; 0 means now. */
export function measureDelayMs(lastMeasuredAt: number, now: number): number {
  const elapsed = now - lastMeasuredAt;
  if (lastMeasuredAt <= 0 || elapsed < 0 || elapsed >= MEASURE_INTERVAL_MS) {
    return 0;
  }
  return MEASURE_INTERVAL_MS - elapsed;
}
