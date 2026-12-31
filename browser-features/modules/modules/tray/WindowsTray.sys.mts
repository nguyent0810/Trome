/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Windows notification-area icon. Closing the last ordinary window hides it
 * instead, so chat panels keep receiving messages; the icon brings it back
 * and its menu quits.
 *
 * TrayIcon.sys.mts puts up the icon through Gecko; this side owns the
 * browser windows and the menu's contents. Hiding and showing windows still
 * calls Win32 through js-ctypes, only from JS, never as a callback.
 */

import {
  iconOutlivesClose,
  launchOnlyRestores,
  shouldHideOnClose,
} from "./tray-policy.ts";
import { TrayIcon } from "./TrayIcon.sys.mts";
import type { TrayMenuItem } from "./types.ts";

const { ctypes } = ChromeUtils.importESModule(
  "resource://gre/modules/ctypes.sys.mjs",
);
const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
);
const { I18nUtils } = ChromeUtils.importESModule(
  "resource://noraneko/modules/i18n/I18n-Utils.sys.mjs",
);

export const TRAY_ENABLED_PREF = "floorp.tray.enabled";
export const CLOSE_TO_TRAY_PREF = "floorp.tray.closeToTray";

const SW_HIDE = 0;
const SW_RESTORE = 9;

const MENU_OPEN = 1;
const MENU_CLOSE_TO_TRAY = 2;
const MENU_QUIT = 3;

type BrowserWindow = Window & {
  toolbar: { visible: boolean };
  docShell: nsIDocShell;
};

// js-ctypes values are untyped.
// deno-lint-ignore no-explicit-any
type CType = any;

function openWin32() {
  const user32 = ctypes.open("user32.dll");
  const { voidptr_t: PTR, int32_t: INT } = ctypes;
  const u = (name: string, ...types: CType[]) =>
    user32.declare(name, ctypes.winapi_abi, ...types);
  return {
    ShowWindow: u("ShowWindow", INT, PTR, INT),
    IsWindowVisible: u("IsWindowVisible", INT, PTR),
    SetForegroundWindow: u("SetForegroundWindow", INT, PTR),
  };
}

function toPointer(address: string): CType {
  return ctypes.voidptr_t(ctypes.UInt64(address));
}

function nativeHandle(win: BrowserWindow): CType {
  const base = win.docShell.treeOwner
    .QueryInterface!(Ci.nsIInterfaceRequestor)
    .getInterface!(Ci.nsIBaseWindow) as unknown as { nativeHandle: string };
  return toPointer(base.nativeHandle);
}

function translate(key: string, fallback: string): string {
  try {
    const text = I18nUtils.getTranslationProvider()?.t?.(key);
    return typeof text === "string" && text && text !== key ? text : fallback;
  } catch {
    return fallback;
  }
}

function brandName(): string {
  return Services.strings
    .createBundle("chrome://branding/locale/brand.properties")
    .GetStringFromName("brandShortName");
}

class WindowsTrayService {
  private win32: ReturnType<typeof openWin32> | null = null;
  private icon: TrayIcon | null = null;
  private iconUp = false;
  private started = false;
  private quitting = false;
  private watched = new WeakSet<BrowserWindow>();

  /** Windows may only hide while the icon is there to bring them back. */
  get active(): boolean {
    return this.iconUp;
  }

  /** Call once the first browser window has finished starting up. */
  init(): void {
    if (this.started || !Services.prefs.getBoolPref(TRAY_ENABLED_PREF, true)) {
      return;
    }
    this.started = true;
    this.win32 = openWin32();
    Services.obs.addObserver(this, "browser-delayed-startup-finished");
    Services.obs.addObserver(this, "domwindowclosed");
    Services.obs.addObserver(this, "quit-application");
    for (const win of this.browserWindows()) this.watch(win);
    this.addIcon();
  }

  /** Again after the icon went with the last browser window. */
  private addIcon(): void {
    if (this.icon || this.quitting) return;
    const icon = this.icon = new TrayIcon({
      exePath: Services.dirsvc.get("XREExeF", Ci.nsIFile).path,
      tooltip: brandName(),
      onActivate: () => this.restore(),
      menuItems: () => this.menuItems(),
      onCommand: (id) => this.onCommand(id),
    });
    icon.ready.then(
      () => this.iconUp = this.icon === icon,
      (error) => {
        console.error("[WindowsTray] No tray icon:", error);
        if (this.icon === icon) this.removeIcon();
      },
    );
  }

  observe(subject: unknown, topic: string): void {
    if (topic === "browser-delayed-startup-finished") {
      this.watch(subject as BrowserWindow);
      this.addIcon();
    } else if (topic === "domwindowclosed") {
      const closed = subject as Window;
      const isBrowser = closed.document?.documentElement?.getAttribute(
        "windowtype",
      ) === "navigator:browser";
      const othersOpen = this.browserWindows().some((win) =>
        (win as Window) !== closed
      );
      if (!iconOutlivesClose(isBrowser, othersOpen)) this.removeIcon();
    } else if (topic === "quit-application") {
      this.quitting = true;
      Services.obs.removeObserver(this, "browser-delayed-startup-finished");
      Services.obs.removeObserver(this, "domwindowclosed");
      Services.obs.removeObserver(this, "quit-application");
      this.removeIcon();
    }
  }

  private removeIcon(): void {
    this.iconUp = false;
    this.icon?.remove();
    this.icon = null;
  }

  private menuItems(): TrayMenuItem[] {
    return [
      {
        type: "item",
        id: MENU_OPEN,
        label: translate("tray.open", "Open Trome"),
      },
      {
        type: "item",
        id: MENU_CLOSE_TO_TRAY,
        label: translate("tray.closeToTray", "Keep running when closed"),
        checked: this.closeToTray,
      },
      { type: "separator" },
      {
        type: "item",
        id: MENU_QUIT,
        label: translate("tray.quit", "Quit Trome"),
      },
    ];
  }

  private onCommand(command: number): void {
    if (command === MENU_OPEN) {
      this.restore();
    } else if (command === MENU_CLOSE_TO_TRAY) {
      Services.prefs.setBoolPref(CLOSE_TO_TRAY_PREF, !this.closeToTray);
    } else if (command === MENU_QUIT) {
      // As File > Exit does: quit prompts and observers may cancel it.
      const cancel = Cc["@mozilla.org/supports-PRBool;1"].createInstance(
        Ci.nsISupportsPRBool,
      );
      Services.obs.notifyObservers(cancel, "quit-application-requested");
      if (!cancel.data) Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit!);
    }
  }

  private get closeToTray(): boolean {
    return Services.prefs.getBoolPref(CLOSE_TO_TRAY_PREF, true);
  }

  private browserWindows(): BrowserWindow[] {
    return [...Services.wm.getEnumerator("navigator:browser")].filter((
      win,
    ) => !(win as unknown as Window).closed) as unknown as BrowserWindow[];
  }

  private isShown(win: BrowserWindow): boolean {
    return !!this.win32?.IsWindowVisible(nativeHandle(win));
  }

  private isOrdinary(win: BrowserWindow): boolean {
    return win.toolbar.visible &&
      !win.document?.documentElement?.hasAttribute("floorp-ssb-window") &&
      !PrivateBrowsingUtils.isWindowPrivate(win);
  }

  private watch(win: BrowserWindow): void {
    if (this.watched.has(win)) return;
    this.watched.add(win);
    // The titlebar button and Ctrl+Shift+W run a command; Alt+F4 and the
    // taskbar send a close event.
    win.addEventListener("command", (event: Event) => {
      if ((event.target as Element | null)?.id === "cmd_closeWindow") {
        this.onClose(win, event);
      }
    }, true);
    win.addEventListener("close", (event: Event) => {
      if (event.target === win || event.target === win.document) {
        this.onClose(win, event);
      }
    }, true);
  }

  private onClose(win: BrowserWindow, event: Event): void {
    if (!this.active) return;
    try {
      const others = this.browserWindows().filter((other) => other !== win);
      if (
        !shouldHideOnClose(
          this.closeToTray,
          this.isOrdinary(win),
          others.some((other) => this.isOrdinary(other)),
        )
      ) {
        return;
      }
      this.hide(win);
    } catch (error) {
      // Never trap the user in a window that will not close.
      console.error("[WindowsTray] Failed to hide the window", error);
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  private hide(win: BrowserWindow): void {
    // Minimized first, so Gecko treats the window as in the background.
    win.minimize();
    this.win32!.ShowWindow(nativeHandle(win), SW_HIDE);
  }

  hiddenWindow(): BrowserWindow | null {
    if (!this.active) return null;
    return this.browserWindows().find((win) => !this.isShown(win)) ?? null;
  }

  /** Show the hidden window, else focus the latest one. */
  restore(): void {
    const hidden = this.hiddenWindow();
    if (hidden) {
      const handle = nativeHandle(hidden);
      this.win32!.ShowWindow(handle, SW_RESTORE);
      this.win32!.SetForegroundWindow(handle);
      hidden.focus();
      return;
    }
    const recent = Services.wm.getMostRecentWindow("navigator:browser") as
      | BrowserWindow
      | null;
    if (recent) {
      if (recent.windowState === recent.STATE_MINIMIZED) recent.restore();
      recent.focus();
    }
  }
}

export const WindowsTray = new WindowsTrayService();

/** Launching Trome again, or opening a link, brings the hidden window back. */
export class TrayCommandLineHandler {
  QueryInterface = ChromeUtils.generateQI(["nsICommandLineHandler"]);
  helpInfo = "";

  handle(cmdLine: nsICommandLine): void {
    const remote = cmdLine.state !==
      (Ci.nsICommandLine.STATE_INITIAL_LAUNCH as number);
    const hidden = WindowsTray.hiddenWindow() !== null;
    if (!remote || !hidden || cmdLine.findFlag("start-ssb", false) !== -1) {
      return;
    }
    WindowsTray.restore();
    if (launchOnlyRestores(hidden, remote, cmdLine.length)) {
      cmdLine.preventDefault = true;
    }
  }
}
