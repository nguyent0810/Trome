/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** When the browser counts as short on memory. Pure. */

import type { MemoryPressureInput } from "./types.ts";

const BYTES_PER_MB = 1024 * 1024;

/** Share of physical RAM the whole browser may use before it is "short". */
const AUTO_THRESHOLD_SHARE = 0.3;
/**
 * Floor of the automatic threshold: the old fixed default. Below it a small
 * machine would count as short on memory almost all the time (a few chat
 * apps alone pass 1.5 GB), and real shortage there is reported by the
 * system's own low-memory warning anyway.
 */
const AUTO_THRESHOLD_MIN_MB = 2048;
const AUTO_THRESHOLD_MAX_MB = 8192;
/** Used when Gecko cannot report the machine's RAM. */
const AUTO_THRESHOLD_FALLBACK_MB = 2048;

/**
 * How long a Gecko `memory-pressure` notification counts. On Windows Gecko
 * sends it when commit space or physical memory runs low
 * (`browser.low_commit_space_threshold_*`), well before the user notices.
 */
export const LOW_MEMORY_WARNING_MS = 5 * 60_000;

/**
 * Browser-wide memory, in MB, above which tabs sleep sooner: a share of the
 * machine's RAM (`Services.sysinfo` `memsize`, in bytes).
 */
export function autoMemoryThresholdMB(memsizeBytes: number): number {
  if (!Number.isFinite(memsizeBytes) || memsizeBytes <= 0) {
    return AUTO_THRESHOLD_FALLBACK_MB;
  }
  const share = Math.round(
    (memsizeBytes / BYTES_PER_MB) * AUTO_THRESHOLD_SHARE,
  );
  return Math.min(
    AUTO_THRESHOLD_MAX_MB,
    Math.max(AUTO_THRESHOLD_MIN_MB, share),
  );
}

/** Whether the browser is over its threshold or Gecko warned recently. */
export function isUnderMemoryPressure(input: MemoryPressureInput): boolean {
  if (
    input.lastLowMemoryAt > 0 &&
    input.now - input.lastLowMemoryAt < LOW_MEMORY_WARNING_MS
  ) {
    return true;
  }
  return input.residentBytes >= 0 &&
    input.residentBytes >= input.thresholdMB * BYTES_PER_MB;
}

/** How often a repeated `low-memory-ongoing` warning may trigger a check. */
export const ONGOING_WARNING_MIN_INTERVAL_MS = 60_000;

/**
 * Whether a Gecko `memory-pressure` notification with this `data` should
 * count as a low-memory warning. `heap-minimize` is only a cleanup request
 * (idle memory reclaim sends one), and `low-memory-ongoing` repeats while
 * memory stays short, so it counts at most once a minute.
 */
export function reactsToMemoryPressure(
  data: string,
  now: number,
  lastReactedAt: number,
): boolean {
  if (data === "low-memory") {
    return true;
  }
  if (data === "low-memory-ongoing") {
    return now - lastReactedAt >= ONGOING_WARNING_MIN_INTERVAL_MS;
  }
  return false;
}
