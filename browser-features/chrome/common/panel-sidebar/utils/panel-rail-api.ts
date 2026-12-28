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
 */

import { onCleanup } from "solid-js";
import { panelSidebarData } from "../data/data.ts";
import { panelLiveState } from "./panel-live-state.ts";
import { containerLabel } from "./social-containers.ts";
import type { Panel, PanelRailEntry, WebPanelLiveState } from "./type.ts";

export function toRailEntry(
  panel: Panel,
  live: WebPanelLiveState | null,
  container: string,
): PanelRailEntry {
  return {
    id: panel.id,
    url: panel.url ?? "",
    title: live?.title ?? "",
    container,
    loaded: live !== null,
    keepAlive: panel.keepAlive === true,
    unreadCount: live?.unread.count ?? 0,
    unreadDot: live?.unread.dot ?? false,
  };
}

export function panelRailSnapshot(): PanelRailEntry[] {
  return panelSidebarData()
    .filter((panel) => panel.type === "web")
    .map((panel) => {
      const id = panel.userContextId ?? 0;
      return toRailEntry(
        panel,
        panelLiveState(panel.id),
        id !== 0 ? containerLabel(id) : "",
      );
    });
}

type RailApiWindow = Window & {
  floorpPanelSidebarSnapshot?: () => PanelRailEntry[];
  floorpPanelSidebarOpen?: (panelId: string) => boolean;
};

/** Publish the API on this window until the owning root is disposed. */
export function installPanelRailApi(
  openPanel: (panelId: string) => void,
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
  onCleanup(() => {
    delete win.floorpPanelSidebarSnapshot;
    delete win.floorpPanelSidebarOpen;
  });
}
