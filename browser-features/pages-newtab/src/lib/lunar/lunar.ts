// SPDX-License-Identifier: MPL-2.0

/**
 * Gregorian to Vietnamese lunar calendar, after Hồ Ngọc Đức's algorithm
 * ("Thuật toán tính âm lịch", https://www.informatik.uni-leipzig.de/~duc/amlich/).
 * Astronomical new moons and solar terms are computed for UTC+7, so results
 * match the official Vietnamese calendar (which can differ from the Chinese
 * one by a day or a month). Pure and offline.
 */

import type { LunarDate } from "./types.ts";

const TIME_ZONE = 7;
const STEMS = [
  "Giáp",
  "Ất",
  "Bính",
  "Đinh",
  "Mậu",
  "Kỷ",
  "Canh",
  "Tân",
  "Nhâm",
  "Quý",
] as const;
const BRANCHES = [
  "Tý",
  "Sửu",
  "Dần",
  "Mão",
  "Thìn",
  "Tỵ",
  "Ngọ",
  "Mùi",
  "Thân",
  "Dậu",
  "Tuất",
  "Hợi",
] as const;
const SYNODIC_MONTH = 29.530588853;
/** Julian day of the new moon used as k = 0 (1 Jan 1900). */
const EPOCH_NEW_MOON = 2415021.076998695;

const int = Math.floor;
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Julian day number of a Gregorian date. */
function julianDay(dd: number, mm: number, yy: number): number {
  const a = int((14 - mm) / 12);
  const y = yy + 4800 - a;
  const m = mm + 12 * a - 3;
  return dd + int((153 * m + 2) / 5) + 365 * y + int(y / 4) - int(y / 100) +
    int(y / 400) - 32045;
}

/** Julian date of the k-th new moon after EPOCH_NEW_MOON (Meeus, simplified). */
function newMoon(k: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const dr = Math.PI / 180;
  let jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 -
    0.000000155 * T3;
  jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let c1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) +
    0.0021 * Math.sin(2 * dr * M);
  c1 = c1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
  c1 = c1 - 0.0004 * Math.sin(dr * 3 * Mpr);
  c1 = c1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
  c1 = c1 - 0.0074 * Math.sin(dr * (M - Mpr)) +
    0.0004 * Math.sin(dr * (2 * F + M));
  c1 = c1 - 0.0004 * Math.sin(dr * (2 * F - M)) -
    0.0006 * Math.sin(dr * (2 * F + Mpr));
  c1 = c1 + 0.001 * Math.sin(dr * (2 * F - Mpr)) +
    0.0005 * Math.sin(dr * (2 * Mpr + M));
  const deltaT = T < -11
    ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 -
      0.000000081 * T * T3
    : -0.000278 + 0.000265 * T + 0.000262 * T2;
  return jd1 + c1 - deltaT;
}

/** Sun's ecliptic longitude in radians, normalised to [0, 2π). */
function sunLongitude(jdn: number): number {
  const T = (jdn - 2451545.0) / 36525;
  const T2 = T * T;
  const dr = Math.PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  DL += (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) +
    0.00029 * Math.sin(dr * 3 * M);
  const L = (L0 + DL) * dr;
  return L - Math.PI * 2 * int(L / (Math.PI * 2));
}

/** Solar-term sector (0-11, 30° each) at local midnight of a day. */
function sunSector(dayNumber: number): number {
  return int(sunLongitude(dayNumber - 0.5 - TIME_ZONE / 24) / Math.PI * 6);
}

function newMoonDay(k: number): number {
  return int(newMoon(k) + 0.5 + TIME_ZONE / 24);
}

/** Start of the lunar month holding the winter solstice, for a year. */
function lunarMonth11(yy: number): number {
  const off = julianDay(31, 12, yy) - 2415021;
  const k = int(off / SYNODIC_MONTH);
  const nm = newMoonDay(k);
  return sunSector(nm) >= 9 ? newMoonDay(k - 1) : nm;
}

/** Index (after month 11) of the leap month: the first without a major term. */
function leapMonthOffset(a11: number): number {
  const k = int((a11 - EPOCH_NEW_MOON) / SYNODIC_MONTH + 0.5);
  let i = 1;
  let arc = sunSector(newMoonDay(k + i));
  let last: number;
  do {
    last = arc;
    i++;
    arc = sunSector(newMoonDay(k + i));
  } while (arc !== last && i < 14);
  return i - 1;
}

/**
 * Lunar date and stem-branch names for a Gregorian date (month is 1-12).
 */
export function lunarDate(yy: number, mm: number, dd: number): LunarDate {
  const dayNumber = julianDay(dd, mm, yy);
  let k = int((dayNumber - EPOCH_NEW_MOON) / SYNODIC_MONTH);
  let monthStart = newMoonDay(k + 1);
  // k comes from the mean lunation; a late true new moon can leave both
  // candidates after the day (e.g. 2054-05-07), so walk back until it fits.
  while (monthStart > dayNumber) monthStart = newMoonDay(k--);

  let a11 = lunarMonth11(yy);
  let b11 = a11;
  let year: number;
  if (a11 >= monthStart) {
    year = yy;
    a11 = lunarMonth11(yy - 1);
  } else {
    year = yy + 1;
    b11 = lunarMonth11(yy + 1);
  }

  const day = dayNumber - monthStart + 1;
  const diff = int((monthStart - a11) / 29);
  let leap = false;
  let month = diff + 11;
  if (b11 - a11 > 365) {
    const leapDiff = leapMonthOffset(a11);
    if (diff >= leapDiff) {
      month = diff + 10;
      leap = diff === leapDiff;
    }
  }
  if (month > 12) month -= 12;
  if (month >= 11 && diff < 4) year -= 1;

  return {
    day,
    month,
    year,
    leap,
    yearName: `${STEMS[mod(year + 6, 10)]} ${BRANCHES[mod(year + 8, 12)]}`,
    // A leap month shares the stem-branch of the month it repeats.
    monthName: `${STEMS[mod(year * 12 + month + 3, 10)]} ${
      BRANCHES[mod(month + 1, 12)]
    }`,
    dayName: `${STEMS[mod(dayNumber + 9, 10)]} ${
      BRANCHES[mod(dayNumber + 1, 12)]
    }`,
  };
}
