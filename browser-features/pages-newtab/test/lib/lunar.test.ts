// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { lunarDate } from "../../src/lib/lunar/lunar.ts";
import {
  formatLunarEn,
  formatLunarVi,
  lunarDayKey,
} from "../../src/lib/lunar/format.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

/** Lunar day as "d/m[n]/y", with "n" after the month when it is a leap one. */
function short(y: number, m: number, d: number): string {
  const l = lunarDate(y, m, d);
  return `${l.day}/${l.month}${l.leap ? "n" : ""}/${l.year}`;
}

const tests: TestCase[] = [
  {
    name: "Tết dates land on the first day of the first month",
    fn: () => {
      // Reference: lịch vạn niên (Hồ Ngọc Đức tables, UTC+7).
      assertEquals(short(2026, 2, 17), "1/1/2026", "Tết Bính Ngọ");
      assertEquals(short(2025, 1, 29), "1/1/2025", "Tết Ất Tỵ");
      assertEquals(short(2024, 2, 10), "1/1/2024", "Tết Giáp Thìn");
      assertEquals(short(1988, 2, 17), "1/1/1988", "Tết Mậu Thìn");
      assertEquals(short(2027, 2, 6), "1/1/2027", "Tết Đinh Mùi");
      assertEquals(short(2026, 2, 16), "29/12/2025", "giao thừa 2026");
    },
  },
  {
    name: "Tết Bính Ngọ 2026 is a Nhâm Tuất day in a Canh Dần month",
    fn: () => {
      const l = lunarDate(2026, 2, 17);
      assertEquals(l.yearName, "Bính Ngọ", "year");
      assertEquals(l.monthName, "Canh Dần", "month");
      assertEquals(l.dayName, "Nhâm Tuất", "day");
    },
  },
  {
    name: "1988 is Mậu Thìn",
    fn: () => {
      assertEquals(lunarDate(1988, 6, 1).yearName, "Mậu Thìn", "mid 1988");
      // Before Tết 1988 the lunar year is still Đinh Mão.
      assertEquals(lunarDate(1988, 2, 1).yearName, "Đinh Mão", "Jan 1988");
    },
  },
  {
    name: "2025 has a leap sixth month",
    fn: () => {
      assertEquals(short(2025, 6, 25), "1/6/2025", "regular month 6");
      assertEquals(short(2025, 7, 25), "1/6n/2025", "leap month 6");
      assertEquals(short(2025, 8, 22), "29/6n/2025", "last day of leap 6");
      assertEquals(short(2025, 8, 23), "1/7/2025", "month 7 after leap");
    },
  },
  {
    name: "other leap months match the tables",
    fn: () => {
      assertEquals(short(2023, 3, 22), "1/2n/2023", "2023 leap month 2");
      assertEquals(short(2020, 5, 23), "1/4n/2020", "2020 leap month 4");
      assertEquals(short(2020, 4, 23), "1/4/2020", "2020 regular month 4");
    },
  },
  {
    name: "late December belongs to the eleventh month",
    fn: () => {
      assertEquals(short(2026, 12, 29), "21/11/2026", "29/12/2026");
      assertEquals(short(2026, 12, 9), "1/11/2026", "month 11 starts");
      assertEquals(short(2000, 1, 1), "25/11/1999", "1/1/2000");
    },
  },
  {
    name: "day stems and branches follow the 60-day cycle",
    fn: () => {
      // 1/1/2000 is a well known Mậu Ngọ day; Tết Giáp Thìn was Giáp Thìn.
      assertEquals(lunarDate(2000, 1, 1).dayName, "Mậu Ngọ", "1/1/2000");
      assertEquals(lunarDate(2024, 2, 10).dayName, "Giáp Thìn", "Tết 2024");
      assertEquals(lunarDate(2024, 2, 10).monthName, "Bính Dần", "Giêng 2024");
      assertEquals(lunarDate(2025, 1, 29).monthName, "Mậu Dần", "Giêng 2025");
    },
  },
  {
    name: "Vietnamese wording: Mùng for days 1-10, Giêng and Chạp",
    fn: () => {
      assertEquals(
        formatLunarVi(lunarDate(2026, 12, 18)),
        "Mùng 10 tháng 11 năm Bính Ngọ",
        "day 10",
      );
      assertEquals(
        formatLunarVi(lunarDate(2026, 2, 17)),
        "Mùng 1 tháng Giêng năm Bính Ngọ",
        "Tết",
      );
      assertEquals(
        formatLunarVi(lunarDate(2026, 2, 16)),
        "29 tháng Chạp năm Ất Tỵ",
        "giao thừa",
      );
      assertEquals(
        formatLunarVi(lunarDate(2025, 7, 25)),
        "Mùng 1 tháng 6 nhuận năm Ất Tỵ",
        "leap",
      );
      assertEquals(
        formatLunarVi(lunarDate(2026, 3, 3)),
        "15 tháng Giêng năm Bính Ngọ",
        "rằm",
      );
    },
  },
  {
    name: "English wording keeps the stem-branch year",
    fn: () => {
      assertEquals(
        formatLunarEn(lunarDate(2026, 12, 18)),
        "Day 10, month 11, Bính Ngọ year",
        "plain",
      );
      assertEquals(
        formatLunarEn(lunarDate(2025, 7, 25)),
        "Day 1, leap month 6, Ất Tỵ year",
        "leap",
      );
    },
  },
  {
    name: "day key changes only at local midnight",
    fn: () => {
      const a = lunarDayKey(new Date(2026, 11, 29, 0, 0, 1));
      const b = lunarDayKey(new Date(2026, 11, 29, 23, 59, 59));
      const c = lunarDayKey(new Date(2026, 11, 30, 0, 0, 0));
      assertEquals(a, b, "same day");
      assertEquals(a === c, false, "next day");
    },
  },
  {
    name: "late true new moons never yield day 0",
    fn: () => {
      // The mean-moon estimate can land one lunation too far ahead.
      assertEquals(short(2054, 5, 7), "30/3/2054", "2054-05-07");
      for (const [y, m, d] of [[1877, 4, 13], [1885, 3, 16], [2062, 4, 9]]) {
        const l = lunarDate(y, m, d);
        assertEquals(l.day >= 1 && l.day <= 30, true, `${y}-${m}-${d}`);
      }
    },
  },
  {
    name: "every day from 1900 to 2100 is day 1-30 of month 1-12",
    fn: () => {
      const bad: string[] = [];
      for (
        let t = Date.UTC(1900, 0, 1);
        t <= Date.UTC(2100, 11, 31);
        t += 86_400_000
      ) {
        const g = new Date(t);
        const y = g.getUTCFullYear(), m = g.getUTCMonth() + 1;
        const l = lunarDate(y, m, g.getUTCDate());
        if (l.day < 1 || l.day > 30 || l.month < 1 || l.month > 12) {
          bad.push(`${y}-${m}-${g.getUTCDate()}=${l.day}/${l.month}`);
        }
      }
      assertEquals(bad.slice(0, 5).join(", "), "", "out of range days");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("lunar.test.ts", tests);
}
