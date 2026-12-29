// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

// The palette controller with a fake sidebar rail: `@a` lists the apps, the
// unprefixed palette pins matching apps above other categories.

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { CommandPaletteController } from "../controller.ts";
import { searchCommands } from "../command-registry.ts";
import type { PanelRailEntry } from "../../panel-sidebar/utils/type.ts";
import {
  COMMAND_PALETTE_FREQUENCY_PREF,
  COMMAND_PALETTE_RECENT_PREF,
} from "../config.ts";

const USAGE_PREFS = [
  COMMAND_PALETTE_RECENT_PREF,
  COMMAND_PALETTE_FREQUENCY_PREF,
];

const RAIL_KEYS = [
  "floorpPanelSidebarSnapshot",
  "floorpPanelSidebarOpen",
  "floorpPanelSidebarToggleFocusMode",
  "floorpPanelSidebarAddAccount",
  "floorpPanelSidebarShowCatalog",
  "floorpPanelSidebarSleepAll",
] as const;

type RailWindow = Window & Record<string, unknown>;

function entry(
  id: string,
  url: string,
  unreadCount = 0,
): PanelRailEntry {
  return {
    id,
    url,
    title: "",
    container: "",
    loaded: true,
    keepAlive: true,
    unreadCount,
    unreadDot: false,
  };
}

const RAIL: PanelRailEntry[] = [
  entry("social-messenger", "https://www.messenger.com/", 1),
  entry("social-zalo", "https://chat.zalo.me/", 4),
  entry("social-telegram", "https://web.telegram.org/a/"),
];

type Search = (
  query: string,
) => Promise<ReturnType<CommandPaletteController["state"]["filteredCommands"]>>;

const tests: TestCase[] = [];

/** Run `fn` with a fake rail on this window, then put the real one back. */
async function withPalette(
  fn: (
    search: Search,
    ctrl: CommandPaletteController,
    opened: string[],
  ) => Promise<void>,
  rail: PanelRailEntry[] = RAIL,
): Promise<void> {
  const win = window as unknown as RailWindow;
  const saved = RAIL_KEYS.map((key) => win[key]);
  const opened: string[] = [];
  win.floorpPanelSidebarSnapshot = () => rail;
  win.floorpPanelSidebarOpen = (id: string) => {
    opened.push(id);
    return true;
  };
  win.floorpPanelSidebarToggleFocusMode = () => {};
  delete win.floorpPanelSidebarAddAccount;
  delete win.floorpPanelSidebarShowCatalog;
  delete win.floorpPanelSidebarSleepAll;
  // Executing a row records it as recent; keep the profile's usage as it was.
  const usage = USAGE_PREFS.map((pref) =>
    Services.prefs.prefHasUserValue(pref)
      ? Services.prefs.getStringPref(pref)
      : null
  );
  Services.prefs.setStringPref(COMMAND_PALETTE_RECENT_PREF, "[]");
  Services.prefs.setStringPref(COMMAND_PALETTE_FREQUENCY_PREF, "{}");
  const ctrl = new CommandPaletteController(window);
  const search: Search = async (query) => {
    ctrl.updateSearch(query);
    await new Promise((resolve) => setTimeout(resolve, 60));
    return ctrl.state.filteredCommands();
  };
  try {
    await fn(search, ctrl, opened);
  } finally {
    ctrl.destroy();
    USAGE_PREFS.forEach((pref, index) => {
      const value = usage[index];
      if (value === null) Services.prefs.clearUserPref(pref);
      else Services.prefs.setStringPref(pref, value);
    });
    RAIL_KEYS.forEach((key, index) => {
      if (saved[index] === undefined) delete win[key];
      else win[key] = saved[index];
    });
  }
}

tests.push(
  {
    name: "@a lists every app, unread first",
    fn: () =>
      withPalette(async (search) => {
        const rows = await search("@a");
        assertEquals(
          rows.map((r) => r.id).join(),
          "__app__social-zalo,__app__social-messenger,__app__social-telegram",
          "zalo (4), messenger (1), telegram",
        );
        assertEquals(rows[0].badge?.count, 4, "badge");
      }),
  },
  {
    name: "@a <query> filters, Enter opens the app",
    fn: () =>
      withPalette(async (search, ctrl, opened) => {
        const rows = await search("@a tele");
        assertEquals(
          rows.map((r) => r.id).join(),
          "__app__social-telegram",
          "filtered",
        );
        ctrl.executeCommand(rows[0]);
        assertEquals(opened.join(), "social-telegram", "opened");
      }),
  },
  {
    name: "unprefixed query pins matching apps above other categories",
    fn: () =>
      withPalette(async (search) => {
        const rows = await search("zalo");
        assertEquals(rows[0]?.id, "__app__social-zalo", "app first");
        assert(
          !rows.slice(1).some((r) => r.id === "__app__social-zalo"),
          "not listed twice",
        );
      }),
  },
  {
    name: "opening list shows unread apps only, after jump to unread",
    fn: () =>
      withPalette(async (_search, ctrl) => {
        ctrl.togglePalette();
        await Promise.resolve();
        try {
          const rows = ctrl.state.filteredCommands();
          assertEquals(
            rows.slice(0, 3).map((r) => r.id).join(),
            "trome-jump-to-unread,__app__social-zalo,__app__social-messenger",
            "jump, then unread apps",
          );
          assert(
            !rows.some((r) => r.id === "__app__social-telegram"),
            "read apps stay out of the opening list",
          );
        } finally {
          ctrl.hidePalette();
        }
      }),
  },
  {
    name: "sidebar apps take no places from tabs in the top 50",
    fn: () => {
      // 15 apps whose names start with the query outrank 40 tabs that only
      // contain it; the old search kept 50 and lost 5 of the tabs.
      const apps = Array.from(
        { length: 15 },
        (_, i) => entry(`zz-app-${i}`, `https://zzcase-${i}.example/`),
      );
      const gBrowser = (window as unknown as {
        gBrowser: {
          addTab(url: string, options: Record<string, unknown>): XULElement;
          removeTab(tab: XULElement): void;
        };
      }).gBrowser;
      const tabs: XULElement[] = [];
      return withPalette(async () => {
        try {
          for (let i = 0; i < 40; i++) {
            const tab = gBrowser.addTab("about:blank", {
              triggeringPrincipal: Services.scriptSecurityManager
                .getSystemPrincipal(),
              inBackground: true,
              skipAnimation: true,
            });
            tabs.push(tab);
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
          tabs.forEach((tab, i) =>
            tab.setAttribute("label", `tab zzcase ${i}`)
          );
          const results = searchCommands("zzcase", window);
          const labels = new Set(results.map((r) => r.label));
          const missing = tabs.filter((_, i) => !labels.has(`tab zzcase ${i}`));
          assertEquals(missing.length, 0, "every matching tab is kept");
          assert(
            !results.some((r) => r.category === "social"),
            "apps are not in the command search",
          );
        } finally {
          for (const tab of tabs) gBrowser.removeTab(tab);
        }
      }, apps);
    },
  },
  {
    name: "social actions are searchable",
    fn: () =>
      withPalette(async (search) => {
        const rows = await search("focus");
        assert(
          rows.some((r) => r.id === "trome-toggle-focus-mode"),
          "focus action found",
        );
      }),
  },
);

export async function runAllTests(): Promise<void> {
  await runTests("socialPalette.test.ts", tests);
}
