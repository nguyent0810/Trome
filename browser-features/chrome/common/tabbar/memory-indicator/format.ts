/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Text of the memory line at the foot of the vertical tab column. Pure: the
 * caller passes the numbers, the translate function and the UI locale.
 */

import type {
  MemoryIndicatorInput,
  RailEntryLike,
  Translate,
} from "./types.ts";

export type { MemoryIndicatorInput, RailEntryLike, Translate };

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

/**
 * "1,9 GB" in Vietnamese, "1.9 GB" in English: one decimal below 10 GB,
 * whole numbers above, MB below 1 GB. `null` when there is no reading.
 */
export function formatMemory(bytes: number, locale: string): string | null {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const mb = Math.round(bytes / MIB);
  if (mb < 1024) {
    return `${new Intl.NumberFormat(locale).format(mb)} MB`;
  }
  const gb = bytes / GIB;
  const digits = gb < 10 ? 1 : 0;
  const text = new Intl.NumberFormat(locale, {
    maximumFractionDigits: digits,
  }).format(gb);
  return `${text} GB`;
}

/**
 * "1,9 GB · 2 thẻ, 3 app đang ngủ". Each part is left out when it is zero
 * or unknown; with nothing known the text is empty.
 */
export function memoryIndicatorText(
  input: MemoryIndicatorInput,
  t: Translate,
  locale: string,
): string {
  const asleep: string[] = [];
  if (input.sleepingTabs > 0) {
    asleep.push(t("tromeMemory.tabs", { count: input.sleepingTabs }));
  }
  if (input.sleepingApps !== null && input.sleepingApps > 0) {
    asleep.push(t("tromeMemory.apps", { count: input.sleepingApps }));
  }
  const asleepText = asleep.length > 0
    ? t("tromeMemory.asleep", { list: asleep.join(", ") })
    : "";
  const memory = formatMemory(input.residentBytes, locale);
  if (memory && asleepText) {
    return t("tromeMemory.summary", { memory, asleep: asleepText });
  }
  return memory ?? asleepText;
}

/**
 * How many rail apps are asleep (not loaded), read from the rail's own
 * snapshot API. `null` when the rail is missing, not ready or malformed.
 */
export function countSleepingApps(
  snapshot: (() => readonly RailEntryLike[]) | undefined,
): number | null {
  if (typeof snapshot !== "function") {
    return null;
  }
  try {
    const entries = snapshot();
    if (!Array.isArray(entries)) {
      return null;
    }
    return entries.filter((entry) => entry?.loaded === false).length;
  } catch {
    return null;
  }
}
