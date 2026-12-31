/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Compact mode ("Chế độ gọn"), Trome's take on Floorp's Zen mode: the
 * toolbars and the tab column slide away, and come back while the pointer is
 * at the top or the column's edge of the window. The app rail stays, so
 * unread badges stay in view.
 *
 * Off costs nothing: no pointer, focus or mutation listener and no timer
 * exist until compact mode turns on in that window.
 */

import { type Accessor, createSignal, type Setter } from "solid-js";
import { addI18nObserver } from "#i18n/config-browser-chrome.ts";
import i18next from "i18next";
import zenModeStyle from "./zen-mode.css?inline";
import { edgeActions } from "./edges.ts";
import type { CompactLayout, EdgeAction, EdgeReveal } from "./types.ts";

export const ZEN_MODE_PREF = "floorp.zenmode.enabled";
export const ZEN_MODE_STYLE_ID = "floorp-zen-mode-style";

/** How long a revealed part lingers after the pointer leaves it. */
export const ZEN_MODE_HIDE_DELAY_MS = 1000;

const ZEN_MODE_ATTRIBUTES = [
  "zenmode",
  "zenmode-reveal-top",
  "zenmode-reveal-bottom",
  "zenmode-reveal-side",
  "zenmode-column",
] as const;

type Part = keyof EdgeReveal;

const REVEAL_ATTRIBUTE: Record<Part, string> = {
  top: "zenmode-reveal-top",
  side: "zenmode-reveal-side",
  bottom: "zenmode-reveal-bottom",
};

type BrowserWindowWithZenController = Window & {
  __floorpZenModeController?: ZenModeController;
};

type ControllerDestroyedCallback = (controller: ZenModeController) => void;

function readPersistedSeed(): boolean {
  try {
    return typeof Services !== "undefined"
      ? Services.prefs.getBoolPref(ZEN_MODE_PREF, false)
      : false;
  } catch {
    return false;
  }
}

function persistSeed(enabled: boolean): void {
  try {
    Services.prefs.setBoolPref(ZEN_MODE_PREF, enabled);
  } catch (error) {
    console.error("[zen-mode] Failed to persist compact mode seed:", error);
  }
}

/**
 * The window edge the tab column sits on: Firefox's sidebar position,
 * mirrored in a right-to-left locale.
 */
function readColumnSide(): "left" | "right" {
  try {
    const start = Services.prefs.getBoolPref("sidebar.position_start", true);
    const rtl = Services.locale.isAppLocaleRTL;
    return start !== rtl ? "left" : "right";
  } catch {
    return "left";
  }
}

/**
 * Owns every piece of compact mode state and chrome integration for one
 * browser window. The preference is read once, at construction, and is never
 * observed.
 */
export class ZenModeController {
  public readonly enabled: Accessor<boolean>;

  private readonly setEnabledSignal: Setter<boolean>;
  private readonly document: Document;
  private readonly root: HTMLElement;
  private readonly onDestroyed: ControllerDestroyedCallback;

  private destroyed = false;
  /** Pointer and focus listeners are attached only while compact mode is on. */
  private listening = false;
  /**
   * Focus is in the toolbars (the urlbar after Esc closed its results): they
   * stay until focus leaves, or the user would type into a hidden urlbar.
   */
  private toolbarFocused = false;
  private styleElement: HTMLStyleElement | null = null;
  private urlbarObserver: MutationObserver | null = null;
  private customizationTarget: EventTarget | null = null;
  private columnSide: "left" | "right" = "left";

  private readonly hideTimers: Record<Part, number | null> = {
    top: null,
    side: null,
    bottom: null,
  };

  constructor(
    public readonly targetWindow: Window,
    onDestroyed: ControllerDestroyedCallback,
  ) {
    const targetDocument = targetWindow.document;
    const root = targetDocument?.documentElement as HTMLElement | null;
    if (!targetDocument || !root) {
      throw new Error("Compact mode requires a browser window document");
    }

    this.document = targetDocument;
    this.root = root;
    this.onDestroyed = onDestroyed;

    const [enabled, setEnabled] = createSignal(readPersistedSeed());
    this.enabled = enabled;
    this.setEnabledSignal = setEnabled;

    try {
      this.initialize();
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  /** Toggle from a menu, toolbar button, key, palette or mouse gesture. */
  public toggleFromUser(): boolean {
    return this.setEnabledFromUser(!this.enabled());
  }

  /** Set from an explicit user action and persist only the future-window seed. */
  public setEnabledFromUser(enabled: boolean): boolean {
    if (this.destroyed) {
      return this.enabled();
    }

    this.setLocalEnabled(enabled);
    persistSeed(enabled);
    return enabled;
  }

  /** Toolbar customization is intentionally local and non-persistent. */
  public disableForCustomization(): void {
    if (!this.destroyed) {
      this.setLocalEnabled(false);
    }
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;

    this.setListening(false);
    this.targetWindow.removeEventListener("unload", this.handleWindowUnload);
    this.setCustomizationTarget(null);

    for (const attribute of ZEN_MODE_ATTRIBUTES) {
      this.root.removeAttribute(attribute);
    }

    this.styleElement?.remove();
    this.styleElement = null;

    this.onDestroyed(this);
  }

  private initialize(): void {
    this.ensureStyleElement();
    this.targetWindow.addEventListener("unload", this.handleWindowUnload, {
      once: true,
    });
    // Reading Gecko's lazy gNavToolbox getter before the parser creates the
    // toolbox would cache null for the rest of this window's startup.
    this.setCustomizationTarget(
      this.document.getElementById("navigator-toolbox"),
    );
    this.applyEnabledState(this.enabled());
  }

  private setLocalEnabled(enabled: boolean): void {
    this.setEnabledSignal(enabled);
    this.applyEnabledState(enabled);
  }

  private applyEnabledState(enabled: boolean): void {
    if (enabled) {
      this.ensureStyleElement();
      this.setCustomizationTarget(
        this.document.getElementById("navigator-toolbox"),
      );
      this.columnSide = readColumnSide();
      this.root.setAttribute("zenmode-column", this.columnSide);
      this.root.setAttribute("zenmode", "");
      this.setListening(true);
      return;
    }

    this.setListening(false);
    for (const attribute of ZEN_MODE_ATTRIBUTES) {
      this.root.removeAttribute(attribute);
    }
  }

  /** Attaches the pointer, focus and urlbar watchers, or removes them all. */
  private setListening(on: boolean): void {
    if (on === this.listening) return;
    this.listening = on;
    const win = this.targetWindow;
    if (on) {
      win.addEventListener("mousemove", this.handleMouseMove);
      this.document.addEventListener("focusin", this.handleUrlbarFocusIn);
      this.document.addEventListener("focusout", this.handleUrlbarFocusOut);
      this.observeUrlbar();
      return;
    }
    win.removeEventListener("mousemove", this.handleMouseMove);
    this.document.removeEventListener("focusin", this.handleUrlbarFocusIn);
    this.document.removeEventListener("focusout", this.handleUrlbarFocusOut);
    this.urlbarObserver?.disconnect();
    this.urlbarObserver = null;
    this.toolbarFocused = false;
    for (const part of ["top", "side", "bottom"] as const) {
      this.clearHideTimer(part);
    }
  }

  /** A closing urlbar view lets the toolbars go; only its `open` is watched. */
  private observeUrlbar(): void {
    const urlbar = this.document.getElementById("urlbar");
    const MutationObserverConstructor = this.targetWindow.MutationObserver;
    if (!urlbar || typeof MutationObserverConstructor !== "function") return;
    const observer = new MutationObserverConstructor(() => {
      if (!this.listening) return;
      if (urlbar.hasAttribute("open")) {
        // Results opened by typing: the toolbars must be in view.
        this.reveal("top");
      } else if (this.root.hasAttribute(REVEAL_ATTRIBUTE.top)) {
        this.scheduleHide("top");
      }
    });
    observer.observe(urlbar, { attributes: true, attributeFilter: ["open"] });
    this.urlbarObserver = observer;
  }

  private ensureStyleElement(): void {
    if (this.styleElement?.isConnected) {
      return;
    }

    const existing = this.document.getElementById(ZEN_MODE_STYLE_ID);
    if (existing?.localName === "style") {
      this.styleElement = existing as HTMLStyleElement;
      this.styleElement.textContent = zenModeStyle;
      return;
    }

    const style = this.document.createElement("style");
    style.id = ZEN_MODE_STYLE_ID;
    style.setAttribute("data-floorp-zen-mode-owned", "true");
    style.textContent = zenModeStyle;
    (this.document.head ?? this.root).appendChild(style);
    this.styleElement = style;
  }

  private readonly handleWindowUnload = (): void => {
    destroyZenModeForWindow(this.targetWindow, this);
  };

  private readonly handleCustomizationStarting = (): void => {
    this.disableForCustomization();
  };

  private setCustomizationTarget(target: EventTarget | null): void {
    if (this.customizationTarget === target) {
      return;
    }

    this.customizationTarget?.removeEventListener(
      "customizationstarting",
      this.handleCustomizationStarting,
    );
    this.customizationTarget = target;
    this.customizationTarget?.addEventListener(
      "customizationstarting",
      this.handleCustomizationStarting,
    );
  }

  /** A menu or panel of this window is open, so nothing may slide away. */
  private isOwnedPopupOpen(): boolean {
    const selectors = [
      "#navigator-toolbox menupopup[open]",
      "#navigator-toolbox panel[open]",
      "#sidebar-container menupopup[open]",
      "#mainPopupSet menupopup[open]",
      "#mainPopupSet panel[open]",
    ];
    return selectors.some((selector) => {
      const popup = this.document.querySelector(selector) as Element | null;
      return popup?.ownerDocument === this.document;
    });
  }

  private isUrlbarOpen(): boolean {
    return this.document.getElementById("urlbar")?.hasAttribute("open") ??
      false;
  }

  /** The node is in the toolbars or the urlbar (a top-layer popover). */
  private isInToolbars(target: EventTarget | null): boolean {
    const node = target as Node | null;
    if (!node || node.ownerDocument !== this.document) {
      return false;
    }
    return ["navigator-toolbox", "urlbar"].some((id) => {
      const element = this.document.getElementById(id);
      return element !== null && (element === node || element.contains(node));
    });
  }

  private isRevealed(part: Part): boolean {
    return this.root.hasAttribute(REVEAL_ATTRIBUTE[part]);
  }

  private reveal(part: Part): void {
    this.clearHideTimer(part);
    this.root.setAttribute(REVEAL_ATTRIBUTE[part], "");
  }

  /** Hides `part` after the delay, unless a menu or the urlbar holds it. */
  private scheduleHide(part: Part): void {
    if (this.hideTimers[part] !== null) return;
    this.hideTimers[part] = this.targetWindow.setTimeout(() => {
      this.hideTimers[part] = null;
      if (!this.listening || this.destroyed) return;
      // Focus leaving the toolbars schedules the hide again; no polling.
      if (part === "top" && this.toolbarFocused) return;
      const held = this.isOwnedPopupOpen() ||
        (part === "top" && this.isUrlbarOpen());
      if (held) {
        this.scheduleHide(part);
        return;
      }
      this.root.removeAttribute(REVEAL_ATTRIBUTE[part]);
    }, ZEN_MODE_HIDE_DELAY_MS);
  }

  private clearHideTimer(part: Part): void {
    const timer = this.hideTimers[part];
    if (timer !== null) {
      this.targetWindow.clearTimeout(timer);
      this.hideTimers[part] = null;
    }
  }

  private apply(part: Part, action: EdgeAction): void {
    switch (action) {
      case "reveal":
        this.reveal(part);
        break;
      case "stay":
        this.clearHideTimer(part);
        break;
      case "hide":
        this.scheduleHide(part);
        break;
      case "none":
        break;
    }
  }

  /** Reads only what a revealed part needs: hidden parts cost no layout. */
  private readLayout(revealed: EdgeReveal): CompactLayout {
    const rect = (id: string) =>
      this.document.getElementById(id)?.getBoundingClientRect() ?? null;
    const column = revealed.side ? rect("sidebar-container") : null;
    return {
      width: this.targetWindow.innerWidth,
      height: this.targetWindow.innerHeight,
      columnSide: this.columnSide,
      toolboxBottom: revealed.top
        ? rect("navigator-toolbox")?.bottom ?? null
        : null,
      columnInnerEdge: column
        ? (this.columnSide === "left" ? column.right : column.left)
        : null,
      statusbarTop: revealed.bottom
        ? rect("nora-statusbar")?.top ?? null
        : null,
    };
  }

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.listening || this.destroyed) {
      return;
    }
    const revealed: EdgeReveal = {
      top: this.isRevealed("top"),
      side: this.isRevealed("side"),
      bottom: this.isRevealed("bottom"),
    };
    const actions = edgeActions(
      { x: event.clientX, y: event.clientY, buttons: event.buttons ?? 0 },
      this.readLayout(revealed),
      revealed,
    );
    this.apply("top", actions.top);
    this.apply("side", actions.side);
    this.apply("bottom", actions.bottom);
  };

  private readonly handleUrlbarFocusIn = (event: FocusEvent): void => {
    if (!this.isInToolbars(event.target)) {
      return;
    }
    this.toolbarFocused = true;
    this.reveal("top");
  };

  private readonly handleUrlbarFocusOut = (event: FocusEvent): void => {
    if (
      !this.isInToolbars(event.target) || this.isInToolbars(event.relatedTarget)
    ) {
      return;
    }
    this.toolbarFocused = false;
    this.scheduleHide("top");
  };
}

const zenModeControllers = new Map<Window, ZenModeController>();

function getAttachedWindowController(
  win: Window,
): ZenModeController | undefined {
  const controller = (win as BrowserWindowWithZenController)
    .__floorpZenModeController;
  if (!controller || controller.isDestroyed()) {
    return undefined;
  }
  return controller;
}

export function attachZenModeToWindow(win: Window): ZenModeController | null {
  if (!win || win.closed === true || !win.document?.documentElement) {
    return null;
  }

  // Mouse gestures may be owned by the first browser window's module context.
  // Keep the authoritative controller on the addressed Window so another
  // context routes to the same signal instead of creating a duplicate.
  const attached = getAttachedWindowController(win);
  if (attached) {
    return attached;
  }

  const existing = zenModeControllers.get(win);
  if (existing && !existing.isDestroyed()) {
    return existing;
  }

  let controller: ZenModeController;
  try {
    controller = new ZenModeController(win, (destroyedController) => {
      if (zenModeControllers.get(win) === destroyedController) {
        zenModeControllers.delete(win);
      }
      const markedWindow = win as BrowserWindowWithZenController;
      if (markedWindow.__floorpZenModeController === destroyedController) {
        try {
          delete markedWindow.__floorpZenModeController;
        } catch {
          markedWindow.__floorpZenModeController = undefined;
        }
      }
    });
  } catch (error) {
    console.error("[zen-mode] Failed to attach window controller:", error);
    return null;
  }

  zenModeControllers.set(win, controller);
  (win as BrowserWindowWithZenController).__floorpZenModeController =
    controller;
  return controller;
}

export function getZenModeController(
  win: Window,
): ZenModeController | undefined {
  const controller = getAttachedWindowController(win) ??
    zenModeControllers.get(win);
  return controller?.isDestroyed() ? undefined : controller;
}

export function toggleZenModeForWindow(win: Window): boolean | null {
  return attachZenModeToWindow(win)?.toggleFromUser() ?? null;
}

export function destroyZenModeForWindow(
  win: Window,
  expectedController?: ZenModeController,
): void {
  const controller = getAttachedWindowController(win) ??
    zenModeControllers.get(win);
  if (
    !controller || (expectedController && controller !== expectedController)
  ) {
    return;
  }
  controller.destroy();
}

const menuLabel = () =>
  i18next.t("zen-mode.compact-menu-label", { defaultValue: "Compact Mode" });

export function ZenModeMenuElement(props: { targetWindow: Window }) {
  const controller = attachZenModeToWindow(props.targetWindow);
  const [label, setLabel] = createSignal(menuLabel());

  addI18nObserver(() => {
    setLabel(menuLabel());
  });

  const handleCommand = (event?: Event) => {
    const menuitem = event?.currentTarget as Element | null;
    const owningWindow = menuitem?.ownerDocument?.defaultView as Window | null;
    toggleZenModeForWindow(owningWindow ?? props.targetWindow);
  };

  return (
    <xul:menuitem
      label={label()}
      type="checkbox"
      id="toggle_zenmode"
      data-floorp-context-menu-key="floorp.zen-mode.toggle"
      checked={controller?.enabled() || undefined}
      onCommand={handleCommand}
      accesskey="Z"
    />
  );
}

/** The `<key>` that toggles compact mode: Ctrl+Alt+C (Cmd+Option+C). */
export const COMPACT_MODE_KEY_ID = "key_tromeCompactMode";

/**
 * Adds the compact mode key to the window's keyset. A XUL key costs nothing
 * until pressed, unlike a keydown listener. Returns its removal.
 */
export function installCompactModeKey(win: Window): () => void {
  const doc = win.document;
  const keyset = doc.getElementById("mainKeyset");
  if (!keyset) return () => {};
  doc.getElementById(COMPACT_MODE_KEY_ID)?.remove();
  const key = doc.createXULElement("key");
  key.id = COMPACT_MODE_KEY_ID;
  key.setAttribute("key", "C");
  key.setAttribute("modifiers", "accel,alt");
  const onCommand = () => {
    toggleZenModeForWindow(win);
  };
  key.addEventListener("command", onCommand);
  keyset.appendChild(key);
  return () => {
    key.removeEventListener("command", onCommand);
    key.remove();
  };
}
