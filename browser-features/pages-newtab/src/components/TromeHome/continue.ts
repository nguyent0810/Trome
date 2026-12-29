// SPDX-License-Identifier: MPL-2.0

import type {
  BrowserSnapshot,
  ContinueItem,
  RelativeTime,
  TabSnapshot,
} from "./types.ts";

const MAX_ITEMS = 3;
const SHORT_GAP_MS = 6 * 3_600_000;
/** Browser pages (settings, new tab, blank): nothing to "continue" there. */
const BROWSER_PAGE = /^(?:about|chrome|moz-extension|resource|view-source):/;

function worthContinuing(tab: TabSnapshot): boolean {
  return !tab.selected && !tab.pinned && !BROWSER_PAGE.test(tab.url);
}

function time(tab: TabSnapshot): number {
  return Number.isFinite(tab.lastAccessed) ? tab.lastAccessed : 0;
}

/**
 * Recently used tabs and tab groups of the window, newest first. A group is
 * one row, as recent as its newest tab. This tab, pinned tabs (already one
 * click away) and browser pages are left out.
 */
export function pickContinue(
  snapshot: BrowserSnapshot,
  limit = MAX_ITEMS,
): ContinueItem[] {
  const items: ContinueItem[] = [];
  const groups = new Map<string, Extract<ContinueItem, { kind: "group" }>>();
  const labels = new Map(snapshot.groups.map((g) => [g.id, g]));

  for (const tab of snapshot.tabs) {
    if (!worthContinuing(tab)) continue;
    const info = tab.groupId === null ? undefined : labels.get(tab.groupId);
    if (!info) {
      items.push({
        kind: "tab",
        key: tab.key,
        title: tab.title || tab.url,
        url: tab.url,
        icon: tab.icon,
        lastAccessed: time(tab),
      });
      continue;
    }
    const group = groups.get(info.id);
    if (!group) {
      const created = {
        kind: "group" as const,
        id: info.id,
        label: info.label,
        color: info.color,
        tabCount: 1,
        lastAccessed: time(tab),
        focusKey: tab.key,
      };
      groups.set(info.id, created);
      items.push(created);
    } else {
      group.tabCount++;
      if (time(tab) > group.lastAccessed) {
        group.lastAccessed = time(tab);
        group.focusKey = tab.key;
      }
    }
  }

  return items
    .sort((a, b) => b.lastAccessed - a.lastAccessed)
    .slice(0, limit);
}

function dayNumber(ms: number): number {
  const d = new Date(ms);
  return Math.round(
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86_400_000,
  );
}

/**
 * "just now", "25 minutes", "2 hours" (same day, or under 6 hours across
 * midnight), "yesterday", "3 days".
 */
export function relativeTime(then: number, now: number): RelativeTime {
  const diff = now - then;
  if (diff < 60_000) return { unit: "now", count: 0 };
  if (diff < 3_600_000) {
    return { unit: "minutes", count: Math.floor(diff / 60_000) };
  }
  const days = dayNumber(now) - dayNumber(then);
  // Short gaps read in hours even across midnight: at 00:40, something
  // from 23:30 is "1 hour ago", not "yesterday".
  if (days <= 0 || diff < SHORT_GAP_MS) {
    return { unit: "hours", count: Math.floor(diff / 3_600_000) };
  }
  if (days === 1) return { unit: "yesterday", count: 1 };
  return { unit: "days", count: days };
}
