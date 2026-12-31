// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { EDGE_PX, edgeActions } from "../edges.ts";
import type { CompactLayout, EdgeReveal } from "../types.ts";

const layout: CompactLayout = {
  width: 1280,
  height: 900,
  columnSide: "left",
  toolboxBottom: 80,
  columnInnerEdge: 240,
  statusbarTop: 870,
};

const hidden: EdgeReveal = { top: false, side: false, bottom: false };

function act(
  x: number,
  y: number,
  revealed: Partial<EdgeReveal> = {},
  overrides: Partial<CompactLayout> = {},
  buttons = 0,
): string {
  const a = edgeActions(
    { x, y, buttons },
    { ...layout, ...overrides },
    { ...hidden, ...revealed },
  );
  return `${a.top} ${a.side} ${a.bottom}`;
}

/** The top and left edges reveal the toolbars and the tab column. */
function testEdgesReveal(): void {
  assertEquals(act(600, 0), "reveal none none", "top edge");
  assertEquals(act(600, EDGE_PX), "reveal none none", "within the top zone");
  assertEquals(act(600, EDGE_PX + 1), "none none none", "below the zone");
  assertEquals(act(0, 400), "none reveal none", "left edge");
  assertEquals(act(EDGE_PX + 1, 400), "none none none", "right of the zone");
  assertEquals(act(0, 0), "reveal reveal none", "the corner shows both");
  assertEquals(act(600, 899), "none none reveal", "bottom edge: status bar");
  assertEquals(
    act(1279, 400),
    "none none none",
    "the right edge belongs to the app rail",
  );
}

/** A tab column placed on the right reveals from the right edge. */
function testRightColumn(): void {
  const right = { columnSide: "right" as const, columnInnerEdge: 1040 };
  assertEquals(act(1279, 400, {}, right), "none reveal none", "right edge");
  assertEquals(act(0, 400, {}, right), "none none none", "left edge is page");
  assertEquals(
    act(1100, 400, { side: true }, right),
    "none stay none",
    "inside the right column",
  );
  assertEquals(
    act(900, 400, { side: true }, right),
    "none hide none",
    "left of the right column",
  );
}

/** Revealed parts stay while the pointer is on them, and hide once it leaves. */
function testRevealedParts(): void {
  assertEquals(act(600, 60, { top: true }), "stay none none", "on the toolbar");
  assertEquals(
    act(600, 300, { top: true }),
    "hide none none",
    "into the page below",
  );
  assertEquals(act(200, 500, { side: true }), "none stay none", "on the tabs");
  assertEquals(
    act(600, 500, { side: true }),
    "none hide none",
    "into the page beside",
  );
  assertEquals(
    act(600, 880, { bottom: true }),
    "none none stay",
    "on the status bar",
  );
  assertEquals(
    act(600, 300, { top: true }, { toolboxBottom: null }),
    "hide none none",
    "no toolbox to stay on",
  );
}

/** Dragging (text selection, a tab) never reveals anything. */
function testDragDoesNotReveal(): void {
  assertEquals(act(0, 0, {}, {}, 1), "none none none", "button held");
  assertEquals(
    act(200, 500, { side: true }, {}, 1),
    "none stay none",
    "a revealed column still stays while dragging on it",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "edges reveal", fn: testEdgesReveal },
    { name: "a right-hand tab column", fn: testRightColumn },
    { name: "revealed parts stay or hide", fn: testRevealedParts },
    { name: "dragging does not reveal", fn: testDragDoesNotReveal },
  ];
  await runTests("compactEdges.test.ts", tests);
}
