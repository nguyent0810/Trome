/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import * as t from "io-ts";

/* io-ts codecs */
export const zPanel = t.intersection([
  t.type({
    id: t.string,
    type: t.union([
      t.literal("web"),
      t.literal("static"),
      t.literal("extension"),
    ]),
    width: t.number,
    url: t.union([t.string, t.null, t.undefined]),
    icon: t.union([t.string, t.null, t.undefined]),
    userContextId: t.union([t.number, t.null, t.undefined]),
    zoomLevel: t.union([t.number, t.null, t.undefined]),
    userAgent: t.union([t.boolean, t.null, t.undefined]),
    extensionId: t.union([t.string, t.null, t.undefined]),
  }),
  t.partial({
    /** Never unloaded in the background, and loaded at startup once used. */
    keepAlive: t.boolean,
    /**
     * Its service worker notifies with no page open, so the app sleeps
     * early when hidden (see push-wake.ts). Unset: decided by its address.
     */
    pushWake: t.boolean,
  }),
]);

export const zPanels = t.array(zPanel);

export const zWindowPanelSidebarState = t.type({
  panels: zPanels,
  currentPanelId: t.union([t.string, t.null, t.undefined]),
});

export const zPanelSidebarConfig = t.intersection([
  t.type({
    globalWidth: t.number,
    autoUnload: t.boolean,
    position_start: t.boolean,
    displayed: t.boolean,
    webExtensionRunningEnabled: t.boolean,
  }),
  t.partial({
    overlay: t.boolean,
    openOnHover: t.boolean,
    floatingWidth: t.number,
    floatingHeight: t.number,
    floatingPositionLeft: t.number,
    floatingPositionTop: t.number,
    /** Unload hidden panels after this many minutes; 0 keeps them. */
    idleUnloadMinutes: t.number,
  }),
]);

export const zPanelSidebarData = t.type({
  data: zPanels,
});

/* Export as types */
export type Panel = t.TypeOf<typeof zPanel>;
export type Panels = t.TypeOf<typeof zPanels>;
export type WindowPanelSidebarState = t.TypeOf<typeof zWindowPanelSidebarState>;
export type PanelSidebarConfig = t.TypeOf<typeof zPanelSidebarConfig>;
export type PanelSidebarData = t.TypeOf<typeof zPanelSidebarData>;

export type Sidebar = {
  title: string;
  extensionId: string;
  url: string;
  menuId: string;
  keyId: string;
  menuL10nId: string;
  revampL10nId: string;
  iconUrl: string;
  disabled: boolean;
};

export type MapSidebars = [string, Sidebar][];

/** Container shared by the social preset panels of one login. */
export type SocialContainerGroup = {
  key: string;
  name: string;
  icon: string;
  color: string;
};

/** A web app of the social preset. */
export type SocialService = {
  /** Panel id is `social-<key>`. */
  key: string;
  url: string;
  group: SocialContainerGroup["key"];
  /** Mobile pages fit the narrow sidebar better for some services. */
  mobileUserAgent: boolean;
  /** Panel width in px, or 0 for the sidebar's global width. */
  width: number;
  /** Chat apps keep running to deliver messages. */
  keepAlive: boolean;
};

/** Unread messages a web panel's page reports through its title. */
export type UnreadState = {
  count: number;
  /** Activity without a number (Slack's "*" prefix). */
  dot: boolean;
};

/** What an app button's accessible name says (see app-button-label.ts). */
export type AppButtonLabelState = {
  /** Page title or address, with the container name. */
  name: string;
  /** The badge's state; null while Focus hides the badge. */
  unread: UnreadState | null;
  /** A web app that is not loaded gets no messages. */
  sleeping: boolean;
  /** Undefined: not muted; null: muted until unmuted; else epoch ms. */
  mutedUntil: number | null | undefined;
};

/**
 * What changes which apps run in a floating window (see popped-out.ts):
 * one pops out, a pop-out fails, or a window closed (`panelId`: the app
 * its root records, null for any other window).
 */
export type PoppedOutEvent =
  | { kind: "out"; panelId: string }
  | { kind: "in"; panelId: string }
  | { kind: "closed"; panelId: string | null };

/** What `floorpPanelSidebarPopOut` did (see panel-pop-out.ts). */
export type PanelPopOutResult = {
  /** "mini-window": Gecko's Mini Window; "popup": a small always-on-top window. */
  kind: "mini-window" | "popup";
  window: Window;
};

/** What the rail shows for a loaded web panel. */
export type WebPanelLiveState = {
  unread: UnreadState;
  title: string;
};

export type StaticPanelTranslate = (
  key: string,
  options: { defaultValue: string },
) => string;

/**
 * One web panel of the social rail, as pages such as New Tab see it through
 * the window's `floorpPanelSidebarSnapshot()`.
 */
export type PanelRailEntry = {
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
};

/** A rail entry with its quiet and window state (for the local OS API). */
export type PanelRailAppDetails = PanelRailEntry & {
  /** Muted by the user (not by focus mode). */
  muted: boolean;
  /** When the mute ends (epoch ms); null until unmuted, or not muted. */
  mutedUntil: number | null;
  poppedOut: boolean;
  /** Shown in the sidebar now. */
  selected: boolean;
  /** Held awake for the OS API (see held-panels.ts). */
  held: boolean;
};

/**
 * One app's unread count or dot changed. Sent as JSON with the observer
 * topic "trome-unread-changed" (raw counts: focus mode does not hide them).
 */
export type PanelUnreadChange = {
  id: string;
  unreadCount: number;
  unreadDot: boolean;
};

/** Weekly hours during which focus mode turns on by itself. */
export type FocusSchedule = {
  enabled: boolean;
  /** 0 = Sunday ... 6 = Saturday, the day a range starts on. */
  days: number[];
  /** Minutes after midnight; `end < start` runs overnight. */
  start: number;
  end: number;
};

/** The user's toggle: wins over the schedule until `until` (epoch ms). */
export type FocusOverride = {
  active: boolean;
  /** null lasts until the user toggles again. */
  until: number | null;
};

/** A popular web app the "Add panel" catalog adds in one click. */
export type CatalogService = {
  key: string;
  name: string;
  url: string;
  /** Container group: services sharing a login share one container. */
  group: SocialContainerGroup;
  /** Hosts that mean "this service is already on the rail". */
  hosts: string[];
  /** Brand colour of the tile's monogram. */
  color: string;
  mobileUserAgent: boolean;
  /** Panel width in px, or 0 for the sidebar's global width. */
  width: number;
  keepAlive: boolean;
};

/** Apps muted for a while: panel id -> end (epoch ms), null until unmuted. */
export type AppMutes = Readonly<Record<string, number | null>>;

/** "1 giờ", "tới sáng mai", "tới khi bật lại". */
export type MuteDuration = "hour" | "morning" | "forever";

/** An app that got messages during a focus session. */
export type FocusPendingApp = {
  id: string;
  /** Rise of its unread count. */
  added: number;
  /** New activity without a number. */
  dot: boolean;
};

/** When each app last got unread messages and when it went to sleep. */
export type InboxActivity = {
  /** Panel id -> epoch ms its unread count last rose. */
  unreadAt: ReadonlyMap<string, number>;
  /** Panel id -> epoch ms it was unloaded. */
  sleptAt: ReadonlyMap<string, number>;
};

/** One line of the Inbox. */
export type InboxRow = {
  id: string;
  /** The app's address, for its icon. */
  url: string;
  /** "Zalo". */
  name: string;
  /** Container name, "" without one. */
  account: string;
  count: number;
  dot: boolean;
  /** Unloaded: its unread is unknown until it is opened. */
  asleep: boolean;
  /** When its unread arrived, or when it fell asleep; null if unknown. */
  since: number | null;
  /** Muted until (epoch ms, null: until unmuted); undefined: not muted. */
  mutedUntil: number | null | undefined;
  /** n of its Alt+n key, null past the ninth app. */
  n: number | null;
};

/** What Peek needs to show a link a web panel opened. */
export type PanelPeekRequest = {
  /** The panel's container, so the right account is used. */
  userContextId: number;
  triggeringPrincipal: unknown;
  /** The browser whose page opened the link. */
  openerBrowser: unknown;
};

/** The part of Peek's `window.gTromePeek` a web panel uses. */
export type PanelPeekApi = {
  openPeek(
    url: string,
    opts?: {
      userContextId?: number;
      triggeringPrincipal?: unknown;
      sourceLabel?: string;
    },
  ): boolean;
  isPeekOpen?(): boolean;
};

/** The members of nsIBrowserDOMWindow a web panel window wraps. */
export type BrowserDOMWindowLike = {
  QueryInterface?: unknown;
  createContentWindow(...args: unknown[]): unknown;
  openURI(...args: unknown[]): unknown;
  createContentWindowInFrame(
    uri: { spec: string } | null,
    params: {
      openerOriginAttributes?: { userContextId?: number } | null;
      openWindowInfo?: { forceNoOpener?: boolean } | null;
      triggeringPrincipal?: unknown;
      openerBrowser?: unknown;
    } | null,
    where: number,
    flags: number,
    name: string,
  ): unknown;
  openURIInFrame(
    uri: { spec: string } | null,
    params: {
      openerOriginAttributes?: { userContextId?: number } | null;
      openWindowInfo?: { forceNoOpener?: boolean } | null;
      triggeringPrincipal?: unknown;
      openerBrowser?: unknown;
    } | null,
    where: number,
    flags: number,
    name: string,
  ): unknown;
  canClose(): boolean;
  readonly tabCount: number;
};
