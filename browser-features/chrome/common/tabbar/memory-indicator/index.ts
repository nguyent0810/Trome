/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The memory line at the foot of the vertical tab column:
 * "1,9 GB · 2 thẻ, 3 app đang ngủ". Clicking it opens Settings ›
 * Performance.
 *
 * The line sits in `<sidebar-main>`'s light DOM with `slot="tabstrip"`, so
 * it is drawn right after `#vertical-tabs` without touching the customizable
 * tab strip.
 *
 * Cost: memory (`ChromeUtils.requestProcInfo`) is read at most every 30 s,
 * and only while this window is in front and the column is open; any other
 * time no timer runs. Counting sleeping tabs is a walk over this window's
 * tabs on tab events. The pref `trome.tabs.memoryIndicator` (default on)
 * removes the line and every listener.
 */

import i18next from "i18next";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import { countSleepingTabs } from "#features-chrome/common/tab/sleepIndicator/state.ts";
import { countSleepingApps, memoryIndicatorText } from "./format.ts";
import { canMeasure, MEASURE_INTERVAL_MS, measureDelayMs } from "./schedule.ts";
import type { RailEntryLike } from "./types.ts";
import style from "./style.css?inline";

export const MEMORY_INDICATOR_PREF = "trome.tabs.memoryIndicator";
const VERTICAL_TABS_PREF = "sidebar.verticalTabs";
const ELEMENT_ID = "trome-memory-indicator";
const STYLE_ID = "trome-memory-indicator-style";
const SETTINGS_URL = "about:hub#/features/performance";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

/** Tab events after which the number of sleeping tabs may differ. */
const TAB_EVENTS = [
  "TabOpen",
  "TabClose",
  "TabSelect",
  "TabBrowserDiscarded",
  "SSTabRestoring",
];

type RailWindow = {
  floorpPanelSidebarSnapshot?: () => readonly RailEntryLike[];
};

/** Resident memory of the parent and every child process, or -1. */
async function readResidentBytes(): Promise<number> {
  try {
    const info = await ChromeUtils.requestProcInfo();
    return (info.children ?? []).reduce(
      (total, child) => total + (child.memory ?? 0),
      info.memory ?? 0,
    );
  } catch (error) {
    console.error("[TromeMemoryIndicator] requestProcInfo failed:", error);
    return -1;
  }
}

function uiLocale(): string {
  return i18next.language || Services.locale.appLocaleAsBCP47 || "en-US";
}

export class TabMemoryIndicator {
  private button: HTMLButtonElement | null = null;
  private label: HTMLSpanElement | null = null;
  private residentBytes = -1;
  private lastMeasuredAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private measuring = false;
  private disposed = false;
  private mounted = false;
  private sidebarObserver: MutationObserver | null = null;
  private readonly onTabEvent = () => this.render();
  private readonly onActivityChange = () => this.reschedule();
  private readonly onPrefChange = () => this.sync();
  private readonly onUnload = () => this.dispose();

  constructor() {
    // onCleanup only runs on hot reload; a closing window must drop the
    // pref observers too, or the window leaks.
    globalThis.addEventListener("unload", this.onUnload, { once: true });
    Services.prefs.addObserver(MEMORY_INDICATOR_PREF, this.onPrefChange);
    Services.prefs.addObserver(VERTICAL_TABS_PREF, this.onPrefChange);
    addI18nObserver(() => {
      if (!this.disposed) this.render();
    });
    this.sync();
  }

  private get enabled(): boolean {
    return Services.prefs.getBoolPref(MEMORY_INDICATOR_PREF, true);
  }

  /** Mounts or unmounts the line to match the prefs. */
  private sync(): void {
    if (this.disposed) return;
    const wanted = this.enabled &&
      Services.prefs.getBoolPref(VERTICAL_TABS_PREF, false);
    if (wanted && !this.mounted) {
      this.mount();
    } else if (!wanted && this.mounted) {
      this.unmount();
    }
  }

  private sidebarMain(): Element | null {
    return document.querySelector("sidebar-main");
  }

  private mount(): void {
    const sidebarMain = this.sidebarMain();
    if (!sidebarMain) {
      // The sidebar may not be built yet at startup: try again once it is.
      const controller = (window as unknown as {
        SidebarController?: { promiseInitialized?: Promise<unknown> };
      }).SidebarController;
      void controller?.promiseInitialized?.then(() => this.sync());
      return;
    }
    if (!document.getElementById(STYLE_ID)) {
      const styleElement = document.createElement("style");
      styleElement.id = STYLE_ID;
      styleElement.textContent = style;
      document.head?.appendChild(styleElement);
    }
    const button = document.createElementNS(
      XHTML_NS,
      "button",
    ) as HTMLButtonElement;
    button.id = ELEMENT_ID;
    button.setAttribute("slot", "tabstrip");
    button.type = "button";
    const icon = document.createElementNS(XHTML_NS, "span") as HTMLSpanElement;
    icon.className = "trome-memory-icon";
    icon.setAttribute("aria-hidden", "true");
    const label = document.createElementNS(
      XHTML_NS,
      "span",
    ) as HTMLSpanElement;
    label.className = "trome-memory-label";
    button.append(icon, label);
    button.addEventListener("click", () => this.openSettings());
    sidebarMain.appendChild(button);
    this.button = button;
    this.label = label;
    this.mounted = true;

    for (const type of TAB_EVENTS) {
      globalThis.addEventListener(type, this.onTabEvent);
    }
    globalThis.addEventListener("activate", this.onActivityChange);
    globalThis.addEventListener("deactivate", this.onActivityChange);
    document.addEventListener("visibilitychange", this.onActivityChange);
    this.sidebarObserver = new MutationObserver(this.onActivityChange);
    this.sidebarObserver.observe(sidebarMain, {
      attributes: true,
      attributeFilter: ["expanded", "hidden"],
    });
    this.render();
    this.reschedule();
  }

  private unmount(): void {
    this.clearTimer();
    for (const type of TAB_EVENTS) {
      globalThis.removeEventListener(type, this.onTabEvent);
    }
    globalThis.removeEventListener("activate", this.onActivityChange);
    globalThis.removeEventListener("deactivate", this.onActivityChange);
    document.removeEventListener("visibilitychange", this.onActivityChange);
    this.sidebarObserver?.disconnect();
    this.sidebarObserver = null;
    this.button?.remove();
    this.button = null;
    this.label = null;
    document.getElementById(STYLE_ID)?.remove();
    this.mounted = false;
  }

  private columnOpen(): boolean {
    const sidebarMain = this.sidebarMain();
    return Boolean(
      sidebarMain && sidebarMain.hasAttribute("expanded") &&
        !sidebarMain.hasAttribute("hidden"),
    );
  }

  /** In front and not minimized or covered (when Gecko tracks occlusion). */
  private windowActive(): boolean {
    if (document.hidden) return false;
    try {
      return Services.focus.activeWindow === (window as unknown);
    } catch {
      return document.hasFocus();
    }
  }

  /**
   * Arms the next reading when the line can be seen, and stops the timer
   * when it cannot.
   */
  private reschedule(): void {
    this.clearTimer();
    if (this.disposed || !this.mounted) return;
    const gate = {
      enabled: this.enabled,
      windowActive: this.windowActive(),
      columnOpen: this.columnOpen(),
    };
    if (!canMeasure(gate)) return;
    const delay = measureDelayMs(this.lastMeasuredAt, Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.measure();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async measure(): Promise<void> {
    if (this.measuring || this.disposed) return;
    this.measuring = true;
    try {
      this.lastMeasuredAt = Date.now();
      this.residentBytes = await readResidentBytes();
      this.render();
    } finally {
      this.measuring = false;
      // The next reading in MEASURE_INTERVAL_MS, if still seen.
      if (!this.disposed && this.lastMeasuredAt > 0) {
        this.reschedule();
      }
    }
  }

  private render(): void {
    if (!this.button || !this.label) return;
    const t = (key: string, vars?: Record<string, string | number>) =>
      i18next.t(key, vars ?? {}) as string;
    const text = memoryIndicatorText(
      {
        residentBytes: this.residentBytes,
        sleepingTabs: countSleepingTabs(globalThis.gBrowser.tabs),
        sleepingApps: countSleepingApps(
          (window as unknown as RailWindow).floorpPanelSidebarSnapshot,
        ),
      },
      t,
      uiLocale(),
    );
    this.label.textContent = text || t("tromeMemory.measuring");
    this.button.title = t("tromeMemory.tooltip");
  }

  private openSettings(): void {
    try {
      (window as unknown as {
        switchToTabHavingURI: (
          uri: nsIURI,
          openNew: boolean,
          params: Record<string, unknown>,
        ) => boolean;
      }).switchToTabHavingURI(Services.io.newURI(SETTINGS_URL), true, {
        ignoreFragment: "whenComparingAndReplace",
        triggeringPrincipal: Services.scriptSecurityManager
          .getSystemPrincipal(),
      });
    } catch (error) {
      console.error("[TromeMemoryIndicator] Failed to open settings:", error);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    globalThis.removeEventListener("unload", this.onUnload);
    this.unmount();
    this.disposed = true;
    Services.prefs.removeObserver(MEMORY_INDICATOR_PREF, this.onPrefChange);
    Services.prefs.removeObserver(VERTICAL_TABS_PREF, this.onPrefChange);
  }
}

export { MEASURE_INTERVAL_MS };
