// SPDX-License-Identifier: MPL-2.0

/** Pointer position in the window, in CSS pixels. */
export interface PointerSample {
  x: number;
  y: number;
  /** MouseEvent.buttons: anything but 0 is a drag in progress. */
  buttons: number;
}

/** Where compact mode's hidden parts sit, read while compact mode is on. */
export interface CompactLayout {
  width: number;
  height: number;
  /** The window edge the tab column sits on. */
  columnSide: "left" | "right";
  /** Bottom of the revealed toolbars, or null without a toolbox. */
  toolboxBottom: number | null;
  /** The tab column's edge facing the page, or null without a column. */
  columnInnerEdge: number | null;
  /** Top of the revealed status bar, or null without one. */
  statusbarTop: number | null;
}

/** Which hidden parts are revealed right now. */
export interface EdgeReveal {
  top: boolean;
  side: boolean;
  bottom: boolean;
}

/**
 * What one pointer move asks of a part: show it, keep it (the pointer is on
 * it), start the hide delay (the pointer left it), or nothing.
 */
export type EdgeAction = "reveal" | "stay" | "hide" | "none";

export interface EdgeActions {
  top: EdgeAction;
  side: EdgeAction;
  bottom: EdgeAction;
}
