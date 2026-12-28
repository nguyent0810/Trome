// SPDX-License-Identifier: MPL-2.0

/**
 * One web app on the browser's right-hand social rail, as the NRStartPage
 * actor reports it. Mirrors `PanelRailEntry` of the panel sidebar (kept as a
 * copy so this page does not import chrome code), plus an optional icon.
 */
export type SocialAppEntry = {
  id: string;
  url: string;
  /** Page title while loaded, else "". */
  title: string;
  /** Container name, "" without one. */
  container: string;
  loaded: boolean;
  keepAlive: boolean;
  unreadCount: number;
  unreadDot: boolean;
  /** data: URL of the favicon from Places, only when icons were requested. */
  icon?: string;
};

export type SocialAppsReply = {
  /** False when the browser window does not expose the social rail API. */
  available: boolean;
  apps: SocialAppEntry[];
};

/** What one tile on Trome Home shows. */
export type SocialAppTile = {
  id: string;
  name: string;
  /** Container name shown under the app name, "" without one. */
  container: string;
  /** data:/chrome: icon URL, or "" to draw a letter avatar. */
  icon: string;
  /** Count badge text ("3", "99+"), or null without a counted unread. */
  badge: string | null;
  /** Raw count, for labels ("over 99" rather than the badge's "99+"). */
  unreadCount: number;
  /** Unread without a number (e.g. Slack's "*" prefix). */
  dot: boolean;
};

/** What the Trome Home section renders. */
export type SocialAppsView = {
  /** False until the first answer, and when the rail API is missing. */
  available: boolean;
  tiles: SocialAppTile[];
  total: number;
};
