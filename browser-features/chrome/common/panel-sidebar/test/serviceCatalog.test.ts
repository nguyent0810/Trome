// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  addedCatalogKeys,
  catalogGridMove,
  catalogPanel,
  catalogService,
  SERVICE_CATALOG,
  serviceMonogram,
} from "../utils/service-catalog.ts";
import { SOCIAL_CONTAINER_GROUPS } from "../utils/social-preset.ts";
import type { Panel } from "../utils/type.ts";
import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function web(id: string, url: string): Panel {
  return {
    id,
    type: "web",
    url,
    width: 0,
    icon: undefined,
    userContextId: undefined,
    zoomLevel: undefined,
    userAgent: false,
    extensionId: undefined,
  };
}

function testCatalogShape(): void {
  const keys = new Set<string>();
  for (const service of SERVICE_CATALOG) {
    assert(!keys.has(service.key), `unique key ${service.key}`);
    keys.add(service.key);
    assert(service.url.startsWith("https://"), `${service.key} uses https`);
    assert(
      service.hosts.includes(new URL(service.url).hostname),
      `${service.key} lists its own host`,
    );
    assert(service.name.length > 0, `${service.key} has a name`);
  }
  for (
    const key of [
      "instagram",
      "discord",
      "teams",
      "outlook",
      "x",
      "linkedin",
      "tiktok",
      "notion",
      "chatgpt",
      "google-calendar",
      "google-drive",
      "youtube-music",
      "messenger",
      "zalo",
    ]
  ) {
    assert(catalogService(key), `catalog has ${key}`);
  }
}

function testSharedLogins(): void {
  const group = (key: string) => catalogService(key)?.group.name;
  const google = SOCIAL_CONTAINER_GROUPS.find((g) => g.key === "google");
  assertEquals(group("google-calendar"), google?.name, "Calendar -> Google");
  assertEquals(group("google-drive"), google?.name, "Drive -> Google");
  assertEquals(group("youtube-music"), google?.name, "YouTube Music -> Google");
  assertEquals(group("gmail"), google?.name, "Gmail -> Google");
  assertEquals(group("teams"), group("outlook"), "Teams and Outlook share");
  assertEquals(group("messenger"), group("facebook"), "Facebook login shared");
  assert(
    group("instagram") !== group("facebook"),
    "Instagram signs in on its own",
  );
}

function testAddedDetection(): void {
  const panels = [
    web("a", "https://mail.google.com/mail/u/0/#inbox"),
    web("b", "https://twitter.com/home"),
    web("c", "https://www.notion.so/workspace"),
    web("d", "https://calendar.google.com.evil.example/"),
    { ...web("e", "https://discord.com/app"), type: "static" as const },
  ];
  const added = addedCatalogKeys(panels);
  assert(added.has("gmail"), "Gmail found by host");
  assert(added.has("x"), "X found by its old host");
  assert(added.has("notion"), "Notion found with www");
  assert(!added.has("google-calendar"), "look-alike host is not Calendar");
  assert(!added.has("discord"), "only web panels count");
  assert(!added.has("google-drive"), "Drive not added");
  assertEquals(addedCatalogKeys([web("z", "not a url")]).size, 0, "bad url");
}

function testCatalogPanel(): void {
  const instagram = catalogService("instagram")!;
  const panel = catalogPanel(instagram, 7);
  assertEquals(panel.id, "social-instagram", "stable id");
  assertEquals(panel.type, "web", "web panel");
  assertEquals(panel.url, instagram.url, "url");
  assertEquals(panel.userContextId, 7, "container");
  assertEquals(panel.userAgent, instagram.mobileUserAgent, "user agent");
  assertEquals(panel.keepAlive, instagram.keepAlive, "keep alive");
  assertEquals(catalogPanel(instagram, null).userContextId, 0, "no container");
}

function testMonogram(): void {
  assertEquals(serviceMonogram("Google Drive"), "D", "last word");
  assertEquals(serviceMonogram("zalo"), "Z", "upper case");
  assertEquals(serviceMonogram(""), "?", "empty name");
}

function testGridMove(): void {
  // 10 tiles in 4 columns: rows 0-3, 4-7, 8-9.
  const move = (index: number, key: string) =>
    catalogGridMove(index, key, 10, 4);
  assertEquals(move(0, "ArrowRight"), 1, "right");
  assertEquals(move(3, "ArrowRight"), 4, "right wraps to the next row");
  assertEquals(move(9, "ArrowRight"), 9, "stops at the last tile");
  assertEquals(move(0, "ArrowLeft"), 0, "stops at the first tile");
  assertEquals(move(5, "ArrowDown"), 9, "down to the shorter last row");
  assertEquals(move(2, "ArrowDown"), 6, "down");
  assertEquals(move(6, "ArrowUp"), 2, "up");
  assertEquals(move(1, "ArrowUp"), 1, "top row stays");
  assertEquals(move(6, "Home"), 0, "home");
  assertEquals(move(2, "End"), 9, "end");
  assertEquals(move(2, "Enter"), null, "other keys are not handled");
}

export function runAllTests(): void {
  const tests: TestCase[] = [
    { name: "catalog shape", fn: testCatalogShape },
    { name: "shared logins", fn: testSharedLogins },
    { name: "added detection", fn: testAddedDetection },
    { name: "catalog panel", fn: testCatalogPanel },
    { name: "monogram", fn: testMonogram },
    { name: "grid move", fn: testGridMove },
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
    throw new Error(`serviceCatalog.test.ts failures: ${failures.join(" | ")}`);
  }
}
