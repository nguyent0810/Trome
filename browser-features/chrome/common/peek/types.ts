// SPDX-License-Identifier: MPL-2.0

/** Options for {@link PeekApi.openPeek}. Everything is optional. */
export interface PeekOpenOptions {
  /**
   * Container (userContextId) the page loads in. Callers pass the container
   * of the page or app the link came from; default is the current tab's.
   */
  userContextId?: number;
  /**
   * Principal of the document the link came from. Web callers must pass it
   * so the load is checked like a normal link click. Default: a null
   * principal, which can load http(s) but nothing privileged.
   */
  triggeringPrincipal?: nsIPrincipal;
  /** Name shown as "opened from …" in the bar, e.g. "Zalo". */
  sourceLabel?: string;
}

/** The small surface other features use (see README.md). */
export interface PeekApi {
  /**
   * Show `url` in the Peek sheet, replacing what it showed. Returns false
   * (and does nothing) when Peek is switched off or the URL is not http(s):
   * the caller then opens a tab as before.
   */
  openPeek(url: string, opts?: PeekOpenOptions): boolean;
  /** Close the sheet and destroy its page. No-op when closed. */
  closePeek(): void;
  isPeekOpen(): boolean;
  /**
   * For the NRPeekLink actor: this window saw a trusted Alt+left mousedown
   * on a content browser in the last 1.5 s.
   */
  hasRecentAltClick(): boolean;
}

/** What a key press means while the sheet is open. */
export type PeekKeyAction = "close" | "open-tab" | null;

export interface PeekKeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** One open sheet: a page area overlay holding one content browser. */
export interface PeekView {
  /** Load `url` (replacing the current page). */
  load(url: string, opts: PeekOpenOptions): void;
  /** Move the page into a new tab. Returns false if there is no page. */
  openAsTab(): boolean;
  /** Move the page into a new tab split beside the current one. */
  splitWithCurrent(): boolean;
  /** Remove the sheet and destroy its browser. */
  destroy(): void;
}

/** What the controller needs from the window. Tests pass a fake. */
export interface PeekHost {
  isEnabled(): boolean;
  createView(actions: PeekViewActions): PeekView;
}

/** Buttons and keys inside the view call back into the controller. */
export interface PeekViewActions {
  close(): void;
  openAsTab(): void;
  split(): void;
}
