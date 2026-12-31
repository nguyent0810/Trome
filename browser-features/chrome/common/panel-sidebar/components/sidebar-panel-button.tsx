/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { createResource, Show, Suspense } from "solid-js";
import { panelLiveState, panelUnread } from "../utils/panel-live-state";
import { formatBadge } from "../utils/unread-badge";
import { containerLabel } from "../utils/social-containers";
import { appMutedUntil, isPanelHushedByFocus } from "../utils/focus-mode-state";
import { formatClock } from "../utils/inbox-format";
import i18next from "i18next";
import { getFaviconURLForPanel } from "../utils/favicon-getter";
import type { CPanelSidebar } from "./panel-sidebar";
import {
  isPanelSidebarVisible,
  panelSidebarData,
  selectedPanelId,
  setPanelSidebarData,
} from "../data/data";
import type { Panel } from "../utils/type";
import { isExtensionExist } from "../extension-panels";
import { getUserContextColor } from "../utils/userContextColor-getter";
import { setContextPanel } from "./sidebar-contextMenu";
import { appButtonLabel } from "../utils/app-button-label";
import { isPanelPoppedOut } from "../utils/popped-out-state";

export function PanelSidebarButton(props: {
  panel: Panel;
  ctx: CPanelSidebar;
}) {
  const gPanelSidebar = props.ctx;
  const [faviconURL] = createResource(
    () => props.panel,
    async () => await getFaviconURLForPanel(props.panel),
  );

  /** A web panel in a container shows a small dot in its colour. */
  const hasContainer = () =>
    props.panel.type === "web" && (props.panel.userContextId ?? 0) !== 0;
  // Running in the sidebar or in a floating window: not asleep.
  const isLoaded = () =>
    panelLiveState(props.panel.id) !== null ||
    isPanelPoppedOut(props.panel.id);
  // Focus mode hides the badges of apps not allowed through; the counts keep
  // updating underneath. A muted app keeps a greyed badge.
  const badgeText = () =>
    isPanelHushedByFocus(props.panel.id)
      ? ""
      : formatBadge(panelUnread(props.panel.id));
  const mutedUntil = () => appMutedUntil(props.panel.id);

  /** "(3) Messenger · Facebook", or the address until the page loads. */
  const name = () => {
    const panel = props.panel;
    const base = panelLiveState(panel.id)?.title || panel.url ||
      panel.extensionId || panel.id;
    const containerId = panel.type === "web" ? panel.userContextId ?? 0 : 0;
    const container = containerId !== 0 ? containerLabel(containerId) : "";
    return container ? `${base} · ${container}` : base;
  };
  const tooltip = () => {
    const label = name();
    const until = mutedUntil();
    if (until === undefined) return label;
    const muted = until === null
      ? i18next.t("panelSidebar.inbox.mutedForever")
      : i18next.t("panelSidebar.inbox.mutedUntil", {
        time: formatClock(until),
      });
    return `${label} · ${muted}`;
  };

  /** The tooltip, plus what the badge and the dimmed looks show. */
  const accessibleName = () =>
    appButtonLabel(
      {
        name: name(),
        unread: isPanelHushedByFocus(props.panel.id)
          ? null
          : panelUnread(props.panel.id),
        sleeping: !isLoaded() && props.panel.type === "web",
        mutedUntil: mutedUntil(),
      },
      (key, options) => i18next.t(key, options),
      formatClock,
    );

  const handleDragStart = (e: DragEvent) => {
    e.dataTransfer?.setData("text/floorp-panel-id", props.panel.id);
    (e.target as HTMLElement).classList.add("dragging");
  };

  const handleDragEnd = (e: DragEvent) => {
    (e.target as HTMLElement).classList.remove("dragging");
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).classList.add("drag-over");
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).classList.remove("drag-over");
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).classList.remove("drag-over");

    const sourceId = e.dataTransfer?.getData("text/floorp-panel-id");
    const targetId = props.panel.id;

    if (sourceId === targetId) return;

    const panels = [...panelSidebarData()];
    const sourceIndex = panels.findIndex((p) => p.id === sourceId);
    const targetIndex = panels.findIndex((p) => p.id === targetId);

    if (sourceIndex === -1 || targetIndex === -1) return;

    const [movedPanel] = panels.splice(sourceIndex, 1);
    panels.splice(targetIndex, 0, movedPanel);

    setPanelSidebarData(panels);
  };

  const handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    setContextPanel(props.panel);

    const contextMenu = document?.getElementById(
      "webpanel-context",
    ) as unknown as XULPopupElement;
    if (contextMenu) {
      contextMenu.openPopupAtScreen(e.screenX, e.screenY, true);
    }
  };

  if (
    props.panel.type === "extension" &&
    !isExtensionExist(props.panel.extensionId as string)
  ) {
    return null;
  }

  return (
    <div
      draggable
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onContextMenu={handleContextMenu}
      class="panel-sidebar-button-wrapper"
    >
      <div
        id={props.panel.id}
        class={`${props.panel.type} panel-sidebar-panel`}
        data-checked={selectedPanelId() === props.panel.id}
        data-panel-id={props.panel.id}
        data-loaded={props.panel.type !== "web" || isLoaded()}
        data-muted={mutedUntil() !== undefined}
        role="button"
        tabindex={0}
        title={tooltip()}
        aria-label={accessibleName()}
        aria-expanded={selectedPanelId() === props.panel.id &&
          isPanelSidebarVisible()}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            gPanelSidebar.changePanel(props.panel.id);
          }
        }}
        onClick={() => {
          gPanelSidebar.changePanel(props.panel.id);
        }}
        data-container={hasContainer()}
        data-container-color={hasContainer()
          ? String(getUserContextColor(props.panel.userContextId ?? 0) ?? "")
          : undefined}
      >
        <Suspense fallback={<div>I</div>}>
          <img src={faviconURL()} width="16" height="16" alt="" />
        </Suspense>
        <Show when={badgeText()}>
          <span
            class="panel-sidebar-unread-badge"
            data-dot={panelUnread(props.panel.id).count === 0}
            aria-hidden="true"
          >
            {badgeText()}
          </span>
        </Show>
      </div>
    </div>
  );
}
