// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";
import { startMinuteClock } from "../lib/minuteClock.ts";

/**
 * Current time, re-rendered at each minute boundary while the page is
 * visible and right away when it becomes visible again. A hidden (preloaded)
 * New Tab holds no timer.
 */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => startMinuteClock(setNow), []);
  return now;
}
