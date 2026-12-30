// SPDX-License-Identifier: MPL-2.0

import i18next from "i18next";
import { splitSelectedWith } from "#features-chrome/common/split-view/utils/split-entry.ts";
import type { EntryGBrowser, EntryTab } from "#features-chrome/common/split-view/utils/split-entry.ts";
import { tabSourceFor } from "./policy.ts";
import type { PeekOpenOptions, PeekView, PeekViewActions } from "./types.ts";

export const PEEK_ROOT_ID = "trome-peek";
/** Set on #tabbrowser-tabbox while a sheet is shown (positions the sheet). */
export const PEEK_HOST_ATTR = "trome-peek-open";
const CLOSE_MS = 120;

type PeekBrowser = XULBrowserElement & {
  loadURI(uri: nsIURI, params: { triggeringPrincipal: nsIPrincipal }): void;
  readonly isRemoteBrowser: boolean;
  readonly remoteType: string | null;
  readonly currentURI: nsIURI | null;
  readonly contentTitle: string;
  readonly contentPrincipal: nsIPrincipal | null;
  readonly policyContainer: object | null;
  webProgress: {
    addProgressListener(listener: object, mask: number): void;
    removeProgressListener(listener: object): void;
  } | null;
  browsingContext: { usePrivateBrowsing: boolean } | null;
};

type PeekTab = EntryTab & XULElement & { linkedBrowser: PeekBrowser };

type PeekGBrowser = EntryGBrowser & {
  selectedTab: PeekTab;
  selectedBrowser: PeekBrowser & { getAttribute(name: string): string | null };
  addTab(url: string, params: Record<string, unknown>): PeekTab;
  setTabTitle(tab: PeekTab): void;
  removeTab(tab: PeekTab): void;
};

function t(key: string, fallback: string, vars?: Record<string, string>): string {
  return i18next.t(key, { defaultValue: fallback, ...(vars ?? {}) }) as string;
}

function prefersReducedMotion(win: Window): boolean {
  return win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
}

/**
 * Principal for loading a Peek page in a tab: the page's own principal when
 * it is a web (content) principal, else a null principal with the sheet's
 * container and privacy. Never the system principal.
 */
export function principalForTab(
  contentPrincipal: nsIPrincipal | null,
  originAttributes: { userContextId: number; privateBrowsingId: number },
): nsIPrincipal {
  const scheme = (contentPrincipal as { scheme?: string } | null)?.scheme;
  if (
    contentPrincipal?.isContentPrincipal && (scheme === "https" || scheme === "http")
  ) {
    return contentPrincipal;
  }
  return Services.scriptSecurityManager.createNullPrincipal(originAttributes);
}

/** Host, path and "opened from" for the bar. */
export function describeUrl(spec: string): { host: string; path: string } {
  try {
    const url = new URL(spec);
    const path = `${url.pathname}${url.search}`;
    return { host: url.hostname, path: path === "/" ? "" : path };
  } catch {
    return { host: spec, path: "" };
  }
}

/**
 * The real sheet: an overlay inside #tabbrowser-tabbox holding one remote
 * `<browser>`. It is created on the first open and removed on close.
 */
export class PeekSheetView implements PeekView {
  readonly #win: Window;
  readonly #root: HTMLElement;
  readonly #hostLabel: HTMLElement;
  readonly #pathLabel: HTMLElement;
  readonly #sourceLabel: HTMLElement;
  readonly #tabbox: Element;
  #browser: PeekBrowser | null = null;
  #userContextId = 0;
  #returnFocus: Element | null = null;
  #progressListener: object | null = null;
  #lastUrl = "";
  #lastPrincipal: nsIPrincipal | null = null;
  #pendingFocus = false;

  constructor(win: Window, readonly actions: PeekViewActions) {
    this.#win = win;
    const doc = win.document;
    const tabbox = doc.getElementById("tabbrowser-tabbox");
    if (!tabbox) throw new Error("[peek] #tabbrowser-tabbox not found");
    this.#tabbox = tabbox;
    this.#returnFocus = doc.activeElement;

    const html = (tag: string, cls?: string) => {
      const el = doc.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElement;
      if (cls) el.className = cls;
      return el;
    };

    const root = html("div", "trome-peek");
    root.id = PEEK_ROOT_ID;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", t("peek.title", "Peek"));

    const bar = html("div", "trome-peek-bar");
    const where = html("span", "trome-peek-where");
    this.#hostLabel = html("span", "trome-peek-host");
    this.#pathLabel = html("span", "trome-peek-path");
    this.#sourceLabel = html("span", "trome-peek-source");
    where.append(this.#hostLabel, this.#pathLabel, this.#sourceLabel);

    const acts = html("span", "trome-peek-actions");
    const button = (cls: string, label: string, title: string, onClick: () => void) => {
      const b = html("button", `trome-peek-btn ${cls}`) as HTMLButtonElement;
      b.type = "button";
      const icon = html("span", "trome-peek-icon");
      icon.setAttribute("aria-hidden", "true");
      b.append(icon);
      if (label) {
        const text = html("span", "trome-peek-label");
        text.textContent = label;
        b.append(text);
      }
      b.title = title;
      b.setAttribute("aria-label", title);
      b.addEventListener("click", onClick);
      return b;
    };
    acts.append(
      button(
        "trome-peek-split",
        t("peek.split", "Split"),
        t("peek.splitTooltip", "Show beside the current tab"),
        () => this.actions.split(),
      ),
      button(
        "trome-peek-open-tab trome-peek-primary",
        t("peek.openAsTab", "Open as tab"),
        t("peek.openAsTabTooltip", "Open as tab (Ctrl+Enter). The page loads again."),
        () => this.actions.openAsTab(),
      ),
      button(
        "trome-peek-close",
        "",
        t("peek.closeTooltip", "Close (Esc)"),
        () => this.actions.close(),
      ),
    );
    bar.append(where, acts);
    root.append(bar);
    this.#root = root;
    tabbox.setAttribute(PEEK_HOST_ATTR, "true");
    tabbox.append(root);
  }

  get browser(): PeekBrowser | null {
    return this.#browser;
  }

  get root(): HTMLElement {
    return this.#root;
  }

  #gBrowser(): PeekGBrowser | null {
    return (this.#win as Window & { gBrowser?: PeekGBrowser }).gBrowser ?? null;
  }

  #isPrivate(): boolean {
    const utils = (this.#win as Window & {
      PrivateBrowsingUtils?: { isWindowPrivate(w: Window): boolean };
    }).PrivateBrowsingUtils;
    return utils?.isWindowPrivate(this.#win) ?? false;
  }

  #originAttributes(): { userContextId: number; privateBrowsingId: number } {
    return {
      userContextId: this.#userContextId,
      privateBrowsingId: this.#isPrivate() ? 1 : 0,
    };
  }

  #defaultUserContextId(): number {
    const attr = this.#gBrowser()?.selectedBrowser?.getAttribute("usercontextid");
    const id = Number(attr ?? 0);
    return Number.isFinite(id) && id > 0 ? id : 0;
  }

  /** A new remote browser in the window's own (private or not) context. */
  #createBrowser(userContextId: number): PeekBrowser {
    const doc = this.#win.document;
    const b = doc.createXULElement("browser") as unknown as PeekBrowser;
    b.setAttribute("type", "content");
    b.setAttribute("remote", "true");
    b.setAttribute("maychangeremoteness", "true");
    b.setAttribute("messagemanagergroup", "browsers");
    b.setAttribute("nodefaultsrc", "true");
    b.setAttribute("flex", "1");
    b.setAttribute("tooltip", "aHTMLTooltip");
    b.setAttribute("autocompletepopup", "PopupAutoComplete");
    b.setAttribute("disablefullscreen", "true");
    b.setAttribute("usercontextid", String(userContextId));
    b.classList.add("trome-peek-browser");
    this.#root.append(b);
    this.#watchLocation(b);
    return b;
  }

  #watchLocation(b: PeekBrowser): void {
    const update = () => this.#showLocation(b.currentURI?.spec ?? "");
    // The clicked link's page takes focus back asynchronously (content focus
    // sync), so focusing at open time does not stick. Move focus into the
    // sheet when its page finishes loading, so Esc/Ctrl+Enter work.
    const onStateChange = (_p: unknown, _r: unknown, flags: number) => {
      const STOP = Ci.nsIWebProgressListener.STATE_STOP ?? 0x10;
      const WINDOW = Ci.nsIWebProgressListener.STATE_IS_WINDOW ?? 0x80000;
      if ((flags & STOP) && (flags & WINDOW) && this.#pendingFocus && this.#browser === b) {
        this.#pendingFocus = false;
        b.focus();
      }
    };
    const listener = {
      QueryInterface: ChromeUtils.generateQI([
        "nsIWebProgressListener",
        "nsISupportsWeakReference",
      ]),
      onLocationChange: update,
      onStateChange,
      onProgressChange() {},
      onStatusChange() {},
      onSecurityChange() {},
      onContentBlockingEvent() {},
    };
    try {
      b.webProgress?.addProgressListener(
        listener,
        (Ci.nsIWebProgress.NOTIFY_LOCATION ?? 0x80) |
          (Ci.nsIWebProgress.NOTIFY_STATE_WINDOW ?? 0x8),
      );
      this.#progressListener = listener;
    } catch (error) {
      console.warn("[peek] location listener unavailable", error);
    }
  }

  #showLocation(spec: string): void {
    const { host, path } = describeUrl(spec);
    this.#hostLabel.textContent = host;
    this.#pathLabel.textContent = path;
  }

  load(url: string, opts: PeekOpenOptions): void {
    const userContextId = opts.userContextId ?? this.#defaultUserContextId();
    // A different container needs a different browser: replace it.
    if (this.#browser && userContextId !== this.#userContextId) {
      this.#removeBrowser();
    }
    this.#userContextId = userContextId;
    const browser = this.#browser ?? this.#createBrowser(userContextId);
    this.#browser = browser;
    this.#lastUrl = url;
    this.#showLocation(url);
    this.#sourceLabel.textContent = opts.sourceLabel
      ? t("peek.openedFrom", "· from {{source}}", { source: opts.sourceLabel })
      : "";
    const principal = opts.triggeringPrincipal ??
      principalForTab(null, this.#originAttributes());
    this.#lastPrincipal = principal;
    browser.loadURI(Services.io.newURI(url), { triggeringPrincipal: principal });
    this.#pendingFocus = true;
    browser.focus();
  }

  /**
   * New tab showing this page. The URL is loaded again (a GET: a page that
   * was the result of a form POST is not kept). Moving the docshell into a
   * tab without reloading needs Tabbrowser's private progress-filter
   * bookkeeping; a raw swapDocShells left the tab unable to close.
   * The load runs with the page's own principal and policy container, never
   * the system principal. Returns null (does nothing) when the page has left
   * http(s).
   */
  #moveToTab(select: boolean): PeekTab | null {
    const gBrowser = this.#gBrowser();
    const browser = this.#browser;
    const source = tabSourceFor(browser?.currentURI?.spec ?? "", this.#lastUrl);
    if (!gBrowser || !browser || !source) return null;
    const oa = this.#originAttributes();
    const fromPage = source.from === "page";
    const tab = gBrowser.addTab(source.url, {
      userContextId: this.#userContextId,
      triggeringPrincipal: fromPage
        ? principalForTab(browser.contentPrincipal, oa)
        : this.#lastPrincipal ?? principalForTab(null, oa),
      policyContainer: fromPage ? browser.policyContainer ?? undefined : undefined,
      inBackground: !select,
      skipAnimation: true,
    });
    if (select) gBrowser.selectedTab = tab;
    return tab;
  }

  openAsTab(): boolean {
    return this.#moveToTab(true) !== null;
  }

  splitWithCurrent(): boolean {
    const gBrowser = this.#gBrowser();
    const tab = this.#moveToTab(false);
    if (!gBrowser || !tab) return false;
    const splitOn = Services.prefs.getBoolPref("browser.tabs.splitView.enabled", false);
    if (!splitOn || splitSelectedWith(gBrowser, tab) !== "created") {
      gBrowser.selectedTab = tab;
    }
    return true;
  }

  /** Detach the browser; `keepElement` leaves it to fade out with the sheet. */
  #removeBrowser(keepElement = false): void {
    const b = this.#browser;
    this.#browser = null;
    if (!b) return;
    if (this.#progressListener) {
      try {
        b.webProgress?.removeProgressListener(this.#progressListener);
      } catch {
        // The browser may already be torn down.
      }
      this.#progressListener = null;
    }
    // Removing the element destroys its frame loader and content.
    if (!keepElement) b.remove();
  }

  destroy(): void {
    this.#removeBrowser(true);
    const root = this.#root;
    const finish = () => {
      // Removes the <browser> too: its frame loader and page are destroyed.
      root.remove();
      if (!this.#tabbox.querySelector(`#${PEEK_ROOT_ID}`)) {
        this.#tabbox.removeAttribute(PEEK_HOST_ATTR);
      }
    };
    root.removeAttribute("id");
    const focusTarget = this.#returnFocus as (Element & { focus?: () => void }) | null;
    if (focusTarget?.isConnected) focusTarget.focus?.();
    if (prefersReducedMotion(this.#win)) {
      finish();
      return;
    }
    root.classList.add("trome-peek-closing");
    this.#win.setTimeout(finish, CLOSE_MS);
  }
}
