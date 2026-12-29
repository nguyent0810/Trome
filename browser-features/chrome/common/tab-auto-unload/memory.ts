/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** When the browser counts as short on memory. Pure. */

import type { MemoryPressureInput } from "./types.ts";

const BYTES_PER_MB = 1024 * 1024;

/** Share of physical RAM the whole browser may use before it is "short". */
const AUTO_THRESHOLD_SHARE = 0.3;
const AUTO_THRESHOLD_MIN_MB = 1024;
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
