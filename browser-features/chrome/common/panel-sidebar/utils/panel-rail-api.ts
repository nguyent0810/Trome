/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * A small window-level API over the social rail for other features and for
 * actors serving pages (New Tab reads unread counts and opens apps here):
 *
 *   window.floorpPanelSidebarSnapshot(): PanelRailEntry[]
 *   window.floorpPanelSidebarOpen(panelId): boolean
 *   window.floorpPanelSidebarToggleNth(n): boolean    (Alt+1...9)
 *   window.floorpPanelSidebarToggleFocusMode(): void
 *   window.floorpPanelSidebarFocusKey(): void    (Alt+M: end focus mode, or
 *     pick 25/45/90 minutes)
 *   window.floorpPanelSidebarStartFocus(minutes): void
 *   window.floorpPanelSidebarStopFocus(): void
 *   window.floorpPanelSidebarIsFocusMode(): boolean
 *   window.floorpPanelSidebarOpenInbox(): void            (Inbox, "Hộp Tin")
 *   window.floorpPanelSidebarToggleInbox(): boolean       (Alt+0)
 *   window.floorpPanelSidebarJumpToLatestUnread(): boolean (Alt+U)
 *   window.floorpPanelSidebarMuteApp(panelId, "hour"|"morning"|"forever"): boolean
 *   window.floorpPanelSidebarUnmuteApp(panelId): boolean
 *   window.floorpPanelSidebarAddAccount(panelId): boolean  (second account)
 *   window.floorpPanelSidebarShowCatalog(): void           (the "+" catalog)
 *   window.floorpPanelSidebarSleepAll(): number   (only when given `unload`)
 *   window.floorpPanelSidebarSleepAllChats(): number   (same, kept apps too;
 *     callers confirm first: chat apps send no notifications while asleep)
 *   window.floorpPanelSidebarPopOut(panelId): Promise<boolean>
 *     ("Tách ra cửa sổ nổi": the web app in a small always-on-top window, in
 *     its container; false for unknown or non-web panels)
 *   window.floorpPanelSidebarAppDetails(): PanelRailAppDetails[]
 *     (every count, focus mode or not, with mute, pop-out and selection)
 *   window.floorpPanelSidebarContentBrowser(panelId): XULBrowserElement | null
 *     (the page's browser while the web panel is loaded)
 *   window.floorpPanelSidebarLoad(panelId): boolean   (load out of view,
 *     without showing it; only when given `loadPanel`)
 *   window.floorpPanelSidebarSleep(panelId): boolean   (unload one web app,
 *     kept or shown ones too; false when it is not loaded)
 *
 * Whenever an app's unread count or dot changes, the observer topic
 * "trome-unread-changed" fires with JSON data {id, unreadCount, unreadDot}
 * (raw counts: focus mode does not hide them). A panel going to sleep is not
 * a change.
 *
 * In focus mode the snapshot reports no unread counts for apps not allowed
 * through, as the rail does.
 */

import { createEffect, on, onCleanup } from "solid-js";
import { panelSidebarData, selectedPanelId } from "../data/data.ts";
import { panelLiveState, panelLiveStates } from "./panel-live-state.ts";
import { addAccountPanel } from "./social-containers.ts";
import {
  appMutedUntil,
  isFocusMode,
  muteApp,
  startFocusFor,
  stopFocusMode,
  toggleFocusMode,
  unmuteApp,
} from "./focus-mode-state.ts";
import { mayUnloadInBackground } from "./panel-lifecycle.ts";
import { showServiceCatalog } from "../components/service-catalog.tsx";
import { openFocusPicker } from "../components/focus-mode-button.tsx";
import { panelRailSnapshot, rawRailSnapshot } from "./rail-snapshot.ts";
import { latestUnreadPanelId, openInbox, toggleInbox } from "./inbox-state.ts";
import { isPanelPoppedOut } from "./popped-out-state.ts";
import { getWebPanelContentBrowser } from "./web-panel-browser.ts";
import { NO_UNREAD, sameUnread } from "./unread-badge.ts";
import type {
  MuteDuration,
  Panel,
  PanelRailAppDetails,
  PanelRailEntry,
  PanelUnreadChange,
  WebPanelLiveState,
} from "./type.ts";

export { panelRailSnapshot, toRailEntry } from "./rail-snapshot.ts";

/** Id of the n-th web panel on the rail (1-based), as Alt+n counts them. */
export function nthWebPanelId(
  panels: readonly Panel[],
  n: number,
): string | null {
  if (!Number.isInteger(n) || n < 1) return null;
  return panels.filter((panel) => panel.type === "web")[n - 1]?.id ?? null;
}

/**
 * Loaded panels "Sleep all apps" unloads: hidden, web, not kept running.
 * With `includeKept` ("also chat apps") kept panels sleep as well.
 */
export function panelsToSleep(
  panels: readonly Panel[],
  selectedId: string | null,
  isLoaded: (panelId: string) => boolean,
  options: { includeKept?: boolean } = {},
): string[] {
  return panels
    .filter((panel) =>
      mayUnloadInBackground(
        options.includeKept ? { ...panel, keepAlive: false } : panel,
        selectedId,
      ) && isLoaded(panel.id)
    )
    .map((panel) => panel.id);
}

/** Observer topic of unread changes (see the module comment). */
export const UNREAD_CHANGED_TOPIC = "trome-unread-changed";

/**
 * Apps whose unread count or dot differs between two live-state maps. An
 * app missing from `next` went to sleep: not reported. An app new in `next`
 * is reported only when it has something unread.
 */
export function unreadChanges(
  previous: ReadonlyMap<string, WebPanelLiveState>,
  next: ReadonlyMap<string, WebPanelLiveState>,
): PanelUnreadChange[] {
  const changes: PanelUnreadChange[] = [];
  for (const [id, state] of next) {
    const before = previous.get(id)?.unread ?? NO_UNREAD;
    if (sameUnread(before, state.unread)) continue;
    changes.push({
      id,
      unreadCount: state.unread.count,
      unreadDot: state.unread.dot,
    });
  }
  return changes;
}

const MUTE_DURATIONS: readonly MuteDuration[] = ["hour", "morning", "forever"];

type RailApiWindow = Window & {
  floorpPanelSidebarSnapshot?: () => PanelRailEntry[];
  floorpPanelSidebarOpen?: (panelId: string) => boolean;
  floorpPanelSidebarToggleNth?: (n: number) => boolean;
  floorpPanelSidebarToggleFocusMode?: () => void;
  floorpPanelSidebarFocusKey?: () => void;
  floorpPanelSidebarStartFocus?: (minutes: number) => void;
  floorpPanelSidebarStopFocus?: () => void;
  floorpPanelSidebarIsFocusMode?: () => boolean;
  floorpPanelSidebarOpenInbox?: () => void;
  floorpPanelSidebarToggleInbox?: () => boolean;
  floorpPanelSidebarJumpToLatestUnread?: () => boolean;
  floorpPanelSidebarMuteApp?: (panelId: string, duration: string) => boolean;
  floorpPanelSidebarUnmuteApp?: (panelId: string) => boolean;
  floorpPanelSidebarAddAccount?: (panelId: string) => boolean;
  floorpPanelSidebarShowCatalog?: () => void;
  floorpPanelSidebarSleepAll?: () => number;
  floorpPanelSidebarSleepAllChats?: () => number;
  floorpPanelSidebarPopOut?: (panelId: string) => Promise<boolean>;
  floorpPanelSidebarAppDetails?: () => PanelRailAppDetails[];
  floorpPanelSidebarContentBrowser?: (
    panelId: string,
  ) => XULBrowserElement | null;
  floorpPanelSidebarLoad?: (panelId: string) => boolean;
  floorpPanelSidebarSleep?: (panelId: string) => boolean;
};

const API_KEYS = [
  "floorpPanelSidebarSnapshot",
  "floorpPanelSidebarOpen",
  "floorpPanelSidebarToggleNth",
  "floorpPanelSidebarToggleFocusMode",
  "floorpPanelSidebarFocusKey",
  "floorpPanelSidebarStartFocus",
  "floorpPanelSidebarStopFocus",
  "floorpPanelSidebarIsFocusMode",
  "floorpPanelSidebarOpenInbox",
  "floorpPanelSidebarToggleInbox",
  "floorpPanelSidebarJumpToLatestUnread",
  "floorpPanelSidebarMuteApp",
  "floorpPanelSidebarUnmuteApp",
  "floorpPanelSidebarAddAccount",
  "floorpPanelSidebarShowCatalog",
  "floorpPanelSidebarSleepAll",
  "floorpPanelSidebarSleepAllChats",
  "floorpPanelSidebarPopOut",
  "floorpPanelSidebarAppDetails",
  "floorpPanelSidebarContentBrowser",
  "floorpPanelSidebarLoad",
  "floorpPanelSidebarSleep",
] as const satisfies readonly (keyof RailApiWindow)[];

/**
 * Publish the API on this window until the owning root is disposed.
 * `unloadPanel` removes a hidden panel's browser; without it there is no
 * "sleep all". `popOutPanel` opens a web app in a floating window; without
 * it there is no pop-out. `loadPanel` loads a panel out of view; without it
 * there is no background load.
 */
export function installPanelRailApi(
  openPanel: (panelId: string) => void,
  togglePanel: (panelId: string) => void,
  unloadPanel?: (panelId: string) => void,
  popOutPanel?: (panelId: string) => Promise<unknown>,
  loadPanel?: (panelId: string) => void,
): void {
  const win = window as RailApiWindow;
  const isWebPanel = (panelId: string) =>
    panelSidebarData().some((panel) =>
      panel.id === panelId && panel.type === "web"
    );
  win.floorpPanelSidebarSnapshot = panelRailSnapshot;
  win.floorpPanelSidebarOpen = (panelId: string) => {
    if (!panelSidebarData().some((panel) => panel.id === panelId)) {
      return false;
    }
    openPanel(panelId);
    return true;
  };
  win.floorpPanelSidebarToggleNth = (n: number) => {
    const panelId = nthWebPanelId(panelSidebarData(), n);
    if (!panelId) {
      return false;
    }
    togglePanel(panelId);
    return true;
  };
  win.floorpPanelSidebarToggleFocusMode = toggleFocusMode;
  win.floorpPanelSidebarFocusKey = () => {
    if (isFocusMode()) stopFocusMode();
    else if (!openFocusPicker()) toggleFocusMode();
  };
  win.floorpPanelSidebarStartFocus = startFocusFor;
  win.floorpPanelSidebarStopFocus = stopFocusMode;
  win.floorpPanelSidebarIsFocusMode = isFocusMode;
  win.floorpPanelSidebarOpenInbox = () => openInbox();
  win.floorpPanelSidebarToggleInbox = () => {
    toggleInbox();
    return true;
  };
  win.floorpPanelSidebarJumpToLatestUnread = () => {
    const panelId = latestUnreadPanelId();
    if (!panelId) return false;
    openPanel(panelId);
    return true;
  };
  win.floorpPanelSidebarMuteApp = (panelId: string, duration: string) => {
    const known = MUTE_DURATIONS.find((d) => d === duration);
    if (!known || !isWebPanel(panelId)) return false;
    muteApp(panelId, known);
    return true;
  };
  win.floorpPanelSidebarUnmuteApp = (panelId: string) => {
    if (!isWebPanel(panelId)) return false;
    unmuteApp(panelId);
    return true;
  };
  win.floorpPanelSidebarAddAccount = (panelId: string) => {
    const panel = panelSidebarData().find((p: Panel) => p.id === panelId);
    const added = panel ? addAccountPanel(panel) : null;
    if (!added) {
      return false;
    }
    openPanel(added.id);
    return true;
  };
  win.floorpPanelSidebarShowCatalog = () =>
    showServiceCatalog(document?.getElementById("panel-sidebar-add") ?? null);
  if (unloadPanel) {
    const sleep = (includeKept: boolean) => {
      const ids = panelsToSleep(
        panelSidebarData(),
        selectedPanelId(),
        (id) => panelLiveState(id) !== null,
        { includeKept },
      );
      for (const id of ids) unloadPanel(id);
      return ids.length;
    };
    win.floorpPanelSidebarSleepAll = () => sleep(false);
    win.floorpPanelSidebarSleepAllChats = () => sleep(true);
  }
  if (popOutPanel) {
    win.floorpPanelSidebarPopOut = async (panelId: string) => {
      if (!isWebPanel(panelId)) return false;
      try {
        return !!(await popOutPanel(panelId));
      } catch (error) {
        console.error("[PanelRailApi] Pop-out failed:", error);
        return false;
      }
    };
  }
  win.floorpPanelSidebarAppDetails = () => {
    const selected = selectedPanelId();
    return rawRailSnapshot().map((entry) => {
      const mutedUntil = appMutedUntil(entry.id);
      return {
        ...entry,
        muted: mutedUntil !== undefined,
        mutedUntil: mutedUntil ?? null,
        poppedOut: isPanelPoppedOut(entry.id),
        selected: entry.id === selected,
      };
    });
  };
  win.floorpPanelSidebarContentBrowser = (panelId: string) =>
    isWebPanel(panelId)
      ? (getWebPanelContentBrowser(panelId, win) as XULBrowserElement | null)
      : null;
  if (loadPanel) {
    win.floorpPanelSidebarLoad = (panelId: string) => {
      if (!isWebPanel(panelId)) return false;
      loadPanel(panelId);
      return true;
    };
  }
  if (unloadPanel) {
    win.floorpPanelSidebarSleep = (panelId: string) => {
      const loaded = !!document?.getElementById(`sidebar-panel-${panelId}`);
      if (!isWebPanel(panelId) || !loaded) {
        return false;
      }
      // The shown app closes first, as clicking its rail button does.
      if (selectedPanelId() === panelId) togglePanel(panelId);
      unloadPanel(panelId);
      return true;
    };
  }
  createEffect(
    on(panelLiveStates, (next, previous) => {
      if (!previous) return;
      for (const change of unreadChanges(previous, next)) {
        try {
          Services.obs.notifyObservers(
            null as unknown as nsISupports,
            UNREAD_CHANGED_TOPIC,
            JSON.stringify(change),
          );
        } catch (error) {
          console.error("[PanelRailApi] Unread notification failed:", error);
        }
      }
    }),
  );
  onCleanup(() => {
    for (const key of API_KEYS) delete win[key];
  });
}
