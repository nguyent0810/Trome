// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  migrateNewTabSettings,
  NEWTAB_SETTINGS_VERSION,
} from "../../src/utils/settingsMigration.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

type Saved = {
  version?: number;
  components?: Record<string, unknown>;
  background?: Record<string, unknown>;
  topSites?: { pinned?: { url: string; title: string }[]; blocked?: string[] };
};

function floorpSaved(): Saved {
  return {
    components: { topSites: true, clock: true, firefoxLayout: true },
    background: { type: "random", customImage: null },
    topSites: {
      pinned: [
        { url: "https://www.cube-soft.jp/", title: "Cubesoft (Sponsor)" },
        {
          url: "https://docs.floorp.app/docs/features/",
          title: "Floorp Support",
        },
        { url: "https://mine.example/", title: "Mine" },
      ],
      blocked: ["https://x.com"],
    },
  };
}

const tests: TestCase[] = [
  {
    name: "Floorp-era settings move to Trome Home once",
    fn: () => {
      const { settings, changed } = migrateNewTabSettings(floorpSaved());
      const s = settings as Saved;
      assert(changed, "changed");
      assertEquals(s.version, NEWTAB_SETTINGS_VERSION, "version stamped");
      assertEquals(s.components?.firefoxLayout, false, "Trome layout");
      assertEquals(s.components?.clock, true, "other flags kept");
      assertEquals(s.background?.type, "none", "random -> none");
      assertEquals(
        s.topSites?.pinned?.map((p) => p.url).join(","),
        "https://mine.example/",
        "Floorp pins dropped, own pins kept",
      );
      assertEquals(s.topSites?.blocked?.[0], "https://x.com", "blocked kept");
    },
  },
  {
    name: "a chosen background other than random is kept",
    fn: () => {
      const saved = floorpSaved();
      saved.background = { type: "custom", customImage: "data:image/png;x" };
      const s = migrateNewTabSettings(saved).settings as Saved;
      assertEquals(s.background?.type, "custom", "custom kept");
    },
  },
  {
    name: "already migrated settings are left alone",
    fn: () => {
      const saved: Saved = {
        version: NEWTAB_SETTINGS_VERSION,
        components: { firefoxLayout: true },
        background: { type: "random" },
      };
      const { settings, changed } = migrateNewTabSettings(saved);
      assert(!changed, "unchanged");
      assertEquals(
        (settings as Saved).components?.firefoxLayout,
        true,
        "user's later choice respected",
      );
    },
  },
  {
    name: "partial or odd shapes do not throw",
    fn: () => {
      for (
        const raw of [{}, { topSites: { pinned: "x" } }, { background: 3 }]
      ) {
        const { settings, changed } = migrateNewTabSettings(raw);
        assert(changed, "stamped");
        assertEquals(
          (settings as Saved).version,
          NEWTAB_SETTINGS_VERSION,
          "version",
        );
      }
    },
  },
  {
    name: "the input object is not mutated",
    fn: () => {
      const saved = floorpSaved();
      migrateNewTabSettings(saved);
      assertEquals(saved.components?.firefoxLayout, true, "input intact");
      assertEquals(saved.topSites?.pinned?.length, 3, "pins intact");
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("settingsMigration.test.ts", tests);
}
