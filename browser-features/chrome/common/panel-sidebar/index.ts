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
import { isMiniWindow, poppedOutWindow } from "./utils/popped-out.ts";
import {
  routeWorkerWindowsToPanels,
  type WorkerWindowRequest,
  type WorkerWindowRoute,
} from "./utils/push-open-window.ts";
import { panelForOpenWindow } from "./utils/push-wake.ts";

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
    // A chat app's notification click opens its panel, not a new tab.
    onCleanup(
      routeWorkerWindowsToPanels(
        window,
        (request) => workerWindowToPanel(ctx, request),
      ),
    );
    installPanelPushQuota();
    installPanelRailApi(
      (panelId) => ctx.openPanel(panelId),
      (panelId) => ctx.changePanel(panelId),
      (panelId) => ctx.unloadBackgroundPanel(panelId),
      (panelId) => ctx.popOutPanel(panelId),
      (panelId) => {
        const panel = ctx.getPanelData(panelId);
        if (panel) ctx.preloadPanel(panel);
      },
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
  // The Claude window (OS API automation) never hosts the chat panels.
  try {
    const { isClaudeWindow } = ChromeUtils.importESModule(
      "resource://noraneko/modules/os-apis/web/ClaudeWindow.sys.mjs",
    ) as { isClaudeWindow(win: Window): boolean };
    if (isClaudeWindow(window)) return false;
  } catch {
    // Module unavailable: treat as an ordinary window.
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
 * Show the web panel a service worker's openWindow() belongs to (see
 * push-open-window.ts); null keeps the new tab.
 */
function workerWindowToPanel(
  ctx: CPanelSidebar,
  request: WorkerWindowRequest,
): WorkerWindowRoute {
  if (!isPanelSidebarEnabled()) return null;
  const hasPage = (panelId: string) => {
    const page = getWebPanelContentBrowser(panelId) as
      | { browsingContext?: unknown }
      | null;
    return !!page?.browsingContext;
  };
  const panelId = panelForOpenWindow(
    panelSidebarData(),
    request.origin,
    request.userContextId,
    hasPage,
  );
  // A popped-out app runs in its floating window, as an ordinary tab Gecko
  // does not know is the panel: a new tab keeps the worker's address.
  if (!panelId || poppedOutWindow(panelId)) return null;
  const page = getWebPanelContentBrowser(panelId) as
    | { browsingContext?: unknown }
    | null;
  window.focus();
  ctx.openPanel(panelId);
  return page?.browsingContext
    ? { kind: "context", context: page.browsingContext }
    : { kind: "shown" };
}

/**
 * Live web panels count as open tabs for Firefox's push quota, so a chat
 * app's subscription is not dropped while it is open (parent module, once
 * per session).
 */
function installPanelPushQuota(): void {
  try {
    const { PanelPushQuota } = ChromeUtils.importESModule(
      "resource://noraneko/modules/push/PanelPushQuota.sys.mjs",
    ) as unknown as { PanelPushQuota?: { install(): string } };
    PanelPushQuota?.install();
  } catch (error) {
    console.error("[PanelSidebar] push quota", error);
  }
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
