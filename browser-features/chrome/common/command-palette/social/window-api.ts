// SPDX-License-Identifier: MPL-2.0

/**
 * Binds the pure sidebar-app logic to a browser window: the rail API the
 * panel sidebar publishes (see panel-sidebar/utils/panel-rail-api.ts) and the
 * palette's i18n strings.
 */

import i18next from "i18next";
import type { PanelRailEntry } from "../../panel-sidebar/utils/type.ts";
import type { PaletteCommand, SocialRailApi, SocialStrings } from "../types.ts";
import { buildAppCommands, buildSocialActions } from "./social-apps.ts";

type RailWindow = Window & {
  floorpPanelSidebarSnapshot?: () => PanelRailEntry[];
  floorpPanelSidebarOpen?: (panelId: string) => boolean;
  floorpPanelSidebarToggleFocusMode?: () => void;
  floorpPanelSidebarAddAccount?: (panelId: string) => boolean;
  floorpPanelSidebarShowCatalog?: () => void;
  floorpPanelSidebarSleepAll?: () => number;
  floorpPanelSidebarSleepAllChats?: () => number;
  floorpPanelSidebarOpenInbox?: () => void;
  floorpPanelSidebarJumpToLatestUnread?: () => boolean;
  floorpPanelSidebarIsFocusMode?: () => boolean;
  floorpPanelSidebarStartFocus?: (minutes: number) => void;
  floorpPanelSidebarStopFocus?: () => void;
  floorpPanelSidebarMuteApp?: (panelId: string, duration: string) => boolean;
  floorpPanelSidebarUnmuteApp?: (panelId: string) => boolean;
};

/** The rail of this window, or null where it is off (or not yet loaded). */
export function socialRailApiOf(win: Window | undefined): SocialRailApi | null {
  const rail = win as RailWindow | undefined;
  const snapshot = rail?.floorpPanelSidebarSnapshot;
  const open = rail?.floorpPanelSidebarOpen;
  if (!rail || !snapshot || !open) return null;
  return {
    snapshot: () => snapshot(),
    open: (panelId) => open(panelId),
    toggleFocusMode: rail.floorpPanelSidebarToggleFocusMode,
    addAccount: rail.floorpPanelSidebarAddAccount,
    showCatalog: rail.floorpPanelSidebarShowCatalog,
    sleepAll: rail.floorpPanelSidebarSleepAll,
    sleepAllChats: rail.floorpPanelSidebarSleepAllChats,
    openInbox: rail.floorpPanelSidebarOpenInbox,
    jumpToLatestUnread: rail.floorpPanelSidebarJumpToLatestUnread,
    isFocusMode: rail.floorpPanelSidebarIsFocusMode,
    startFocus: rail.floorpPanelSidebarStartFocus,
    stopFocus: rail.floorpPanelSidebarStopFocus,
    muteApp: rail.floorpPanelSidebarMuteApp,
    unmuteApp: rail.floorpPanelSidebarUnmuteApp,
  };
}

const t = (key: string, defaultValue: string, options = {}): string =>
  i18next.t(`commandPalette.social.${key}`, { defaultValue, ...options });

export function socialStrings(): SocialStrings {
  return {
    appDescription: (account, asleep) =>
      asleep ? t("appAsleep", "{{account}} · asleep", { account }) : account,
    jumpToUnread: t("jumpToUnread", "Jump to Unread Messages"),
    jumpToUnreadTarget: (name, count) =>
      count > 0
        ? t("jumpToUnreadTarget", "{{name}} · {{count}} unread", {
          name,
          count,
        })
        : t("jumpToUnreadTargetDot", "{{name}} · new activity", { name }),
    noUnread: t("noUnread", "No unread messages"),
    toggleFocus: t("toggleFocus", "Toggle Focus Mode"),
    toggleFocusDescription: t(
      "toggleFocusDescription",
      "Hide unread badges and mute sidebar apps",
    ),
    addAccount: t("addAccount", "Add an Account for…"),
    addAccountDescription: t(
      "addAccountDescription",
      "Sign in to another account of a sidebar app",
    ),
    addAccountStepLabel: t("addAccountStepLabel", "Choose an app"),
    addAccountStepPlaceholder: t(
      "addAccountStepPlaceholder",
      "Choose the app to add an account for...",
    ),
    openCatalog: t("openCatalog", "Open App Catalog"),
    openCatalogDescription: t(
      "openCatalogDescription",
      "Add Zalo, Messenger, Gmail and other apps to the sidebar",
    ),
    sleepAll: t("sleepAll", "Put All Apps to Sleep"),
    sleepAllDescription: t(
      "sleepAllDescription",
      "Unload hidden sidebar apps that are not kept running, to free memory",
    ),
    sleepChats: t("sleepChats", "Put All Apps to Sleep, Chat Apps Too"),
    sleepChatsDescription: t(
      "sleepChatsDescription",
      "Also unload chat apps; they send no notifications until you open them",
    ),
    sleepChatsConfirmLabel: t(
      "sleepChatsConfirmLabel",
      "Put chat apps to sleep too?",
    ),
    sleepChatsConfirmPlaceholder: t(
      "sleepChatsConfirmPlaceholder",
      "Chat apps send no notifications until you open them again",
    ),
    sleepChatsConfirmYes: t("sleepChatsConfirmYes", "Put them to sleep"),
    sleepChatsConfirmNo: t("sleepChatsConfirmNo", "Cancel"),
    inbox: {
      openInbox: t("openInbox", "Open the Inbox"),
      openInboxDescription: t(
        "openInboxDescription",
        "Every sidebar app waiting for you, newest first",
      ),
      jumpLatest: t("jumpLatest", "Jump to the Latest Unread Message"),
      jumpLatestDescription: t(
        "jumpLatestDescription",
        "Open the app that got a message last",
      ),
      focusFor: (minutes) =>
        t("focusFor", "Focus for {{minutes}} Minutes", { minutes }),
      focusForDescription: t(
        "focusForDescription",
        "Hide unread badges and mute sidebar apps until then",
      ),
      endFocus: t("endFocus", "End Focus"),
      endFocusDescription: t(
        "endFocusDescription",
        "Show unread badges and sound again",
      ),
      muteApp: t("muteApp", "Silence an App…"),
      muteAppDescription: t(
        "muteAppDescription",
        "Silence one sidebar app for an hour, until morning or until unmuted",
      ),
      muteStepApp: t("muteStepApp", "Choose an app"),
      muteStepAppPlaceholder: t(
        "muteStepAppPlaceholder",
        "Choose the app to mute...",
      ),
      muteStepDuration: t("muteStepDuration", "For how long"),
      muteStepDurationPlaceholder: t(
        "muteStepDurationPlaceholder",
        "Choose how long to mute it...",
      ),
      muteHour: t("muteHour", "For 1 hour"),
      // Before 7:00 the mute ends this morning, not tomorrow.
      muteMorning: new Date().getHours() < 7
        ? t("muteThisMorning", "Until 7:00 this morning")
        : t("muteMorning", "Until tomorrow morning (7:00)"),
      muteForever: t("muteForever", "Until I unmute it"),
      unmute: t("unmute", "Unmute"),
    },
  };
}

export interface SocialCommands {
  apps: PaletteCommand[];
  actions: PaletteCommand[];
}

/** Sidebar apps and social actions of this window; empty without a rail. */
export function getSocialCommands(win: Window | undefined): SocialCommands {
  const api = socialRailApiOf(win);
  if (!api) return { apps: [], actions: [] };
  try {
    const strings = socialStrings();
    return {
      apps: buildAppCommands(api.snapshot(), (id) => api.open(id), strings),
      actions: buildSocialActions(api, strings),
    };
  } catch (e) {
    console.error("[command-palette] Failed to list sidebar apps", e);
    return { apps: [], actions: [] };
  }
}
