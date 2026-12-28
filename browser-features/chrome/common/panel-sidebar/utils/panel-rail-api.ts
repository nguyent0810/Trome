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
 *
 * In focus mode the snapshot reports no unread counts, as the rail does.
 */

import { onCleanup } from "solid-js";
import { panelSidebarData } from "../data/data.ts";
import { panelLiveState } from "./panel-live-state.ts";
import { containerLabel } from "./social-containers.ts";
import { isFocusMode, toggleFocusMode } from "./focus-mode-state.ts";
import type { Panel, PanelRailEntry, WebPanelLiveState } from "./type.ts";

export function toRailEntry(
  panel: Panel,
  live: WebPanelLiveState | null,
  container: string,
  focusMode = false,
): PanelRailEntry {
  const showUnread = !focusMode;
  return {
    id: panel.id,
    url: panel.url ?? "",
    title: live?.title ?? "",
    container,
    loaded: live !== null,
    keepAlive: panel.keepAlive === true,
    unreadCount: showUnread ? live?.unread.count ?? 0 : 0,
    unreadDot: showUnread ? live?.unread.dot ?? false : false,
  };
}

/** Id of the n-th web panel on the rail (1-based), as Alt+n counts them. */
export function nthWebPanelId(
  panels: readonly Panel[],
  n: number,
): string | null {
  if (!Number.isInteger(n) || n < 1) return null;
  return panels.filter((panel) => panel.type === "web")[n - 1]?.id ?? null;
}

export function panelRailSnapshot(): PanelRailEntry[] {
  const focus = isFocusMode();
  return panelSidebarData()
    .filter((panel) => panel.type === "web")
    .map((panel) => {
      const id = panel.userContextId ?? 0;
      return toRailEntry(
        panel,
        panelLiveState(panel.id),
        id !== 0 ? containerLabel(id) : "",
        focus,
      );
    });
}

type RailApiWindow = Window & {
  floorpPanelSidebarSnapshot?: () => PanelRailEntry[];
  floorpPanelSidebarOpen?: (panelId: string) => boolean;
  floorpPanelSidebarToggleNth?: (n: number) => boolean;
  floorpPanelSidebarToggleFocusMode?: () => void;
};

/** Publish the API on this window until the owning root is disposed. */
export function installPanelRailApi(
  openPanel: (panelId: string) => void,
  togglePanel: (panelId: string) => void,
): void {
  const win = window as RailApiWindow;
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
  onCleanup(() => {
    delete win.floorpPanelSidebarSnapshot;
    delete win.floorpPanelSidebarOpen;
    delete win.floorpPanelSidebarToggleNth;
    delete win.floorpPanelSidebarToggleFocusMode;
  });
}
