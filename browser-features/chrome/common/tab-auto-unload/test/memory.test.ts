// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { autoMemoryThresholdMB, isUnderMemoryPressure } from "../memory.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;
const NOW = 1_800_000_000_000;

/**
 * "Short on memory" scales with the machine: 30% of physical RAM for the
 * whole browser, never below 1 GB nor above 8 GB. The old fixed 2048 MB was
 * crossed all the time on an 8 GB machine running several chat apps.
 */
function testAutoThresholdScalesWithRam(): void {
  assertEquals(autoMemoryThresholdMB(8 * GIB), 2458, "8 GB machine");
  assertEquals(autoMemoryThresholdMB(16 * GIB), 4915, "16 GB machine");
  assertEquals(autoMemoryThresholdMB(4 * GIB), 1229, "4 GB machine");
  assertEquals(autoMemoryThresholdMB(2 * GIB), 1024, "floor of 1 GB");
  assertEquals(autoMemoryThresholdMB(64 * GIB), 8192, "cap of 8 GB");
  assertEquals(autoMemoryThresholdMB(0), 2048, "unknown RAM keeps 2 GB");
  assertEquals(autoMemoryThresholdMB(Number.NaN), 2048, "NaN keeps 2 GB");
}

/** Pressure comes from the browser's own size or from Gecko's warning. */
function testMemoryPressureSignals(): void {
  const base = {
    residentBytes: 1000 * MIB,
    thresholdMB: 2000,
    lastLowMemoryAt: 0,
    now: NOW,
  };
  assertEquals(isUnderMemoryPressure(base), false, "below the threshold");
  assertEquals(
    isUnderMemoryPressure({ ...base, residentBytes: 2000 * MIB }),
    true,
    "at the threshold",
  );
  assertEquals(
    isUnderMemoryPressure({ ...base, residentBytes: -1 }),
    false,
    "unknown memory is not pressure",
  );
  assertEquals(
    isUnderMemoryPressure({ ...base, lastLowMemoryAt: NOW - 4 * 60_000 }),
    true,
    "a low-memory warning in the last 5 minutes",
  );
  assertEquals(
    isUnderMemoryPressure({ ...base, lastLowMemoryAt: NOW - 6 * 60_000 }),
    false,
    "an older warning has passed",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "auto threshold scales with RAM",
      fn: testAutoThresholdScalesWithRam,
    },
    { name: "memory pressure signals", fn: testMemoryPressureSignals },
  ];

  await runTests("memory.test.ts", tests);
}
