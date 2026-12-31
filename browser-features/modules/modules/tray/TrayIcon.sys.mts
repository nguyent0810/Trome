/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The Windows notification-area icon, through Gecko's own
 * nsISystemStatusBar (widget/windows/SystemStatusBar.cpp).
 *
 * Gecko owns the icon's window, so its message pump delivers the clicks:
 * nothing polls, no thread blocks and no JS runs as a window procedure. (A
 * worker with its own GetMessageW loop never returned to its event loop, so
 * about:memory waited on it forever; a js-ctypes window procedure crashes
 * when Gecko's pump calls it.)
 *
 * Gecko shows the menu as a XUL popup, and refuses popups of a minimized
 * window, which is what a window hidden to the tray is. So the menu lives in
 * a window of its own that is never shown, nor minimized. Services.appShell
 * has no hidden window on Windows to use instead.
 */

import type { TrayIconOptions, TrayMenuItem } from "./types.ts";

type StatusBar = {
  addItem(menu: Element): void;
  removeItem(menu: Element): void;
};

function statusBar(): StatusBar {
  return Cc["@mozilla.org/widget/systemstatusbar;1"].getService(
    Ci.nsISystemStatusBar,
  ) as unknown as StatusBar;
}

/** The executable's own icon, as the taskbar shows it. */
function exeIconURL(exePath: string): string {
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(exePath);
  return `moz-icon://${Services.io.newFileURI(file).spec}?size=32`;
}

/** A blank chrome page that loads the system menu styles. */
const HOST_URL = "chrome://noraneko-skin/content/trome/tray/tray-host.xhtml";

/**
 * A top-level chrome window that is never shown. Like macOS's hidden window
 * it stays out of the window mediator: toolkit counts the windows there to
 * decide whether closing one quits (closeWindow in globalOverlay.js).
 */
async function openHostWindow(): Promise<[nsIAppWindow, Window]> {
  const appWindow = Services.appShell.createTopLevelWindow(
    null as unknown as nsIAppWindow,
    Services.io.newURI(HOST_URL),
    Ci.nsIWebBrowserChrome.CHROME_DEFAULT!,
    1,
    1,
  );
  Services.appShell.unregisterTopLevelWindow(appWindow);
  const win = appWindow.docShell!.domWindow as Window & {
    windowRoot: EventTarget;
  };
  // The window starts on about:blank; its root sees the real page's load.
  await new Promise<void>((resolve) => {
    const onLoad = () => {
      if (win.document.documentURI !== HOST_URL) return;
      win.windowRoot.removeEventListener("load", onLoad, true);
      resolve();
    };
    win.windowRoot.addEventListener("load", onLoad, true);
  });
  return [appWindow, win];
}

export class TrayIcon {
  /** Out of the mediator nothing else holds it, so this keeps it open. */
  private appWindow: nsIAppWindow | null = null;
  private host: Window | null = null;
  private menu: Element | null = null;
  private popup: Element | null = null;
  private closed = false;

  /** Resolves once the icon is up; rejects if it cannot be added. */
  readonly ready: Promise<void>;

  constructor(private options: TrayIconOptions) {
    this.ready = this.open();
  }

  private async open(): Promise<void> {
    const [appWindow, host] = await openHostWindow();
    if (this.closed) {
      host.close();
      return;
    }
    this.appWindow = appWindow;
    this.host = host;
    const doc = host.document;
    const menu = this.menu = doc.createXULElement("menu");
    menu.setAttribute("label", this.options.tooltip);
    menu.setAttribute("image", exeIconURL(this.options.exePath));
    // Left clicks then fire systemstatusbarclick instead of opening the menu.
    menu.setAttribute("contextmenu", "_");
    menu.addEventListener("systemstatusbarclick", () => {
      this.options.onActivate();
    });
    const popup = this.popup = doc.createXULElement("menupopup");
    popup.addEventListener("popupshowing", () => this.fillMenu());
    popup.addEventListener("command", (event: Event) => {
      const id = Number((event.target as Element).getAttribute("value"));
      if (id) this.options.onCommand(id);
    });
    menu.appendChild(popup);
    doc.documentElement!.appendChild(menu);
    statusBar().addItem(menu);
  }

  /** Built as it opens, so labels and checks are current. */
  private fillMenu(): void {
    const doc = this.host!.document;
    const items = this.options.menuItems().map((item: TrayMenuItem) => {
      if (item.type === "separator") {
        return doc.createXULElement("menuseparator");
      }
      const element = doc.createXULElement("menuitem");
      element.setAttribute("label", item.label);
      element.setAttribute("value", String(item.id));
      if (item.checked !== undefined) {
        element.setAttribute("type", "checkbox");
        if (item.checked) element.setAttribute("checked", "true");
      }
      return element;
    });
    this.popup!.replaceChildren(...items);
  }

  /** Removes the icon and closes its window. Safe to call twice. */
  remove(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.menu) {
      try {
        statusBar().removeItem(this.menu);
      } catch (error) {
        console.error("[TrayIcon] Failed to remove the icon", error);
      }
      this.menu = null;
      this.popup = null;
    }
    this.host?.close();
    this.host = null;
    this.appWindow = null;
  }
}
