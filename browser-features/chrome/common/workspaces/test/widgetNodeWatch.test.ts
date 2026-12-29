// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { assert, runTests } from "../../../test/utils/test_harness.ts";
import { watchWidgetNode } from "../utils/widget-node-watch.ts";

const { CustomizableUI } = ChromeUtils.importESModule(
  "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
);

const WIDGET_ID = "trome-widget-node-watch-test";

/** Replaces a 500 ms poll: the callback must run on the widget's own changes. */
async function testCallbackRunsWhenTheWidgetNodeChanges(): Promise<void> {
  let calls = 0;
  const stop = watchWidgetNode(document, WIDGET_ID, () => calls++);
  try {
    CustomizableUI.createWidget({
      id: WIDGET_ID,
      type: "button",
      label: "watch test",
      defaultArea: CustomizableUI.AREA_NAVBAR,
    });
    assert(calls > 0, "creating the widget in this window notifies");
    assert(
      document.getElementById(WIDGET_ID) !== null,
      "the widget node exists in this window",
    );

    const afterCreate = calls;
    CustomizableUI.addWidgetToArea(WIDGET_ID, CustomizableUI.AREA_TABSTRIP);
    assert(calls > afterCreate, "moving the widget to another area notifies");

    const afterMove = calls;
    CustomizableUI.createWidget({
      id: `${WIDGET_ID}-other`,
      type: "button",
      label: "other",
      defaultArea: CustomizableUI.AREA_NAVBAR,
    });
    CustomizableUI.destroyWidget(`${WIDGET_ID}-other`);
    assert(calls === afterMove, "other widgets do not notify");
  } finally {
    stop();
    CustomizableUI.destroyWidget(WIDGET_ID);
  }

  const afterStop = calls;
  CustomizableUI.createWidget({
    id: WIDGET_ID,
    type: "button",
    label: "watch test",
    defaultArea: CustomizableUI.AREA_NAVBAR,
  });
  CustomizableUI.destroyWidget(WIDGET_ID);
  assert(calls === afterStop, "a stopped watch no longer notifies");
}

export async function runAllTests(): Promise<void> {
  await runTests("widgetNodeWatch.test.ts", [
    {
      name: "callback runs when the widget node changes",
      fn: testCallbackRunsWhenTheWidgetNodeChanges,
    },
  ]);
}
