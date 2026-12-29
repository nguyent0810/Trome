// SPDX-License-Identifier: MPL-2.0

/** A day of the Vietnamese lunisolar calendar (UTC+7). */
export interface LunarDate {
  /** Day of the lunar month, 1-30. */
  day: number;
  /** Lunar month, 1-12. A leap month repeats the number of the month before. */
  month: number;
  /** Lunar year; changes at Tết, not on 1 January. */
  year: number;
  /** True for the intercalary (nhuận) month. */
  leap: boolean;
  /** Stem-branch (can chi) names, e.g. "Bính Ngọ". */
  yearName: string;
  monthName: string;
  dayName: string;
}
