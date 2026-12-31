/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Windows notification-area icon. Closing the last ordinary window hides it
 * instead, so chat panels keep receiving messages; the icon brings it back
 * and its menu quits.
 *
 * Gecko has no tray API on Windows, so this calls Win32 through js-ctypes.
 * TrayWorker.sys.mts owns the icon on its own thread; this side owns the
 * browser windows and the menu's contents.
 */

import { launchOnlyRestores, shouldHideOnClose } from "./tray-policy.ts";
import {
  type TrayWorkerEvent,
  type TrayWorkerInit,
  WM_TRAY_CLOSE,
  WM_TRAY_MENU,
} from "./types.ts";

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

const WORKER_URL = "resource://noraneko/modules/tray/TrayWorker.sys.mjs";

const SW_HIDE = 0;
const SW_RESTORE = 9;
const MF_STRING = 0x0;
const MF_CHECKED = 0x8;
const MF_SEPARATOR = 0x800;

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
  const {
    voidptr_t: PTR,
    int32_t: INT,
    uint32_t: UINT,
    uintptr_t: WPARAM,
    intptr_t: LPARAM,
  } = ctypes;
  const WSTR = ctypes.char16_t.ptr;
  const u = (name: string, ...types: CType[]) =>
    user32.declare(name, ctypes.winapi_abi, ...types);
  return {
    PostMessageW: u("PostMessageW", INT, PTR, UINT, WPARAM, LPARAM),
    ShowWindow: u("ShowWindow", INT, PTR, INT),
    IsWindowVisible: u("IsWindowVisible", INT, PTR),
    SetForegroundWindow: u("SetForegroundWindow", INT, PTR),
    CreatePopupMenu: u("CreatePopupMenu", PTR),
    AppendMenuW: u("AppendMenuW", INT, PTR, UINT, WPARAM, WSTR),
    DestroyMenu: u("DestroyMenu", INT, PTR),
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
  private worker: Worker | null = null;
  /** The worker's window; set while the icon is up. */
  private trayWindow: CType = null;
  private menu: CType = null;
  private quitting = false;

  /** Windows may only hide while the icon is there to bring them back. */
  get active(): boolean {
    return this.trayWindow !== null;
  }

  init(): void {
    if (this.worker || !Services.prefs.getBoolPref(TRAY_ENABLED_PREF, true)) {
      return;
    }
    this.win32 = openWin32();
    this.worker = new ChromeWorker(WORKER_URL, { type: "module" });
    this.worker.onmessage = (event: MessageEvent<TrayWorkerEvent>) =>
      this.onWorkerEvent(event.data);
    this.worker.onerror = (event: ErrorEvent) => {
      console.error("[WindowsTray] Worker failed:", event.message);
      this.trayWindow = null;
    };
    this.worker.postMessage(
      {
        exePath: Services.dirsvc.get("XREExeF", Ci.nsIFile).path,
        tooltip: brandName(),
      } satisfies TrayWorkerInit,
    );
    Services.obs.addObserver(this, "browser-delayed-startup-finished");
    Services.obs.addObserver(this, "quit-application");
    for (const win of this.browserWindows()) this.watch(win);
  }

  observe(subject: unknown, topic: string): void {
    if (topic === "browser-delayed-startup-finished") {
      this.watch(subject as BrowserWindow);
    } else if (topic === "quit-application") {
      Services.obs.removeObserver(this, "browser-delayed-startup-finished");
      Services.obs.removeObserver(this, "quit-application");
      this.quitting = true;
      this.closeWorker();
    }
  }

  /** The worker blocks in its message loop, so it must be told to leave. */
  private closeWorker(): void {
    if (this.trayWindow) {
      this.win32!.PostMessageW(this.trayWindow, WM_TRAY_CLOSE, 0, 0);
      this.trayWindow = null;
    }
  }

  private onWorkerEvent(event: TrayWorkerEvent): void {
    switch (event.type) {
      case "ready":
        this.trayWindow = toPointer(event.hwnd);
        if (this.quitting) this.closeWorker();
        break;
      case "failed":
        console.error("[WindowsTray] No tray icon:", event.message);
        this.trayWindow = null;
        break;
      case "activate":
        this.restore();
        break;
      case "menu":
        this.openMenu();
        break;
      case "menu-closed":
        this.onMenuClosed(event.command);
        break;
    }
  }

  private openMenu(): void {
    const w = this.win32!;
    if (!this.trayWindow || this.menu) return;
    const menu = this.menu = w.CreatePopupMenu();
    w.AppendMenuW(
      menu,
      MF_STRING,
      MENU_OPEN,
      translate("tray.open", "Open Trome"),
    );
    w.AppendMenuW(
      menu,
      MF_STRING | (this.closeToTray ? MF_CHECKED : 0),
      MENU_CLOSE_TO_TRAY,
      translate("tray.closeToTray", "Keep running when closed"),
    );
    w.AppendMenuW(menu, MF_SEPARATOR, 0, null);
    w.AppendMenuW(
      menu,
      MF_STRING,
      MENU_QUIT,
      translate("tray.quit", "Quit Trome"),
    );
    w.PostMessageW(
      this.trayWindow,
      WM_TRAY_MENU,
      ctypes.cast(menu, ctypes.uintptr_t),
      0,
    );
  }

  private onMenuClosed(command: number): void {
    if (this.menu) {
      this.win32!.DestroyMenu(this.menu);
      this.menu = null;
    }
    if (command === MENU_OPEN) {
      this.restore();
    } else if (command === MENU_CLOSE_TO_TRAY) {
      Services.prefs.setBoolPref(CLOSE_TO_TRAY_PREF, !this.closeToTray);
    } else if (command === MENU_QUIT) {
      Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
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
