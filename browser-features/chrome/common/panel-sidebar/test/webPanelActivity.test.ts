// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { assertEquals, runTests } from "../../../test/utils/test_harness.ts";
import { applyPanelActivity } from "../utils/web-panel-activity.ts";

function fakeBrowser(active: boolean, hint: boolean | null) {
  const writes: string[] = [];
  let docShellIsActive = active;
  let priorityHint = hint ?? false;
  const remoteTab = hint === null ? null : {
    get priorityHint() {
      return priorityHint;
    },
    set priorityHint(value: boolean) {
      writes.push(`hint=${value}`);
      priorityHint = value;
    },
  };
  return {
    writes,
    browser: {
      get docShellIsActive() {
        return docShellIsActive;
      },
      set docShellIsActive(value: boolean) {
        writes.push(`active=${value}`);
        docShellIsActive = value;
      },
      frameLoader: { remoteTab },
    },
  };
}

export async function runAllTests(): Promise<void> {
  await runTests("webPanelActivity.test.ts", [
    {
      name: "a hidden panel lowers its process priority hint",
      fn() {
        // As a container panel's tab switcher leaves it.
        const { browser, writes } = fakeBrowser(true, true);
        applyPanelActivity(browser, false);
        assertEquals(writes.join(","), "active=false,hint=false", "both drop");
      },
    },
    {
      name: "a shown panel raises it again",
      fn() {
        const { browser, writes } = fakeBrowser(false, false);
        applyPanelActivity(browser, true);
        assertEquals(writes.join(","), "active=true,hint=true", "both rise");
      },
    },
    {
      name: "nothing is written when already in step",
      fn() {
        const { browser, writes } = fakeBrowser(false, false);
        applyPanelActivity(browser, false);
        assertEquals(writes.length, 0, "no redundant writes");
      },
    },
    {
      name: "a page without a remote tab only changes its docshell",
      fn() {
        const { browser, writes } = fakeBrowser(true, null);
        applyPanelActivity(browser, false);
        assertEquals(writes.join(","), "active=false", "no hint to set");
        const bare = { docShellIsActive: true };
        applyPanelActivity(bare, false);
        assertEquals(bare.docShellIsActive, false, "no frame loader at all");
      },
    },
  ]);
}
