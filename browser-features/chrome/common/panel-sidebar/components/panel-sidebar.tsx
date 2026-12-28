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
  panelSidebarConfig,
  panelSidebarData,
  selectedPanelId,
  setIsPanelSidebarHoverOpen,
  setIsPanelSidebarHoverPreview,
  setPanelSidebarData,
  setSelectedPanelId,
} from "../data/data.ts";
import type { Panel } from "../utils/type.ts";
import { createEffect, on, onCleanup } from "solid-js";
import { getExtensionSidebarAction } from "../extension-panels.ts";
import { WebsitePanel } from "../website-panel-window-parent.ts";
import { addAccountPanel } from "../utils/social-containers.ts";
import {
  idleUnloadMs,
  mayUnloadInBackground,
  OPENED_PANELS_PREF,
  panelsToPreload,
  parseOpenedPanels,
  rememberOpenedPanel,
  STARTUP_PRELOAD_STAGGER_MS,
} from "../utils/panel-lifecycle.ts";

export class CPanelSidebar {
  private panelDisposers: Map<string, () => void> = new Map();
  private idleTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private preloadTimers: Set<ReturnType<typeof setTimeout>> = new Set();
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

      const memoryPressure = {
        observe: () => this.unloadIdlePanelsNow(),
      };
      Services.obs.addObserver(memoryPressure, "memory-pressure");
      onCleanup(() => {
        Services.obs.removeObserver(memoryPressure, "memory-pressure");
        for (const timer of this.idleTimers.values()) clearTimeout(timer);
        this.idleTimers.clear();
        for (const timer of this.preloadTimers) clearTimeout(timer);
        this.preloadTimers.clear();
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

    this.initBrowser(panel);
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
    if (panelId && panelSidebarConfig().autoUnload) {
      this.unloadPanel(panelId);
    }
  }

  public openPanel(panelId: string): void {
    const panel = this.getPanelData(panelId);
    if (!panel) {
      throw new Error(`Panel not found: ${panelId}`);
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

  private scheduleIdleUnload(panelId: string): void {
    this.cancelIdleUnload(panelId);
    const delay = idleUnloadMs(panelSidebarConfig());
    if (
      delay === 0 || !this.isPanelLoaded(panelId) ||
      !mayUnloadInBackground(this.getPanelData(panelId), selectedPanelId())
    ) {
      return;
    }
    this.idleTimers.set(
      panelId,
      setTimeout(() => {
        this.idleTimers.delete(panelId);
        if (
          idleUnloadMs(panelSidebarConfig()) > 0 &&
          mayUnloadInBackground(this.getPanelData(panelId), selectedPanelId())
        ) {
          this.unloadBackgroundPanel(panelId);
        }
      }, delay),
    );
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
        this.isPanelLoaded(panel.id) &&
        mayUnloadInBackground(panel, selectedPanelId())
      ) {
        this.unloadBackgroundPanel(panel.id);
      }
    }
  }

  /** Load a panel out of view, so it receives messages before it is opened. */
  public preloadPanel(panel: Panel): void {
    if (this.isPanelLoaded(panel.id) || !this.parentElement) {
      return;
    }
    this.renderBrowserComponent(panel);
    if (panel.id !== selectedPanelId()) {
      this.getBrowserElement(panel.id)?.removeAttribute("flex");
    }
  }

  /** Load the kept panels the user has used before, one at a time. */
  public preloadKeptPanels(): void {
    const opened = parseOpenedPanels(
      Services.prefs.getStringPref(OPENED_PANELS_PREF, "[]"),
    );
    const loaded = new Set(
      panelSidebarData().map((p) => p.id).filter((id) =>
        this.isPanelLoaded(id)
      ),
    );
    panelsToPreload(panelSidebarData(), opened, loaded).forEach(
      (panel, index) => {
        const timer = setTimeout(() => {
          this.preloadTimers.delete(timer);
          const current = this.getPanelData(panel.id);
          if (current?.keepAlive && !window.closed) {
            this.preloadPanel(current);
          }
        }, index * STARTUP_PRELOAD_STAGGER_MS);
        this.preloadTimers.add(timer);
      },
    );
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
    if (keepAlive) {
      this.cancelIdleUnload(panelId);
    } else if (panelId !== selectedPanelId()) {
      this.scheduleIdleUnload(panelId);
    }
  }

  public showPanel(panel: Panel): void {
    const browser = this.getBrowserElement(panel.id);
    if (browser) {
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

  public deletePanel(panelId: string) {
    this.unloadPanel(panelId);
    setPanelSidebarData((prev) => prev.filter((p) => p.id !== panelId));
  }

  public unloadPanel(panelId: string) {
    this.unloadBackgroundPanel(panelId);
    setSelectedPanelId(null);
  }

  /** Remove a panel's browser without changing which panel is shown. */
  public unloadBackgroundPanel(panelId: string) {
    this.cancelIdleUnload(panelId);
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

    const browser = this.getBrowserElement(panelId);
    if (browser) {
      browser.remove();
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

    // Toggle the userAgent property for the specified panel
    setPanelSidebarData((prev) =>
      prev.map((p) => p.id === panelId ? { ...p, userAgent: !p.userAgent } : p)
    );

    // Unload and reload the panel to apply the new user agent
    this.unloadPanel(panelId);
    this.changePanel(panelId);
  }
}
