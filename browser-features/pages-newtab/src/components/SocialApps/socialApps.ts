// SPDX-License-Identifier: MPL-2.0

import type {
  SocialAppEntry,
  SocialAppsReply,
  SocialAppsView,
  SocialAppTile,
} from "./types.ts";

const UNAVAILABLE: SocialAppsReply = { available: false, apps: [] };

/**
 * Host (without "www.") → brand name, for services people pin most. A path
 * tells apart services sharing a host: Messenger lives at facebook.com/
 * messages since messenger.com closed. Entries with a path come first.
 */
const KNOWN_SERVICES: [host: string, name: string, path?: string][] = [
  ["facebook.com", "Messenger", "/messages"],
  ["messenger.com", "Messenger"],
  ["facebook.com", "Facebook"],
  ["zalo.me", "Zalo"],
  ["mail.google.com", "Gmail"],
  ["whatsapp.com", "WhatsApp"],
  ["telegram.org", "Telegram"],
  ["slack.com", "Slack"],
  ["discord.com", "Discord"],
  ["instagram.com", "Instagram"],
  ["x.com", "X"],
  ["twitter.com", "X"],
  ["linkedin.com", "LinkedIn"],
  ["teams.microsoft.com", "Teams"],
  ["teams.live.com", "Teams"],
  ["outlook.live.com", "Outlook"],
  ["outlook.office.com", "Outlook"],
  ["line.me", "LINE"],
  ["tiktok.com", "TikTok"],
  ["notion.so", "Notion"],
  ["chatgpt.com", "ChatGPT"],
];

const UNREAD_PREFIX = /^\s*(?:\(\s*\d[\d.,\s]*\+?\s*\)|[*!\u2022])\s*/;
const SAFE_ICON = /^(?:data:image\/|chrome:|moz-icon:|blob:)/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function toEntry(value: unknown): SocialAppEntry | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || typeof value.url !== "string") {
    return null;
  }
  const entry: SocialAppEntry = {
    id: value.id,
    url: value.url,
    title: str(value.title),
    container: str(value.container),
    loaded: value.loaded === true,
    keepAlive: value.keepAlive === true,
    unreadCount: count(value.unreadCount),
    unreadDot: value.unreadDot === true,
  };
  if (typeof value.icon === "string" && value.icon) entry.icon = value.icon;
  return entry;
}

/** Parse the actor's JSON reply; anything malformed means "no rail". */
export function parseSocialAppsReply(raw: string): SocialAppsReply {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return UNAVAILABLE;
  }
  if (!isRecord(data) || data.available !== true || !Array.isArray(data.apps)) {
    return UNAVAILABLE;
  }
  const apps = data.apps
    .map(toEntry)
    .filter((e): e is SocialAppEntry => e !== null);
  return { available: true, apps };
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** `pathname` is `prefix` or below it ("/messages", "/messages/t/1"). */
function underPath(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Brand name for known services, else the page title, else the host. */
export function appName(entry: SocialAppEntry): string {
  const parsed = parse(entry.url);
  const host = parsed?.hostname.replace(/^www\./, "") ?? null;
  if (parsed && host) {
    for (const [known, name, path] of KNOWN_SERVICES) {
      if (host !== known && !host.endsWith(`.${known}`)) continue;
      if (path && !underPath(parsed.pathname, path)) continue;
      return name;
    }
  }
  const title = entry.title.replace(UNREAD_PREFIX, "").trim();
  if (title) return title;
  return host || entry.url;
}

function badgeText(n: number): string | null {
  if (n <= 0) return null;
  return n > 99 ? "99+" : String(n);
}

/**
 * Tiles in rail order. The order is the user's own (they arrange the rail),
 * and keeping it stable stops tiles jumping around as counts change.
 * Icons are only taken when local (data:, chrome:...) so nothing hits the
 * network.
 */
export function toSocialTiles(
  entries: readonly SocialAppEntry[],
  iconCache: ReadonlyMap<string, string>,
): SocialAppTile[] {
  return entries.map((entry) => {
    const candidate = entry.icon ?? iconCache.get(entry.url) ?? "";
    const badge = badgeText(entry.unreadCount);
    const name = appName(entry);
    return {
      id: entry.id,
      name,
      // A container named after the app itself adds nothing.
      container: entry.container.toLowerCase() === name.toLowerCase()
        ? ""
        : entry.container,
      icon: SAFE_ICON.test(candidate) ? candidate : "",
      badge,
      unreadCount: entry.unreadCount,
      dot: badge === null && entry.unreadDot,
      asleep: !entry.loaded,
    };
  });
}

export function totalUnread(entries: readonly SocialAppEntry[]): number {
  return entries.reduce((sum, e) => sum + e.unreadCount, 0);
}

/** True when some app's icon was never fetched (first load, new app). */
export function needsIcons(
  entries: readonly SocialAppEntry[],
  iconCache: ReadonlyMap<string, string>,
): boolean {
  return entries.some((e) => !iconCache.has(e.url));
}

export const EMPTY_VIEW: SocialAppsView = {
  available: false,
  tiles: [],
  total: 0,
  changedAt: new Map(),
};

/**
 * When each app's unread last grew. Growth is a higher count, or a dot that
 * was not there; reading messages never makes an app newer. Apps seen for
 * the first time get 0, so a fresh page orders by count alone.
 */
function trackChanges(
  prev: SocialAppsView,
  tiles: readonly SocialAppTile[],
  now: number,
): ReadonlyMap<string, number> {
  const before = new Map(prev.tiles.map((tile) => [tile.id, tile]));
  const changedAt = new Map<string, number>();
  for (const tile of tiles) {
    const old = before.get(tile.id);
    // A sleeping app reports nothing; waking up is not a new message.
    const grew = old !== undefined && !old.asleep &&
      (tile.unreadCount > old.unreadCount || (tile.dot && !old.dot));
    changedAt.set(tile.id, grew ? now : prev.changedAt.get(tile.id) ?? 0);
  }
  return changedAt;
}

/**
 * Fold one actor answer into the view and icon cache. `null` (no answer in
 * time) keeps the last good view, so a slow favicon lookup never hides the
 * section. Icons are cached only from replies that asked for them, so an
 * answer without icons cannot pin an app to its letter avatar.
 */
export function applySocialReply(
  prev: SocialAppsView,
  reply: SocialAppsReply | null,
  requestedIcons: boolean,
  icons: ReadonlyMap<string, string>,
  now: number = Date.now(),
): { view: SocialAppsView; icons: ReadonlyMap<string, string> } {
  if (reply === null) return { view: prev, icons };
  let nextIcons = icons;
  if (requestedIcons) {
    const updated = new Map(icons);
    for (const app of reply.apps) updated.set(app.url, app.icon ?? "");
    nextIcons = updated;
  }
  const tiles = toSocialTiles(reply.apps, nextIcons);
  const view: SocialAppsView = {
    available: reply.available,
    tiles,
    total: totalUnread(reply.apps),
    changedAt: trackChanges(prev, tiles, now),
  };
  // Same answer as last time: keep the old object so the page does not
  // re-render on every poll.
  return { view: sameView(prev, view) ? prev : view, icons: nextIcons };
}

function sameTile(a: SocialAppTile, b: SocialAppTile): boolean {
  return a.id === b.id && a.name === b.name && a.container === b.container &&
    a.icon === b.icon && a.badge === b.badge &&
    a.unreadCount === b.unreadCount && a.dot === b.dot &&
    a.asleep === b.asleep;
}

function sameView(a: SocialAppsView, b: SocialAppsView): boolean {
  if (a.available !== b.available || a.total !== b.total) return false;
  if (a.tiles.length !== b.tiles.length) return false;
  if (a.changedAt.size !== b.changedAt.size) return false;
  for (const [id, at] of b.changedAt) {
    if (a.changedAt.get(id) !== at) return false;
  }
  return a.tiles.every((tile, i) => sameTile(tile, b.tiles[i]));
}
