/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The Inbox ("Hộp Tin"): one list of the apps waiting for the user, newest
 * first, built only from what the rail already knows (rail entries and
 * unread counts read from page titles). Sleeping apps are listed as asleep,
 * never woken: they report nothing until opened.
 *
 * "Newest" needs a time the rail does not keep, so `trackActivity` notes when
 * an app's unread count rose and when it went to sleep, each time the live
 * states change. Pure; callers pass `now`.
 */

import { SERVICE_CATALOG } from "./service-catalog.ts";
import { isAppMuted } from "./app-mute.ts";
import type {
  AppMutes,
  InboxActivity,
  InboxRow,
  PanelRailEntry,
  UnreadState,
} from "./type.ts";

export const INBOX_MAX_ROWS = 30;
/** Alt+1...9 reach the first nine web panels. */
const NUMBERED_PANELS = 9;

export const EMPTY_ACTIVITY: InboxActivity = Object.freeze({
  unreadAt: new Map<string, number>(),
  sleptAt: new Map<string, number>(),
});

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

/** Catalog name for the app's host ("Zalo"), else the host without "www.". */
export function appName(url: string): string {
  const host = hostOf(url);
  if (!host) return url;
  const service = SERVICE_CATALOG.find((s) => s.hosts.includes(host));
  return service?.name ?? host.replace(/^www\./, "");
}

function hasUnread(state: UnreadState | undefined): boolean {
  return !!state && (state.count > 0 || state.dot);
}

/**
 * Note new messages and sleeping apps between two readings of the loaded
 * panels' unread state (`previous` -> `next`, panel id -> unread).
 */
export function trackActivity(
  previous: ReadonlyMap<string, UnreadState>,
  next: ReadonlyMap<string, UnreadState>,
  activity: InboxActivity,
  now: number,
): InboxActivity {
  const unreadAt = new Map(activity.unreadAt);
  const sleptAt = new Map(activity.sleptAt);
  for (const [id, state] of next) {
    sleptAt.delete(id);
    if (!hasUnread(state)) {
      unreadAt.delete(id);
      continue;
    }
    const before = previous.get(id);
    const rose = state.count > (before?.count ?? 0) ||
      (state.count === 0 && state.dot && !before?.dot);
    if (rose || !unreadAt.has(id)) unreadAt.set(id, now);
  }
  for (const id of previous.keys()) {
    if (next.has(id)) continue;
    sleptAt.set(id, now);
    unreadAt.delete(id);
  }
  return { unreadAt, sleptAt };
}

function entryUnread(entry: PanelRailEntry): UnreadState {
  return { count: entry.unreadCount, dot: entry.unreadDot };
}

/** Unread rows, newest first, then sleeping apps, most recent first. */
export function buildInboxRows(
  entries: readonly PanelRailEntry[],
  activity: InboxActivity,
  mutes: AppMutes,
  now: number,
  limit = INBOX_MAX_ROWS,
): InboxRow[] {
  const toRow = (entry: PanelRailEntry, index: number): InboxRow => {
    const asleep = !entry.loaded;
    return {
      id: entry.id,
      url: entry.url,
      name: appName(entry.url),
      account: entry.container,
      count: asleep ? 0 : entry.unreadCount,
      dot: asleep ? false : entry.unreadDot,
      asleep,
      since:
        (asleep
          ? activity.sleptAt.get(entry.id)
          : activity.unreadAt.get(entry.id)) ?? null,
      mutedUntil: isAppMuted(mutes, entry.id, now)
        ? mutes[entry.id]
        : undefined,
      n: index < NUMBERED_PANELS ? index + 1 : null,
    };
  };
  const rows = entries.map(toRow);
  const newestFirst = (a: InboxRow, b: InboxRow) =>
    (b.since ?? -1) - (a.since ?? -1);
  const unread = rows
    .filter((row) => !row.asleep && (row.count > 0 || row.dot))
    .sort((a, b) => newestFirst(a, b) || b.count - a.count);
  const asleep = rows.filter((row) => row.asleep).sort(newestFirst);
  return [...unread, ...asleep].slice(0, Math.max(0, limit));
}

/** Badge of the Inbox button: unread of apps that are not muted. */
export function inboxBadge(
  entries: readonly PanelRailEntry[],
  mutes: AppMutes,
  now: number,
): UnreadState {
  let count = 0;
  let dot = false;
  for (const entry of entries) {
    if (isAppMuted(mutes, entry.id, now)) continue;
    count += entry.unreadCount;
    dot ||= entry.unreadDot;
  }
  return { count, dot };
}

/** The app whose unread arrived last, muted apps skipped. */
export function pickLatestUnread(
  entries: readonly PanelRailEntry[],
  activity: InboxActivity,
  mutes: AppMutes,
  now: number,
): string | null {
  let best: { id: string; at: number; count: number } | null = null;
  for (const entry of entries) {
    if (!hasUnread(entryUnread(entry))) continue;
    if (isAppMuted(mutes, entry.id, now)) continue;
    const at = activity.unreadAt.get(entry.id) ?? -1;
    if (
      !best || at > best.at ||
      (at === best.at && entry.unreadCount > best.count)
    ) {
      best = { id: entry.id, at, count: entry.unreadCount };
    }
  }
  return best?.id ?? null;
}
