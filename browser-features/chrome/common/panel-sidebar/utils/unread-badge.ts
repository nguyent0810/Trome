/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Unread counts read from page titles, the one signal every messaging web app
 * shares: "(3) Messenger", "(12) WhatsApp", "Inbox (1,234) - me - Gmail".
 * Apps that only flag activity prefix the title instead: Slack's "* general"
 * and "! general", or a leading bullet. Parsing the title avoids depending on
 * each app's page structure, which changes without notice.
 */

import type { UnreadState } from "./type.ts";

export const NO_UNREAD: UnreadState = { count: 0, dot: false };

/** "3", "99", "1,234" or "1.234"; not "2024" or "v2". */
const COUNT = "(\\d{1,3}(?:[.,\\u00a0]\\d{3})*)\\+?";
/** Messaging apps lead with the count: "(3) Messenger". */
const LEADING_COUNT = new RegExp(`^\\s*\\(${COUNT}\\)\\s`);
/**
 * Mail names the folder: "Inbox (12) - …". A count elsewhere in a title,
 * "Copy of report (1) - Docs", is part of the page's name, not unread mail.
 */
const MAILBOX_COUNT = new RegExp(
  `(?:Inbox|Hộp thư đến|Posteingang|Boîte de réception|受信トレイ)\\s*\\(${COUNT}\\)`,
  "iu",
);
const ACTIVITY_PREFIX = /^\s*[*!\u2022\u25cf]\s/;

export function parseUnreadFromTitle(
  title: string | null | undefined,
): UnreadState {
  if (!title) {
    return NO_UNREAD;
  }
  const match = LEADING_COUNT.exec(title) ?? MAILBOX_COUNT.exec(title);
  if (match) {
    const count = Number(match[1].replace(/[.,\u00a0]/g, ""));
    if (count > 0) {
      return { count, dot: false };
    }
  }
  if (ACTIVITY_PREFIX.test(title)) {
    return { count: 0, dot: true };
  }
  return NO_UNREAD;
}

/** Badge text: "", "•", "7" or "99+". */
export function formatBadge(state: UnreadState): string {
  if (state.count > 99) {
    return "99+";
  }
  if (state.count > 0) {
    return String(state.count);
  }
  return state.dot ? "\u2022" : "";
}

export function hasUnread(state: UnreadState): boolean {
  return state.count > 0 || state.dot;
}

/** Sum of counts; a dot-only panel adds nothing to the number. */
export function totalUnread(states: Iterable<UnreadState>): UnreadState {
  let count = 0;
  let dot = false;
  for (const state of states) {
    count += state.count;
    dot ||= state.dot;
  }
  return { count, dot };
}

export function sameUnread(a: UnreadState, b: UnreadState): boolean {
  return a.count === b.count && a.dot === b.dot;
}

/** How long a title must show no unread before the badge clears. */
export const CLEAR_UNREAD_AFTER_MS = 2000;

/**
 * Messenger and Facebook alternate their title between "(1) Messenger" and
 * "Someone messaged you". Keep the last count until the title has shown no
 * unread for CLEAR_UNREAD_AFTER_MS, so the badge does not blink however
 * often the title changes. `emptySince` is when the title first went empty
 * while a badge was shown (null when not waiting); `now` is in milliseconds.
 */
export function settleUnread(
  previous: UnreadState,
  observed: UnreadState,
  emptySince: number | null,
  now: number,
): { unread: UnreadState; emptySince: number | null } {
  if (hasUnread(observed) || !hasUnread(previous)) {
    return { unread: observed, emptySince: null };
  }
  const since = emptySince ?? now;
  return now - since >= CLEAR_UNREAD_AFTER_MS
    ? { unread: NO_UNREAD, emptySince: null }
    : { unread: previous, emptySince: since };
}
