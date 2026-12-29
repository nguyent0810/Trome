// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { lunarDate } from "../../src/lib/lunar/lunar.ts";
import { lunarMarker } from "../../src/lib/lunar/format.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

/** Marker for a Gregorian date (month 1-12). */
function markerOn(y: number, m: number, d: number) {
  return lunarMarker(lunarDate(y, m, d));
}

const tests: TestCase[] = [
  {
    name: "the first day of a lunar month is Mùng 1",
    fn: () => {
      // Reference: lịch vạn niên (UTC+7).
      assertEquals(markerOn(2026, 2, 17), "firstDay", "Tết Bính Ngọ");
      assertEquals(markerOn(2025, 1, 29), "firstDay", "Tết Ất Tỵ");
    },
  },
  {
    name: "the fifteenth of a lunar month is Rằm",
    fn: () => {
      assertEquals(markerOn(2026, 3, 3), "fullMoon", "Rằm tháng Giêng 2026");
      assertEquals(markerOn(2026, 8, 27), "fullMoon", "Rằm tháng Bảy 2026");
      assertEquals(markerOn(2026, 9, 25), "fullMoon", "Trung thu 2026");
    },
  },
  {
    name: "other days have no marker",
    fn: () => {
      assertEquals(markerOn(2026, 12, 29), null, "21 tháng 11 Bính Ngọ");
      assertEquals(markerOn(2026, 2, 18), null, "Mùng 2 Tết");
      assertEquals(markerOn(2026, 3, 4), null, "16 tháng Giêng");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("lunarMarker.test.ts", tests);
}
