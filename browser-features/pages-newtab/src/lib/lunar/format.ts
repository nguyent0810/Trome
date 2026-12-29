// SPDX-License-Identifier: MPL-2.0

import type { LunarDate } from "./types.ts";

/** "Mùng 1".."Mùng 10", then the bare number. */
function viDay(day: number): string {
  return day <= 10 ? `Mùng ${day}` : String(day);
}

/** "Giêng" for the first month, "Chạp" for the twelfth, else the number. */
function viMonth(month: number): string {
  if (month === 1) return "Giêng";
  if (month === 12) return "Chạp";
  return String(month);
}

/** e.g. "Mùng 10 tháng 11 năm Bính Ngọ", "Mùng 1 tháng 6 nhuận năm Ất Tỵ". */
export function formatLunarVi(l: LunarDate): string {
  const leap = l.leap ? " nhuận" : "";
  return `${viDay(l.day)} tháng ${viMonth(l.month)}${leap} năm ${l.yearName}`;
}

/** e.g. "Day 10, month 11, Bính Ngọ year". */
export function formatLunarEn(l: LunarDate): string {
  const leap = l.leap ? "leap " : "";
  return `Day ${l.day}, ${leap}month ${l.month}, ${l.yearName} year`;
}

/** Local calendar day of a moment; the lunar line only changes with it. */
export function lunarDayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Days the date line calls out: "Mùng 1" and "Rằm" (the 15th). */
export function lunarMarker(l: LunarDate): "firstDay" | "fullMoon" | null {
  if (l.day === 1) return "firstDay";
  if (l.day === 15) return "fullMoon";
  return null;
}

/**
 * Lunar part of the Home date line and its tag. Vietnamese already starts
 * the first day with "Mùng 1", so only Rằm gets a tag there.
 */
export function lunarLine(
  l: LunarDate,
  vi: boolean,
): { text: string; marker: "firstDay" | "fullMoon" | null } {
  const marker = lunarMarker(l);
  return {
    text: vi ? formatLunarVi(l) : formatLunarEn(l),
    marker: vi && marker === "firstDay" ? null : marker,
  };
}
