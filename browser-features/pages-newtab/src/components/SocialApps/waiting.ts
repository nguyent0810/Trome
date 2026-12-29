// SPDX-License-Identifier: MPL-2.0

import type {
  SocialAppsView,
  SocialAppTile,
  WaitingList,
  WaitingRow,
} from "./types.ts";

const MAX_ROWS = 3;

function hasUnread(tile: SocialAppTile): boolean {
  return tile.unreadCount > 0 || tile.dot;
}

/**
 * The "Waiting for you" card: up to three apps with unread messages, the one
 * whose unread grew most recently first, then by count (a bare dot last),
 * then in rail order. Free rows list sleeping apps, whose counts are unknown.
 */
export function waitingFor(view: SocialAppsView): WaitingList {
  const order = new Map(view.tiles.map((tile, index) => [tile.id, index]));
  const when = (tile: SocialAppTile) => view.changedAt.get(tile.id) ?? 0;
  const unread = view.tiles.filter(hasUnread).sort((a, b) =>
    when(b) - when(a) ||
    b.unreadCount - a.unreadCount ||
    (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
  );
  const rows: WaitingRow[] = unread
    .slice(0, MAX_ROWS)
    .map((tile) => ({ ...tile, kind: "unread" }));
  for (const tile of view.tiles) {
    if (rows.length >= MAX_ROWS) break;
    if (tile.asleep && !hasUnread(tile)) rows.push({ ...tile, kind: "asleep" });
  }
  return { rows, hasUnread: unread.length > 0 };
}
