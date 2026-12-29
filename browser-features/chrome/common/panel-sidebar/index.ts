/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { CPanelSidebar } from "./components/panel-sidebar";
import { PanelSidebarElem } from "./components/sidebar";
import { SidebarContextMenuElem } from "./components/sidebar-contextMenu";
import { migratePanelSidebarData } from "./data/migration";
import { WebsitePanelWindowChild } from "./website-panel-window-child";
import { PanelSidebarAddModal } from "./components/panel-sidebar-modal";
import { PanelSidebarFloating } from "./components/floating";
import { PanelSidebarHover } from "./components/overlay-hover";
import { WebPanelPopupNotifications } from "./utils/web-panel-popup-notifications";
import { isPanelSidebarEnabled, selectedPanelId } from "./data/data";
import { noraComponent, NoraComponentBase } from "#features-chrome/utils/base";
import { createEffect, onCleanup } from "solid-js";
import { observeWebPanelRequests } from "./utils/webRequest.ts";
import {
  ensureSocialPresetContainers,
  watchAccountContainers,
} from "./utils/social-containers.ts";
import {
  samplePanelLiveStates,
  watchPanelLiveStates,
} from "./utils/panel-live-state.ts";
import { STARTUP_PRELOAD_DELAY_MS } from "./utils/panel-lifecycle.ts";
import { installPanelRailApi } from "./utils/panel-rail-api.ts";
import { watchFocusModeAudio } from "./utils/focus-mode-audio.ts";
import { renderServiceCatalog } from "./components/service-catalog.tsx";

//TODO: refactor needed

@noraComponent(import.meta.hot)
export default class PanelSidebar extends NoraComponentBase {
  init(): void {
    const webPanelChild = WebsitePanelWindowChild.getInstance();
    if (webPanelChild.isBmsWindow) {
      return;
    }

    onCleanup(observeWebPanelRequests(window));
    migratePanelSidebarData();
    ensureSocialPresetContainers();
    watchAccountContainers();
    watchPanelLiveStates();
    watchFocusModeAudio();
    // Opening or unloading a panel shows at once, not on the next sample.
    createEffect(() => {
      selectedPanelId();
      const timer = setTimeout(samplePanelLiveStates, 300);
      onCleanup(() => clearTimeout(timer));
    });
    const popupRouter = WebPanelPopupNotifications.install();
    // Show the prompts a web panel asked for while it was in the background.
    createEffect(() => {
      selectedPanelId();
      popupRouter.refresh();
    });

    const ctx = new CPanelSidebar();
    new PanelSidebarElem(ctx);
    new SidebarContextMenuElem(ctx);
    PanelSidebarAddModal.getInstance();
    PanelSidebarFloating.getInstance();
    new PanelSidebarHover(ctx);
    renderServiceCatalog(ctx);
    installPanelRailApi(
      (panelId) => ctx.openPanel(panelId),
      (panelId) => ctx.changePanel(panelId),
      (panelId) => ctx.unloadBackgroundPanel(panelId),
    );

    // Kept chat panels load in one ordinary window per session: more windows
    // would double memory use and notifications.
    if (claimPreloadWindow()) {
      const timer = setTimeout(() => {
        if (isPanelSidebarEnabled()) ctx.preloadKeptPanels();
      }, STARTUP_PRELOAD_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    }
  }
}

type PreloadMarkedWindow = Window & { floorpPanelPreloadOwner?: boolean };

/**
 * True for the first ordinary window to ask while no open window holds the
 * preload. Session restore may register several windows before any of them
 * initialises, so this marks windows rather than counting them. Closing the
 * owner lets the next new window take over.
 */
function claimPreloadWindow(): boolean {
  const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  );
  if (PrivateBrowsingUtils.isWindowPrivate(window)) {
    return false;
  }
  for (const other of Services.wm.getEnumerator("navigator:browser")) {
    const marked = other as unknown as PreloadMarkedWindow;
    if (marked !== window && !marked.closed && marked.floorpPanelPreloadOwner) {
      return false;
    }
  }
  (window as PreloadMarkedWindow).floorpPanelPreloadOwner = true;
  return true;
}
