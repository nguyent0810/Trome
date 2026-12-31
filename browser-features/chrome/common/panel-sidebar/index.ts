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
import {
  isPanelSidebarEnabled,
  panelSidebarData,
  selectedPanelId,
} from "./data/data";
import { noraComponent, NoraComponentBase } from "#features-chrome/utils/base";
import { createEffect, onCleanup } from "solid-js";
import {
  ensureSocialPresetContainers,
  watchAccountContainers,
} from "./utils/social-containers.ts";
import { watchPanelLiveStates } from "./utils/panel-live-state.ts";
import { installPanelRailApi } from "./utils/panel-rail-api.ts";
import { watchFocusModeAudio } from "./utils/focus-mode-audio.ts";
import { renderServiceCatalog } from "./components/service-catalog.tsx";
import { renderInbox } from "./components/inbox.tsx";
import { renderFocusBand } from "./components/focus-band.tsx";
import { watchInbox } from "./utils/inbox-state.ts";
import { routeWebPanelLinksToPeek } from "./utils/panel-link-peek.ts";
import { appName } from "./utils/inbox-model.ts";
import { getWebPanelContentBrowser } from "./utils/web-panel-browser.ts";
import { isMiniWindow } from "./utils/popped-out.ts";

//TODO: refactor needed

@noraComponent(import.meta.hot)
export default class PanelSidebar extends NoraComponentBase {
  init(): void {
    const webPanelChild = WebsitePanelWindowChild.getInstance();
    if (webPanelChild.isBmsWindow) {
      return;
    }
    // A floating app window (Mini Window) shows one page: no rail, no apps.
    if (isMiniWindow(window)) {
      return;
    }

    migratePanelSidebarData();
    ensureSocialPresetContainers();
    watchAccountContainers();
    const readPanelLiveStates = watchPanelLiveStates();
    watchFocusModeAudio();
    watchInbox();
    // Opening or closing a panel shows on the rail at once.
    createEffect(() => {
      selectedPanelId();
      readPanelLiveStates();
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
    renderInbox(ctx);
    renderFocusBand();
    // Links a chat app opens in a new tab show in Peek ("Ghé xem") when that
    // feature is present and on; otherwise they open as tabs, as before.
    onCleanup(routeWebPanelLinksToPeek(window, webPanelLinkLabel));
    installPanelRailApi(
      (panelId) => ctx.openPanel(panelId),
      (panelId) => ctx.changePanel(panelId),
      (panelId) => ctx.unloadBackgroundPanel(panelId),
      (panelId) => ctx.popOutPanel(panelId),
    );

    // Kept chat panels load in one ordinary window per session: more windows
    // would double memory use and notifications. They wait for the window's
    // delayed startup, then for idle time (see preloadKeptPanels).
    if (claimPreloadWindow()) {
      onCleanup(afterDelayedStartup(() => {
        if (isPanelSidebarEnabled()) ctx.preloadKeptPanels();
      }));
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

type StartupWindow = Window & {
  gBrowserInit?: { delayedStartupFinished?: boolean };
};

/** Run `callback` once this window finished its delayed startup. */
function afterDelayedStartup(callback: () => void): () => void {
  if ((window as StartupWindow).gBrowserInit?.delayedStartupFinished) {
    callback();
    return () => {};
  }
  const topic = "browser-delayed-startup-finished";
  const observer = {
    observe(subject: unknown) {
      if (subject !== window) return;
      Services.obs.removeObserver(observer, topic);
      callback();
    },
  };
  Services.obs.addObserver(observer, topic);
  return () => {
    try {
      Services.obs.removeObserver(observer, topic);
    } catch {
      // Already removed after startup.
    }
  };
}

/**
 * The app's name when `openerBrowser` is the page browser of one of this
 * window's web panels, else null. Compared by identity: the panel window's
 * own globals are not visible from here.
 */
function webPanelLinkLabel(openerBrowser: unknown): string | null {
  if (!openerBrowser) return null;
  const panel = panelSidebarData().find((p) =>
    p.type === "web" && getWebPanelContentBrowser(p.id) === openerBrowser
  );
  return panel ? appName(panel.url ?? "") : null;
}
