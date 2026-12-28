// SPDX-License-Identifier: MPL-2.0

export type GreetingPeriod =
  | "morning"
  | "noon"
  | "afternoon"
  | "evening"
  | "night";

/**
 * Day period for a local hour, following Vietnamese usage: sáng 4–10h,
 * trưa 11–12h, chiều 13–17h, tối 18–21h, khuya 22–3h.
 */
export function greetingPeriod(hour: number): GreetingPeriod {
  if (!Number.isFinite(hour)) return "morning";
  const h = ((Math.trunc(hour) % 24) + 24) % 24;
  if (h >= 4 && h <= 10) return "morning";
  if (h <= 12 && h >= 11) return "noon";
  if (h >= 13 && h <= 17) return "afternoon";
  if (h >= 18 && h <= 21) return "evening";
  return "night";
}

/** Delay until the clock shows a new minute, so it ticks once a minute. */
export function msUntilNextMinute(now: Date): number {
  return 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds());
}
