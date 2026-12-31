/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The "Add panel" catalog: popular web apps added in one click, each signed
 * in inside a container. Services sharing a login share a container (Google
 * Calendar, Drive and YouTube Music join Gmail's; Teams and Outlook share a
 * Microsoft one). Instagram, though owned by Meta, signs in separately from
 * Facebook, so it gets its own.
 *
 * The preset apps are listed too, so one deleted by mistake comes back from
 * the same place.
 */

import {
  SOCIAL_CONTAINER_GROUPS,
  SOCIAL_PANEL_ID_PREFIX,
} from "./social-preset.ts";
import type { CatalogService, Panel, SocialContainerGroup } from "./type.ts";

function presetGroup(key: string): SocialContainerGroup {
  const group = SOCIAL_CONTAINER_GROUPS.find((g) => g.key === key);
  if (!group) throw new Error(`Unknown container group ${key}`);
  return group;
}

const google = presetGroup("google");
const facebook = presetGroup("facebook");
const microsoft: SocialContainerGroup = {
  key: "microsoft",
  name: "Microsoft",
  icon: "briefcase",
  color: "blue",
};

function ownGroup(
  key: string,
  name: string,
  color: string,
  icon = "circle",
): SocialContainerGroup {
  return { key, name, icon, color };
}

type Entry =
  & Omit<
    CatalogService,
    "mobileUserAgent" | "width" | "keepAlive"
  >
  & Partial<Pick<CatalogService, "mobileUserAgent" | "width" | "keepAlive">>;

function entry(service: Entry): CatalogService {
  return Object.freeze({
    mobileUserAgent: false,
    width: 0,
    keepAlive: false,
    ...service,
  });
}

/** Chat apps first, then work tools, feeds and media. */
export const SERVICE_CATALOG: readonly CatalogService[] = Object.freeze([
  entry({
    key: "messenger",
    name: "Messenger",
    url: "https://www.facebook.com/messages/",
    group: facebook,
    // Its path tells it from Facebook (see catalogServiceForUrl).
    hosts: [
      "www.facebook.com",
      "facebook.com",
      "m.facebook.com",
      "www.messenger.com",
      "messenger.com",
    ],
    color: "#0866FF",
    keepAlive: true,
  }),
  entry({
    key: "zalo",
    name: "Zalo",
    url: "https://chat.zalo.me/",
    group: presetGroup("zalo"),
    hosts: ["chat.zalo.me"],
    color: "#0068FF",
    width: 520,
    keepAlive: true,
  }),
  entry({
    key: "whatsapp",
    name: "WhatsApp",
    url: "https://web.whatsapp.com/",
    group: presetGroup("whatsapp"),
    hosts: ["web.whatsapp.com"],
    color: "#25D366",
    width: 520,
    keepAlive: true,
  }),
  entry({
    key: "telegram",
    name: "Telegram",
    url: "https://web.telegram.org/a/",
    group: presetGroup("telegram"),
    hosts: ["web.telegram.org"],
    color: "#229ED9",
    keepAlive: true,
  }),
  entry({
    key: "discord",
    name: "Discord",
    url: "https://discord.com/app",
    group: ownGroup("discord", "Discord", "purple"),
    hosts: ["discord.com"],
    color: "#5865F2",
    keepAlive: true,
  }),
  entry({
    key: "instagram",
    name: "Instagram",
    url: "https://www.instagram.com/",
    group: ownGroup("instagram", "Instagram", "pink"),
    hosts: ["www.instagram.com", "instagram.com"],
    color: "#E1306C",
    mobileUserAgent: true,
  }),
  entry({
    key: "facebook",
    name: "Facebook",
    url: "https://www.facebook.com/",
    group: facebook,
    hosts: ["www.facebook.com", "facebook.com", "m.facebook.com"],
    color: "#1877F2",
    mobileUserAgent: true,
  }),
  entry({
    key: "slack",
    name: "Slack",
    url: "https://app.slack.com/client",
    group: presetGroup("slack"),
    hosts: ["app.slack.com"],
    color: "#4A154B",
    keepAlive: true,
  }),
  entry({
    key: "teams",
    name: "Microsoft Teams",
    url: "https://teams.microsoft.com/",
    group: microsoft,
    hosts: ["teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"],
    color: "#5059C9",
    keepAlive: true,
  }),
  entry({
    key: "gmail",
    name: "Gmail",
    url: "https://mail.google.com/mail/",
    group: google,
    hosts: ["mail.google.com"],
    color: "#EA4335",
    keepAlive: true,
  }),
  entry({
    key: "outlook",
    name: "Outlook",
    url: "https://outlook.live.com/mail/",
    group: microsoft,
    hosts: [
      "outlook.live.com",
      "outlook.office.com",
      "outlook.office365.com",
    ],
    color: "#0078D4",
  }),
  entry({
    key: "google-calendar",
    name: "Google Calendar",
    url: "https://calendar.google.com/calendar/",
    group: google,
    hosts: ["calendar.google.com"],
    color: "#1A73E8",
  }),
  entry({
    key: "google-drive",
    name: "Google Drive",
    url: "https://drive.google.com/drive/",
    group: google,
    hosts: ["drive.google.com"],
    color: "#34A853",
  }),
  entry({
    key: "notion",
    name: "Notion",
    url: "https://www.notion.so/",
    group: ownGroup("notion", "Notion", "toolbar", "briefcase"),
    hosts: ["www.notion.so", "notion.so", "www.notion.com", "notion.com"],
    color: "#191919",
  }),
  entry({
    key: "chatgpt",
    name: "ChatGPT",
    url: "https://chatgpt.com/",
    group: ownGroup("chatgpt", "ChatGPT", "green", "briefcase"),
    hosts: ["chatgpt.com", "chat.openai.com"],
    color: "#10A37F",
  }),
  entry({
    key: "x",
    name: "X",
    url: "https://x.com/home",
    group: ownGroup("x", "X", "toolbar"),
    hosts: ["x.com", "twitter.com", "mobile.twitter.com"],
    color: "#000000",
  }),
  entry({
    key: "linkedin",
    name: "LinkedIn",
    url: "https://www.linkedin.com/feed/",
    group: ownGroup("linkedin", "LinkedIn", "blue", "briefcase"),
    hosts: ["www.linkedin.com", "linkedin.com"],
    color: "#0A66C2",
  }),
  entry({
    key: "tiktok",
    name: "TikTok",
    url: "https://www.tiktok.com/",
    group: ownGroup("tiktok", "TikTok", "red"),
    hosts: ["www.tiktok.com", "tiktok.com"],
    color: "#111111",
  }),
  entry({
    key: "youtube-music",
    name: "YouTube Music",
    url: "https://music.youtube.com/",
    group: google,
    hosts: ["music.youtube.com"],
    color: "#FF0000",
    keepAlive: true,
  }),
]);

export function catalogService(key: string): CatalogService | undefined {
  return SERVICE_CATALOG.find((service) => service.key === key);
}

export function catalogPanelId(service: CatalogService): string {
  return `${SOCIAL_PANEL_ID_PREFIX}${service.key}`;
}

/** Each service's own URL path without its trailing slash ("" for "/"). */
let servicePaths: Map<CatalogService, string> | null = null;

function servicePath(service: CatalogService): string {
  servicePaths ??= new Map(
    SERVICE_CATALOG.map((s) => [s, new URL(s.url).pathname.replace(/\/$/, "")]),
  );
  return servicePaths.get(service) ?? "";
}

/**
 * The catalog service a URL opens. Services sharing a host (Messenger and
 * Facebook) are told apart by path: the one whose own URL path the URL is
 * at or below ("/messages", "/messages/t/1"), the longest such path
 * winning; else the first by host.
 */
export function catalogServiceForUrl(
  url: string | null | undefined,
): CatalogService | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url ?? "");
  } catch {
    return undefined;
  }
  const pathname = parsed.pathname;
  let best: CatalogService | undefined;
  let bestScore = -1;
  for (const service of SERVICE_CATALOG) {
    if (!service.hosts.includes(parsed.hostname)) continue;
    const path = servicePath(service);
    const under = pathname === path || pathname.startsWith(`${path}/`);
    // A match at "/" scores 1, so any host match (0) ranks below it.
    const score = under ? path.length + 1 : 0;
    if (score > bestScore) {
      best = service;
      bestScore = score;
    }
  }
  return best;
}

/** Keys of the catalog services some web panel on the rail already opens. */
export function addedCatalogKeys(panels: readonly Panel[]): Set<string> {
  const added = new Set<string>();
  for (const panel of panels) {
    if (panel.type !== "web") continue;
    const service = catalogServiceForUrl(panel.url);
    if (service) added.add(service.key);
  }
  return added;
}

/** The web panel a catalog tile adds; `userContextId` null: no container. */
export function catalogPanel(
  service: CatalogService,
  userContextId: number | null,
): Panel {
  return {
    id: catalogPanelId(service),
    type: "web",
    url: service.url,
    width: service.width,
    keepAlive: service.keepAlive,
    icon: undefined,
    userContextId: userContextId ?? 0,
    zoomLevel: undefined,
    userAgent: service.mobileUserAgent,
    extensionId: undefined,
  };
}

/** Letter for the tile: "Google Drive" -> "D", "Zalo" -> "Z". */
export function serviceMonogram(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return (words[words.length - 1]?.[0] ?? "?").toUpperCase();
}

/**
 * Arrow-key movement through the catalog grid: the tile index to focus, or
 * null for keys the grid does not handle. Moves stop at the edges.
 */
export function catalogGridMove(
  index: number,
  key: string,
  count: number,
  columns: number,
): number | null {
  const last = count - 1;
  switch (key) {
    case "ArrowRight":
      return Math.min(index + 1, last);
    case "ArrowLeft":
      return Math.max(index - 1, 0);
    case "ArrowDown":
      return Math.floor(index / columns) === Math.floor(last / columns)
        ? index
        : Math.min(index + columns, last);
    case "ArrowUp":
      return index - columns >= 0 ? index - columns : index;
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}
