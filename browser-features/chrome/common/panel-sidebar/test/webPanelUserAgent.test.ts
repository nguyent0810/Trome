// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { assertEquals, runTests } from "../../../test/utils/test_harness.ts";
import {
  applyWebPanelUserAgent,
  MOBILE_USER_AGENT,
  userAgentOverrideFor,
} from "../utils/web-panel-user-agent.ts";

function testOverrideFor(): void {
  assertEquals(userAgentOverrideFor(true), MOBILE_USER_AGENT, "mobile");
  assertEquals(userAgentOverrideFor(false), "", "desktop uses Gecko's own");
  assertEquals(userAgentOverrideFor(undefined), "", "unset is desktop");
  assertEquals(
    MOBILE_USER_AGENT.includes("Android") &&
      MOBILE_USER_AGENT.includes("Mobile"),
    true,
    "sites must see a mobile Android agent",
  );
}

function testApply(): void {
  const browser = { browsingContext: { customUserAgent: "" } };
  assertEquals(applyWebPanelUserAgent(browser, true), true, "applied");
  assertEquals(
    browser.browsingContext.customUserAgent,
    MOBILE_USER_AGENT,
    "mobile panel gets the override",
  );
  assertEquals(applyWebPanelUserAgent(browser, false), true, "applied");
  assertEquals(
    browser.browsingContext.customUserAgent,
    "",
    "switching back clears the override",
  );
  assertEquals(
    applyWebPanelUserAgent({ browsingContext: null }, true),
    false,
    "no browsing context yet",
  );
}

export async function runAllTests(): Promise<void> {
  await runTests("webPanelUserAgent.test.ts", [
    { name: "override for a panel", fn: testOverrideFor },
    { name: "apply to a browsing context", fn: testApply },
  ]);
}
