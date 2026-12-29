// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  type BrowserWindowLike,
  readBrowserSnapshot,
  selectTabInWindow,
} from "../../src/components/TromeHome/browserTabs.ts";
import { pickContinue } from "../../src/components/TromeHome/continue.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

type RealTab = { linkedBrowser: unknown };
type RealWindow = BrowserWindowLike & {
  gBrowser: {
    selectedTab: RealTab;
    addTab(url: string, options: Record<string, unknown>): RealTab;
    removeTab(tab: RealTab): void;
    addTabGroup?(
      tabs: RealTab[],
      options: { label: string; color: string },
    ): { id: string };
  };
};

type ChromeHost = {
  Services: {
    wm: { getMostRecentWindow(type: string): RealWindow | null };
    scriptSecurityManager: { getSystemPrincipal(): unknown };
  };
};

function realWindow(): RealWindow {
  const win = (globalThis as unknown as ChromeHost).Services.wm
    .getMostRecentWindow("navigator:browser");
  assert(win?.gBrowser, "a browser window");
  return win;
}

function openTab(win: RealWindow): RealTab {
  return win.gBrowser.addTab("about:blank", {
    triggeringPrincipal: (globalThis as unknown as ChromeHost).Services
      .scriptSecurityManager.getSystemPrincipal(),
  });
}

/** Open a tab and return it with the snapshot key it gets. */
function openKeyedTab(win: RealWindow): { tab: RealTab; key: string } {
  const before = new Set(readBrowserSnapshot(win).tabs.map((t) => t.key));
  const tab = openTab(win);
  const key = readBrowserSnapshot(win).tabs.find((t) => !before.has(t.key))
    ?.key;
  assert(key, "new tab has a key");
  return { tab, key };
}

const tests: TestCase[] = [
  {
    name: "reads the real window's tabs and groups, and switches back",
    fn: () => {
      const win = realWindow();
      const before = win.gBrowser.selectedTab;
      const { tab: a } = openKeyedTab(win);
      const { tab: b, key: keyOfB } = openKeyedTab(win);
      try {
        let groupId: string | null = null;
        if (typeof win.gBrowser.addTabGroup === "function") {
          groupId = win.gBrowser.addTabGroup([a, b], {
            label: "Trome thử",
            color: "green",
          }).id;
        }
        const snapshot = readBrowserSnapshot(win);
        const selected = snapshot.tabs.filter((t) => t.selected);
        assertEquals(selected.length, 1, "one selected tab");
        const blanks = snapshot.tabs.filter((t) => t.url === "about:blank");
        assert(blanks.length >= 2, "both new tabs listed");
        if (groupId) {
          const group = snapshot.groups.find((g) => g.id === groupId);
          assertEquals(group?.label, "Trome thử", "group label");
          assertEquals(
            snapshot.tabs.filter((t) => t.groupId === groupId).length,
            2,
            "two tabs in the group",
          );
        }
        // Browser pages are never offered to "continue".
        assertEquals(
          pickContinue(snapshot, 50).some((item) =>
            item.kind === "tab" && item.url === "about:blank"
          ),
          false,
          "about:blank left out",
        );

        assertEquals(selectTabInWindow(win, keyOfB), true, "switched");
        assertEquals(win.gBrowser.selectedTab, b, "b is selected");
        assertEquals(selectTabInWindow(win, "missing"), false, "unknown key");
      } finally {
        win.gBrowser.selectedTab = before;
        win.gBrowser.removeTab(a);
        win.gBrowser.removeTab(b);
      }
    },
  },
  {
    name: "a closed tab cannot be selected again",
    fn: () => {
      const win = realWindow();
      const { tab, key } = openKeyedTab(win);
      win.gBrowser.removeTab(tab);
      assertEquals(selectTabInWindow(win, key), false, "gone");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("browserTabs.test.ts", tests);
}
