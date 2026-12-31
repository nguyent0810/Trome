/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The web panels of the rail as plain entries, read from state the rail
 * already keeps. Reactive inside Solid computations.
 */

import { panelSidebarData } from "../data/data.ts";
import { panelLiveState } from "./panel-live-state.ts";
import { containerLabel } from "./social-containers.ts";
import { isPanelHushedByFocus } from "./focus-mode-state.ts";
import { isPanelPoppedOut } from "./popped-out-state.ts";
import type { Panel, PanelRailEntry, WebPanelLiveState } from "./type.ts";

/**
 * `hideUnread`: focus mode hides this app's count (not allowed through).
 * `poppedOut`: it runs in a floating window, so it is not asleep, though
 * the sidebar has no copy (and so no count) of it.
 */
export function toRailEntry(
  panel: Panel,
  live: WebPanelLiveState | null,
  container: string,
  hideUnread = false,
  poppedOut = false,
): PanelRailEntry {
  const showUnread = !hideUnread;
  return {
    id: panel.id,
    url: panel.url ?? "",
    title: live?.title ?? "",
    container,
    loaded: live !== null || poppedOut,
    keepAlive: panel.keepAlive === true,
    unreadCount: showUnread ? live?.unread.count ?? 0 : 0,
    unreadDot: showUnread ? live?.unread.dot ?? false : false,
  };
}

function snapshot(respectFocus: boolean): PanelRailEntry[] {
  return panelSidebarData()
    .filter((panel) => panel.type === "web")
    .map((panel) => {
      const id = panel.userContextId ?? 0;
      return toRailEntry(
        panel,
        panelLiveState(panel.id),
        id !== 0 ? containerLabel(id) : "",
        respectFocus && isPanelHushedByFocus(panel.id),
        isPanelPoppedOut(panel.id),
      );
    });
}

/** What other features see: in focus mode, hushed apps report no unread. */
export function panelRailSnapshot(): PanelRailEntry[] {
  return snapshot(true);
}

/** Every count, focus mode or not: the Inbox the user opened shows them. */
export function rawRailSnapshot(): PanelRailEntry[] {
  return snapshot(false);
}
