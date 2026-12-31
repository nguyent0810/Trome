// SPDX-License-Identifier: MPL-2.0

/**
 * Compact mode's edge rules, pure: which hidden part a pointer move shows,
 * keeps or lets go. The controller only reads the layout and applies them.
 */

import type {
  CompactLayout,
  EdgeAction,
  EdgeActions,
  EdgeReveal,
  PointerSample,
} from "./types.ts";

/** Width of the hot zone along each window edge, in CSS pixels. */
export const EDGE_PX = 10;

function decide(
  atEdge: boolean,
  revealed: boolean,
  onPart: boolean,
  dragging: boolean,
): EdgeAction {
  if (revealed) return onPart || atEdge ? "stay" : "hide";
  return atEdge && !dragging ? "reveal" : "none";
}

export function edgeActions(
  p: PointerSample,
  layout: CompactLayout,
  revealed: EdgeReveal,
): EdgeActions {
  const dragging = p.buttons !== 0;
  const left = layout.columnSide === "left";
  const atSide = left ? p.x <= EDGE_PX : p.x >= layout.width - 1 - EDGE_PX;
  const onColumn = layout.columnInnerEdge !== null &&
    (left ? p.x <= layout.columnInnerEdge : p.x >= layout.columnInnerEdge);
  return {
    top: decide(
      p.y <= EDGE_PX,
      revealed.top,
      layout.toolboxBottom !== null && p.y <= layout.toolboxBottom,
      dragging,
    ),
    side: decide(atSide, revealed.side, onColumn, dragging),
    bottom: decide(
      p.y >= layout.height - 1 - EDGE_PX,
      revealed.bottom,
      layout.statusbarTop !== null && p.y >= layout.statusbarTop,
      dragging,
    ),
  };
}
