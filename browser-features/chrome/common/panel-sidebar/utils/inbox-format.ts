/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * "17:15" for a time today, "7:00 5/1" for another day: the Vietnamese way
 * (24-hour clock, day before month), short enough for a row or a band.
 */
export function formatClock(epochMs: number, now: number = Date.now()): string {
  const date = new Date(epochMs);
  const today = new Date(now);
  const time = `${date.getHours()}:${
    String(date.getMinutes()).padStart(2, "0")
  }`;
  const sameDay = date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  return sameDay ? time : `${time} ${date.getDate()}/${date.getMonth() + 1}`;
}
