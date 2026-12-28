// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { parsePanelSidebarData } from "../data/data.ts";
import { strDefaultConfig, strDefaultData } from "../utils/default-prerf.ts";
import { DEFAULT_IDLE_UNLOAD_MINUTES } from "../utils/panel-lifecycle.ts";
import {
  accountBaseName,
  assignSocialContainers,
  nextAccountContainerName,
  parseTrackedContainers,
  SOCIAL_SERVICES,
  socialPanelId,
  socialPresetPanels,
  unusedAccountContainers,
} from "../utils/social-preset.ts";
import type { Panel, SocialContainerGroup } from "../utils/type.ts";
import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function webPanel(id: string, userContextId?: number): Panel {
  return {
    id,
    type: "web",
    url: "https://example.com/",
    width: 0,
    icon: undefined,
    userContextId,
    zoomLevel: undefined,
    userAgent: false,
    extensionId: undefined,
  };
}

function testDefaultsStartWithSocialPanels(): void {
  const panels = parsePanelSidebarData(strDefaultData);
  const ids = panels.map((panel: Panel) => panel.id);
  SOCIAL_SERVICES.forEach((service, index) => {
    assertEquals(ids[index], socialPanelId(service), "preset order");
  });
  assert(
    ids.includes("default-panel-bookmarks"),
    "built-in panels stay in the defaults",
  );
  assert(
    !ids.includes("default-panel-translate-google-com"),
    "translate panel is replaced by the preset",
  );
}

function testNewProfilesUnloadIdlePanels(): void {
  const config = JSON.parse(strDefaultConfig) as { idleUnloadMinutes?: number };
  assertEquals(
    config.idleUnloadMinutes,
    DEFAULT_IDLE_UNLOAD_MINUTES,
    "new profiles unload hidden panels after the default delay",
  );
}

function testPresetPanelsAreValidWebPanels(): void {
  for (const panel of socialPresetPanels()) {
    assertEquals(panel.type, "web", `${panel.id} is a web panel`);
    assert(
      typeof panel.url === "string" && panel.url.startsWith("https://"),
      `${panel.id} has an https URL`,
    );
  }
}

function testFacebookAndMessengerShareOneContainer(): void {
  const asked: string[] = [];
  let next = 100;
  const { panels, changed } = assignSocialContainers(
    socialPresetPanels(),
    (group: SocialContainerGroup) => {
      asked.push(group.key);
      return next++;
    },
  );
  assert(changed, "preset panels get containers");
  const byId = new Map(panels.map((panel) => [panel.id, panel]));
  assertEquals(
    byId.get("social-messenger")?.userContextId,
    byId.get("social-facebook")?.userContextId,
    "one Facebook login serves Messenger too",
  );
  assertEquals(
    asked.filter((key) => key === "facebook").length,
    1,
    "each group's container is resolved once",
  );
  assert(
    byId.get("social-zalo")?.userContextId !==
      byId.get("social-whatsapp")?.userContextId,
    "different services get different containers",
  );
}

function testUserPanelsAndChosenContainersAreKept(): void {
  const panels = [webPanel("my-own"), webPanel("social-zalo", 7)];
  const result = assignSocialContainers(panels, () => 42);
  assertEquals(result.changed, false, "nothing to assign");
  assertEquals(result.panels[0].userContextId, undefined, "user panel kept");
  assertEquals(result.panels[1].userContextId, 7, "chosen container kept");
}

function testFailedContainerLeavesPanelUnchanged(): void {
  const result = assignSocialContainers([webPanel("social-gmail")], () => null);
  assertEquals(result.changed, false, "no container, no change");
  assertEquals(result.panels[0].userContextId, undefined, "panel unchanged");
}

function testNextAccountContainerName(): void {
  assertEquals(nextAccountContainerName("Zalo", []), "Zalo", "free base name");
  assertEquals(
    nextAccountContainerName("Zalo", ["Zalo"]),
    "Zalo 2",
    "first extra account",
  );
  assertEquals(
    nextAccountContainerName("Zalo", ["Zalo", "Zalo 2", "Zalo 3"]),
    "Zalo 4",
    "skips taken numbers",
  );
}

function testAccountBaseName(): void {
  assertEquals(accountBaseName("Facebook 2", null), "Facebook", "drop number");
  assertEquals(accountBaseName("Work 2024", null), "Work 2024", "keep a year");
  assertEquals(
    accountBaseName(null, "https://www.messenger.com/t/1"),
    "messenger.com",
    "host when no container",
  );
  assertEquals(accountBaseName(null, "not a url"), "Account", "fallback");
}

function testUnusedAccountContainers(): void {
  const panels = [webPanel("a", 21), webPanel("b", 0), webPanel("c")];
  assertEquals(
    unusedAccountContainers([21, 22], panels).join(","),
    "22",
    "only tracked containers without a panel are unused",
  );
  assertEquals(
    unusedAccountContainers([], panels).length,
    0,
    "untracked containers are never swept",
  );
}

function testParseTrackedContainers(): void {
  assertEquals(parseTrackedContainers("[3, 4]").join(","), "3,4", "ids kept");
  assertEquals(
    parseTrackedContainers('[0, -1, 2.5, "7", 8]').join(","),
    "8",
    "invalid ids dropped",
  );
  assertEquals(parseTrackedContainers("{").length, 0, "bad JSON is empty");
  assertEquals(parseTrackedContainers("{}").length, 0, "non-array is empty");
}

function testPresetWidths(): void {
  const byId = new Map(
    socialPresetPanels().map((panel: Panel) => [panel.id, panel]),
  );
  assertEquals(byId.get("social-zalo")?.width, 600, "Zalo needs 600px");
  assertEquals(byId.get("social-whatsapp")?.width, 520, "WhatsApp 520px");
  assertEquals(byId.get("social-gmail")?.width, 0, "Gmail uses global width");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    {
      name: "defaults start with social panels",
      fn: testDefaultsStartWithSocialPanels,
    },
    {
      name: "preset panels are valid web panels",
      fn: testPresetPanelsAreValidWebPanels,
    },
    {
      name: "Facebook and Messenger share one container",
      fn: testFacebookAndMessengerShareOneContainer,
    },
    {
      name: "user panels and chosen containers are kept",
      fn: testUserPanelsAndChosenContainersAreKept,
    },
    {
      name: "failed container leaves panel unchanged",
      fn: testFailedContainerLeavesPanelUnchanged,
    },
    { name: "next account container name", fn: testNextAccountContainerName },
    { name: "account base name", fn: testAccountBaseName },
    { name: "unused account containers", fn: testUnusedAccountContainers },
    { name: "parse tracked containers", fn: testParseTrackedContainers },
    { name: "preset widths", fn: testPresetWidths },
    {
      name: "new profiles unload idle panels",
      fn: testNewProfilesUnloadIdlePanels,
    },
  ];

  const failures: string[] = [];
  for (const test of tests) {
    try {
      test.fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${test.name}: ${message}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(`socialPreset.test.ts failures: ${failures.join(" | ")}`);
  }
}
