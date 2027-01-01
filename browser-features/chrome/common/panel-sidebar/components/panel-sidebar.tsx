/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { render } from "@nora/solid-xul";
import { createRoot, getOwner, type Owner, runWithOwner } from "solid-js";
import { ChromeSiteBrowser } from "../browsers/chrome-site-browser.tsx";
import { ExtensionSiteBrowser } from "../browsers/extension-site-browser.tsx";
import { WebSiteBrowser } from "../browsers/web-site-browser.tsx";
import {
  isFloating,
  isPanelSidebarHoverPreview,
  isPanelSidebarVisible,
  panelSidebarConfig,
  panelSidebarData,
  selectedPanelId,
  setIsPanelSidebarHoverOpen,
  setIsPanelSidebarHoverPreview,
  setPanelSidebarData,
  setSelectedPanelId,
} from "../data/data.ts";
import type { Panel, PanelPopOutResult } from "../utils/type.ts";
import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { getExtensionSidebarAction } from "../extension-panels.ts";
import { WebsitePanel } from "../website-panel-window-parent.ts";
import { addAccountPanel } from "../utils/social-containers.ts";
import {
  hiddenUnloadMs,
  isPanelInView,
  OPENED_PANELS_PREF,
  panelsToPreload,
  parseOpenedPanels,
  PRELOAD_IDLE_TIMEOUT_MS,
  PRELOAD_MOUNT_POLL_MS,
  PRELOAD_MOUNT_WAIT_MS,
  rememberOpenedPanel,
  unloadsOnMemoryPressure,
} from "../utils/panel-lifecycle.ts";
import { markPanelHostActive } from "../utils/web-panel-activity.ts";
import { heldPanels, isPanelHeld } from "../utils/held-panels.ts";
import {
  DEFAULT_PUSH_SLEEP_MINUTES,
  isPushWake,
  mayFreeOnLowMemory,
  PUSH_SLEEP_MINUTES_PREF,
} from "../utils/push-wake.ts";
import { clearPushDot, watchPushDots } from "../utils/push-wake-state.ts";
import {
  focusPoppedOut,
  panelToRestoreOnClose,
  POPPED_IN_TOPIC,
  POPPED_OUT_TOPIC,
  poppedOutWindow,
} from "../utils/popped-out.ts";
import { getWebPanelContentBrowser } from "../utils/web-panel-browser.ts";
import { applyWebPanelUserAgent } from "../utils/web-panel-user-agent.ts";
import { announcePanelLiveStateChange } from "../utils/web-panel-live-events.ts";
import { forgetFocusMute } from "../utils/focus-mode-audio.ts";
import { forgetQuietSettings } from "../utils/focus-mode-state.ts";
import {
  captureSleepSnapshot,
  dropSleepSnapshot,
  hideWakeSnapshot,
  showWakeSnapshot,
} from "../utils/panel-snapshot-gecko.ts";
import { panelMaySleep } from "../utils/panel-snapshot.ts";

type IdleWindow = Window & {
  requestIdleCallback(
    callback: () => void,
    options?: { timeout: number },
  ): number;
  cancelIdleCallback(handle: number): void;
  isFullyOccluded?: boolean;
  windowState?: number;
  STATE_MINIMIZED?: number;
};

export class CPanelSidebar {
  private panelDisposers: Map<string, () => void> = new Map();
  private idleTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private preloadIdleHandle: number | null = null;
  private preloadMountTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly windowHidden = createSignal(isWindowHidden());
  private get parentElement() {
    return document?.getElementById("panel-sidebar-browser-box") as unknown as
      | XULElement
      | undefined;
  }

  private get sidebarElement() {
    return document?.getElementById("panel-sidebar-box") as unknown as
      | XULElement
      | undefined;
  }

  private get browsers() {
    return document?.querySelectorAll(".sidebar-panel-browser") as
      | NodeListOf<XULElement>
      | undefined;
  }

  constructor() {
    this.owner = getOwner();
    const exec = () => {
      createEffect(() => {
        // Only clear selection marker from sidebar panels (not workspaces).
        const currentCheckedPanels = Array.from(
          document?.querySelectorAll(
            ".panel-sidebar-panel[data-checked][data-panel-id]",
          ) ?? [],
        );
        // Use forEach instead of map to avoid type error
        (currentCheckedPanels as XULElement[]).forEach((panel) => {
          panel.removeAttribute("data-checked");
        });

        const currentPanel = this.getPanelData(selectedPanelId() ?? "");
        if (currentPanel) {
          document
            // Select by data-panel-id to avoid touching workspace entries.
            ?.querySelector(
              `.panel-sidebar-panel[data-panel-id="${currentPanel.id}"]`,
            )
            ?.setAttribute("data-checked", "true");
        }
      });

      // A panel that goes out of view starts its idle countdown; one that
      // comes back cancels it.
      let previousPanelId: string | null = null;
      createEffect(() => {
        const current = selectedPanelId();
        if (previousPanelId && previousPanelId !== current) {
          this.snapshotBeforeSleep(previousPanelId);
          this.scheduleIdleUnload(previousPanelId);
        }
        if (current) {
          this.cancelIdleUnload(current);
        }
        previousPanelId = current;
      });

      // Changing the idle setting re-arms every hidden panel: "Never" cancels
      // pending unloads, a shorter delay applies to panels already hidden.
      createEffect(
        on(() => panelSidebarConfig().idleUnloadMinutes, () => {
          for (const panel of panelSidebarData()) {
            if (panel.id !== selectedPanelId()) {
              this.scheduleIdleUnload(panel.id);
            }
          }
        }, { defer: true }),
      );

      // Apps that notify through push sleep after their own delay: changing
      // it re-arms those apps only, not other panels' countdowns.
      const pushSleepObserver = {
        observe: () => {
          for (const panel of panelSidebarData()) {
            if (panel.id !== selectedPanelId() && isPushWake(panel)) {
              this.scheduleIdleUnload(panel.id);
            }
          }
        },
      };
      Services.prefs.addObserver(PUSH_SLEEP_MINUTES_PREF, pushSleepObserver);
      // A held panel (the OS API works in it) does not sleep: holding cancels
      // its countdown, releasing a hidden one starts it again.
      let previousHeld: ReadonlySet<string> = new Set();
      createEffect(() => {
        const now = heldPanels();
        for (const id of now) {
          if (!previousHeld.has(id)) this.cancelIdleUnload(id);
        }
        for (const id of previousHeld) {
          if (!now.has(id) && id !== selectedPanelId()) {
            this.scheduleIdleUnload(id);
          }
        }
        previousHeld = now;
      });
      // A push for a sleeping app dots its button.
      const stopPushDots = watchPushDots(() => panelSidebarData());

      // Panels out of view run like background tabs. A minimized or covered
      // window hides its panels as well.
      const [, setWindowHidden] = this.windowHidden;
      const onWindowVisibility = () => setWindowHidden(isWindowHidden());
      document?.addEventListener("visibilitychange", onWindowVisibility);
      // deno-lint-ignore no-window-prefix -- sizemodechange/occlusionstatechange fire on the chrome Window.
      window.addEventListener("sizemodechange", onWindowVisibility);
      // deno-lint-ignore no-window-prefix
      window.addEventListener("occlusionstatechange", onWindowVisibility);
      createEffect(() => {
        panelSidebarData();
        this.syncPanelActivity();
      });

      // Only real low memory unloads: "heap-minimize" comes from idle
      // reclaim and about:memory, see unloadsOnMemoryPressure().
      const memoryPressure = {
        observe: (_subject: unknown, _topic: string, data: string | null) => {
          if (unloadsOnMemoryPressure(data)) this.unloadIdlePanelsNow();
        },
      };
      Services.obs.addObserver(memoryPressure, "memory-pressure");
      // An app popped out from any window runs there only: drop this copy.
      // When it stops running there, the copies this window dropped come
      // back, kept apps only, out of view.
      const droppedForPopOut = new Set<string>();
      const restore = (panelId: string) => {
        if (!droppedForPopOut.delete(panelId) || window.closed) return;
        const panel = this.getPanelData(panelId);
        if (panel?.keepAlive === true && panelId !== selectedPanelId()) {
          this.preloadPanel(panel);
        }
      };
      const poppedOut = {
        observe: (subject: unknown, topic: string, panelId: string) => {
          if (topic === "domwindowclosed") {
            const closedPanel = panelToRestoreOnClose(subject);
            if (closedPanel) {
              // Once the floating window no longer counts as open.
              setTimeout(() => restore(closedPanel), 0);
            }
            return;
          }
          if (topic === POPPED_IN_TOPIC) {
            restore(panelId);
            return;
          }
          if (!this.isPanelLoaded(panelId)) return;
          droppedForPopOut.add(panelId);
          if (panelId === selectedPanelId()) this.unloadPanel(panelId);
          else this.unloadBackgroundPanel(panelId);
        },
      };
      Services.obs.addObserver(poppedOut, POPPED_OUT_TOPIC);
      Services.obs.addObserver(poppedOut, POPPED_IN_TOPIC);
      Services.obs.addObserver(poppedOut, "domwindowclosed");
      onCleanup(() => {
        Services.obs.removeObserver(memoryPressure, "memory-pressure");
        Services.obs.removeObserver(poppedOut, POPPED_OUT_TOPIC);
        Services.obs.removeObserver(poppedOut, POPPED_IN_TOPIC);
        Services.obs.removeObserver(poppedOut, "domwindowclosed");
        Services.prefs.removeObserver(
          PUSH_SLEEP_MINUTES_PREF,
          pushSleepObserver,
        );
        stopPushDots();
        document?.removeEventListener("visibilitychange", onWindowVisibility);
        // deno-lint-ignore no-window-prefix -- same chrome Window listeners as above.
        window.removeEventListener("sizemodechange", onWindowVisibility);
        // deno-lint-ignore no-window-prefix
        window.removeEventListener("occlusionstatechange", onWindowVisibility);
        for (const timer of this.idleTimers.values()) clearTimeout(timer);
        this.idleTimers.clear();
        this.cancelPreload();
      });
    };
    if (this.owner) runWithOwner(this.owner, exec);
    else createRoot(exec);
  }

  private owner: Owner | null = null;

  public getBrowserElement(id: string) {
    return document?.getElementById(`sidebar-panel-${id}`) as unknown as
      | (XULElement & {
        contentWindow: Window;
        goBack: () => void;
        goForward: () => void;
        goIndex: () => void;
        reload: () => void;
        toggleMute: () => void;
      })
      | undefined;
  }

  public getPanelData(id: string): Panel | undefined {
    return panelSidebarData().find((panel) => panel.id === id);
  }

  private createBrowserComponent(panel: Panel) {
    const components = {
      web: WebSiteBrowser,
      extension: ExtensionSiteBrowser,
      static: ChromeSiteBrowser,
    };

    const BrowserComponent = components[panel.type];
    if (!BrowserComponent) {
      throw new Error(`Unsupported panel type: ${panel.type}`);
    }

    return <BrowserComponent {...panel} />;
  }

  /**
   * Mark each loaded web panel in view or not; the embedded window sets its
   * page active to match (see web-panel-activity.ts). Reactive: re-runs when
   * the selection, the sidebar or the window visibility changes.
   */
  public syncPanelActivity(): void {
    const view = {
      selectedId: selectedPanelId(),
      sidebarVisible: isPanelSidebarVisible(),
      windowHidden: this.windowHidden[0](),
    };
    // Read up front: a panel loaded later must still follow a hold change.
    const held = heldPanels();
    for (const panel of panelSidebarData()) {
      if (panel.type !== "web") continue;
      const host = this.getBrowserElement(panel.id);
      if (host) {
        // A held panel stays active out of view (see held-panels.ts).
        markPanelHostActive(
          host as unknown as Element,
          isPanelInView(panel.id, view) || held.has(panel.id),
        );
      }
    }
  }

  private resetBrowsersFlex(): void {
    if (this.browsers) {
      for (const browser of this.browsers as Iterable<XULElement>) {
        (browser as XULElement).removeAttribute("flex");
      }
    }
  }

  private renderBrowserComponent(panel: Panel): void {
    if (!this.parentElement) {
      throw new Error("Parent element not found");
    }

    // Dispose previous root for this panel if it exists (safety for re-renders)
    const prevDispose = this.panelDisposers.get(panel.id);
    if (prevDispose) {
      try {
        prevDispose();
      } catch (e) {
        console.warn("panel dispose failed", e);
      }
      this.panelDisposers.delete(panel.id);
    }

    const exec = () => {
      const dispose = render(
        () => this.createBrowserComponent(panel),
        this.parentElement as XULElement,
        {
          hotCtx: import.meta.hot,
        },
      );
      if (typeof dispose === "function") {
        this.panelDisposers.set(panel.id, dispose);
      }
    };
    if (this.owner) runWithOwner(this.owner, exec);
    else createRoot(exec);

    // A loaded page reports its own unread count.
    clearPushDot(panel.id);
    // Before the embedded window sets up its page, so a preloaded panel
    // starts in the background.
    this.syncPanelActivity();
    this.initBrowser(panel);
    // A woken app shows its sleep snapshot until its page has painted.
    if (panel.type === "web") {
      showWakeSnapshot(panel, window, panel.id === selectedPanelId());
    }
  }

  private initBrowser(panel: Panel) {
    if (panel.type === "extension") {
      const browser = this.getBrowserElement(panel.id) as XULElement & {
        contentWindow: Window;
      };

      if (!browser) {
        throw new Error("Browser element not found");
      }

      if (!panel.extensionId) {
        throw new Error("Extension ID not found");
      }

      const sidebarAction = getExtensionSidebarAction(panel.extensionId);

      browser.addEventListener("DOMContentLoaded", () => {
        browser.contentWindow.loadPanel(
          panel.extensionId,
          sidebarAction.default_panel,
          "sidebar",
        );
      });
    }
  }

  public changePanel(panelId: string): void {
    const wasPreview = isPanelSidebarHoverPreview();
    setIsPanelSidebarHoverPreview(false);
    setIsPanelSidebarHoverOpen(false);
    // Clicking a preview pins it, including a preview that has retracted.
    if (wasPreview && panelId === selectedPanelId()) {
      this.openPanel(panelId);
      return;
    }
    if (panelId === selectedPanelId()) {
      this.closePanel();
      return;
    }

    this.openPanel(panelId);
  }

  public closePanel(): void {
    const panelId = selectedPanelId();
    setIsPanelSidebarHoverPreview(false);
    setIsPanelSidebarHoverOpen(false);
    setSelectedPanelId(null);
    // A held panel (the OS API works in it) stays loaded when closed.
    if (panelId && panelSidebarConfig().autoUnload && !isPanelHeld(panelId)) {
      this.unloadPanel(panelId);
    }
  }

  public openPanel(panelId: string): void {
    const panel = this.getPanelData(panelId);
    if (!panel) {
      throw new Error(`Panel not found: ${panelId}`);
    }

    // A popped-out app runs in its floating window: show that one.
    if (panel.type === "web" && focusPoppedOut(panelId)) {
      return;
    }

    setSelectedPanelId(panelId);
    this.setSidebarWidth(panel);
    this.resetBrowsersFlex();
    this.showPanel(panel);
    if (panel.type === "web") {
      this.rememberOpened(panel.id);
    }
  }

  // ---------------------------------------------------------------------
  // Background lifecycle: idle unload, memory pressure, startup preload.
  // ---------------------------------------------------------------------

  public isPanelLoaded(panelId: string): boolean {
    return !!this.getBrowserElement(panelId);
  }

  private rememberOpened(panelId: string): void {
    const opened = parseOpenedPanels(
      Services.prefs.getStringPref(OPENED_PANELS_PREF, "[]"),
    );
    if (opened.has(panelId)) {
      return;
    }
    Services.prefs.setStringPref(
      OPENED_PANELS_PREF,
      JSON.stringify(rememberOpenedPanel(opened, panelId, panelSidebarData())),
    );
  }

  /** How long this hidden panel stays loaded; 0 keeps it. */
  private hiddenUnloadDelay(panelId: string): number {
    if (isPanelHeld(panelId)) return 0;
    return hiddenUnloadMs(
      this.getPanelData(panelId),
      selectedPanelId(),
      panelSidebarConfig(),
      Services.prefs.getIntPref(
        PUSH_SLEEP_MINUTES_PREF,
        DEFAULT_PUSH_SLEEP_MINUTES,
      ),
    );
  }

  private scheduleIdleUnload(panelId: string): void {
    this.cancelIdleUnload(panelId);
    const delay = this.hiddenUnloadDelay(panelId);
    if (delay === 0 || !this.isPanelLoaded(panelId)) {
      return;
    }
    this.idleTimers.set(
      panelId,
      setTimeout(() => {
        this.idleTimers.delete(panelId);
        if (this.hiddenUnloadDelay(panelId) > 0) {
          this.unloadBackgroundPanel(panelId);
        }
      }, delay),
    );
  }

  /**
   * A panel leaving view that may go to sleep: take its sleep snapshot now,
   * while it is still laid out (a hidden panel has no height to draw).
   * Nothing is taken when idle unload is off or the panel is kept running.
   */
  private snapshotBeforeSleep(panelId: string): void {
    const panel = this.getPanelData(panelId);
    if (
      panel && this.isPanelLoaded(panelId) &&
      panelMaySleep(
        panel,
        panelSidebarConfig(),
        selectedPanelId(),
        Services.prefs.getIntPref(
          PUSH_SLEEP_MINUTES_PREF,
          DEFAULT_PUSH_SLEEP_MINUTES,
        ),
      )
    ) {
      captureSleepSnapshot(panel, window, () => panelId !== selectedPanelId());
    }
  }

  private cancelIdleUnload(panelId: string): void {
    const timer = this.idleTimers.get(panelId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.idleTimers.delete(panelId);
    }
  }

  /** Free memory now: unload every hidden panel that is not kept running. */
  public unloadIdlePanelsNow(): void {
    for (const panel of panelSidebarData()) {
      if (
        this.isPanelLoaded(panel.id) && !isPanelHeld(panel.id) &&
        mayFreeOnLowMemory(panel, selectedPanelId())
      ) {
        this.unloadBackgroundPanel(panel.id);
      }
    }
  }

  /** Load a panel out of view, so it receives messages before it is opened. */
  public preloadPanel(panel: Panel): void {
    if (
      this.isPanelLoaded(panel.id) || !this.parentElement ||
      poppedOutWindow(panel.id)
    ) {
      return;
    }
    this.renderBrowserComponent(panel);
    if (panel.id !== selectedPanelId()) {
      this.getBrowserElement(panel.id)?.removeAttribute("flex");
      // An app that notifies through push sleeps again after its delay.
      this.scheduleIdleUnload(panel.id);
    }
  }

  /**
   * Load the kept panels the user has used before, one per idle period:
   * each embedded window is a sizeable chunk of main-thread work. Panels
   * the user opens meanwhile are skipped; a busy browser still loads each
   * within PRELOAD_IDLE_TIMEOUT_MS. The sidebar mounts asynchronously: until
   * it has, preloading waits for it (up to PRELOAD_MOUNT_WAIT_MS).
   */
  public preloadKeptPanels(): void {
    this.cancelPreload();
    // Each panel is tried once the sidebar can hold it.
    const tried = new Set<string>();
    const mountDeadline = Date.now() + PRELOAD_MOUNT_WAIT_MS;
    const next = () => {
      this.preloadIdleHandle = null;
      this.preloadMountTimer = null;
      if (window.closed) return;
      if (!this.parentElement) {
        if (Date.now() < mountDeadline) {
          this.preloadMountTimer = setTimeout(next, PRELOAD_MOUNT_POLL_MS);
        }
        return;
      }
      const opened = parseOpenedPanels(
        Services.prefs.getStringPref(OPENED_PANELS_PREF, "[]"),
      );
      const skip = new Set(
        panelSidebarData().map((p) => p.id).filter((id) =>
          tried.has(id) || this.isPanelLoaded(id)
        ),
      );
      const [panel] = panelsToPreload(panelSidebarData(), opened, skip);
      if (!panel) return;
      tried.add(panel.id);
      this.preloadPanel(panel);
      this.preloadIdleHandle = (window as IdleWindow).requestIdleCallback(
        next,
        { timeout: PRELOAD_IDLE_TIMEOUT_MS },
      );
    };
    this.preloadIdleHandle = (window as IdleWindow).requestIdleCallback(
      next,
      { timeout: PRELOAD_IDLE_TIMEOUT_MS },
    );
  }

  private cancelPreload(): void {
    if (this.preloadMountTimer !== null) {
      clearTimeout(this.preloadMountTimer);
      this.preloadMountTimer = null;
    }
    if (this.preloadIdleHandle !== null) {
      (window as IdleWindow).cancelIdleCallback(this.preloadIdleHandle);
      this.preloadIdleHandle = null;
    }
  }

  public toggleKeepAlive(panelId: string): void {
    const panel = this.getPanelData(panelId);
    if (!panel) {
      throw new Error(`Panel not found: ${panelId}`);
    }
    const keepAlive = panel.keepAlive !== true;
    setPanelSidebarData((prev) =>
      prev.map((p) => p.id === panelId ? { ...p, keepAlive } : p)
    );
    // Kept apps with push still sleep after their own delay.
    if (panelId !== selectedPanelId()) {
      this.scheduleIdleUnload(panelId);
    } else {
      this.cancelIdleUnload(panelId);
    }
  }

  public showPanel(panel: Panel): void {
    const browser = this.getBrowserElement(panel.id);
    if (browser) {
      // Back before it slept: its picture is not needed.
      dropSleepSnapshot(panel.id);
      browser.setAttribute("flex", "1");
      return;
    }
    this.renderBrowserComponent(panel);
  }

  public saveCurrentSidebarWidth() {
    // Floating dimensions belong to panelSidebarConfig, never to panel.width.
    if (isFloating()) return;
    const panelId = selectedPanelId();
    // Persist the rendered size only after a completed, visible docked resize.
    const currentWidth = this.sidebarElement?.getBoundingClientRect().width;
    if (panelId && currentWidth && Number.isFinite(currentWidth)) {
      const width = Math.round(currentWidth);
      if (this.getPanelData(panelId)?.width === width) {
        return;
      }
      setPanelSidebarData((prev) =>
        prev.map((panel) => panel.id === panelId ? { ...panel, width } : panel)
      );
    }
  }

  public setSidebarWidth(panel: Panel) {
    const config = panelSidebarConfig();
    const dockedWidth = panel.width !== 0 ? panel.width : config.globalWidth;
    const width = isFloating()
      ? config.floatingWidth ?? dockedWidth
      : dockedWidth;
    this.sidebarElement?.style.setProperty(
      "width",
      `${width}px`,
    );
  }

  public openInMainWindow(panelId: string) {
    const url = this.getPanelData(panelId)?.url ?? "";
    const userContextId = this.getPanelData(panelId)?.userContextId ??
      undefined;
    globalThis.gBrowser.addTab(url, {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      inBackground: false,
      userContextId: userContextId,
    });
  }

  /**
   * Open a web app in a small always-on-top window, in its container, and
   * unload its panel (see panel-pop-out.ts). Loaded on first use.
   */
  public async popOutPanel(panelId: string): Promise<PanelPopOutResult | null> {
    const panel = this.getPanelData(panelId);
    if (!panel || panel.type !== "web") return null;
    const { popOutPanel } = await import("../utils/panel-pop-out.ts");
    return popOutPanel(panel, {
      window: window as unknown as Parameters<
        typeof popOutPanel
      >[1]["window"],
      currentUrl: (id) =>
        (getWebPanelContentBrowser(id) as { currentURI?: nsIURI } | null)
          ?.currentURI?.spec ?? null,
    });
  }

  public deletePanel(panelId: string) {
    this.unloadPanel(panelId);
    dropSleepSnapshot(panelId);
    clearPushDot(panelId);
    forgetQuietSettings(panelId);
    setPanelSidebarData((prev) => prev.filter((p) => p.id !== panelId));
  }

  public unloadPanel(panelId: string) {
    this.unloadBackgroundPanel(panelId);
    setSelectedPanelId(null);
  }

  /** Remove a panel's browser without changing which panel is shown. */
  public unloadBackgroundPanel(panelId: string) {
    this.cancelIdleUnload(panelId);
    hideWakeSnapshot(panelId);
    // Before disposing: the Solid root removes the element with it.
    const browser = this.getBrowserElement(panelId);
    // Cleanup Solid root for this panel if present
    const dispose = this.panelDisposers.get(panelId);
    if (dispose) {
      try {
        dispose();
      } catch (e) {
        console.warn("panel dispose failed", e);
      }
      this.panelDisposers.delete(panelId);
    }

    if (browser) {
      // Focus mode can no longer unmute a browser that is gone.
      forgetFocusMute(panelId);
      browser.remove();
      // The rail shows it asleep (its stale title and badge go away).
      if (document) announcePanelLiveStateChange(document);
    }
  }

  public mutePanel(panelId: string) {
    const gWebsitePanel = WebsitePanel.getInstance();
    gWebsitePanel.toggleMutePanel(panelId);
  }

  public changeZoomLevel(panelId: string, type: "in" | "out" | "reset") {
    const gWebsitePanel = WebsitePanel.getInstance();

    switch (type) {
      case "in":
        gWebsitePanel.zoomInPanel(panelId);
        break;
      case "out":
        gWebsitePanel.zoomOutPanel(panelId);
        break;
      case "reset":
        gWebsitePanel.resetZoomLevelPanel(panelId);
        break;
    }
  }

  /** Open the same web app in a new container, for a second account. */
  public addAccount(panelId: string) {
    const panel = this.getPanelData(panelId);
    if (!panel) {
      throw new Error(`Panel not found: ${panelId}`);
    }
    const added = addAccountPanel(panel);
    if (added) {
      this.changePanel(added.id);
    }
  }

  public changeUserAgent(panelId: string) {
    const panel = this.getPanelData(panelId);
    if (!panel) {
      throw new Error(`Panel not found: ${panelId}`);
    }

    const mobile = !panel.userAgent;
    setPanelSidebarData((prev) =>
      prev.map((p) => p.id === panelId ? { ...p, userAgent: mobile } : p)
    );

    // A loaded panel switches in place: the new agent applies from the
    // reload on, for the page and its requests alike.
    const browser = getWebPanelContentBrowser(panelId);
    if (browser && applyWebPanelUserAgent(browser, mobile)) {
      browser.reload?.();
    }
    this.openPanel(panelId);
  }
}

/** Minimized, fully covered, or otherwise not shown. */
function isWindowHidden(): boolean {
  const win = window as IdleWindow;
  return !!document?.hidden || win.isFullyOccluded === true ||
    (win.STATE_MINIMIZED !== undefined &&
      win.windowState === win.STATE_MINIMIZED);
}
