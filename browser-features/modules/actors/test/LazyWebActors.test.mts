// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

type ActorTable = Record<string, WindowActorOptions>;

function actorTable(): ActorTable {
  const glue = ChromeUtils.importESModule(
    "resource://noraneko/modules/BrowserGlue.sys.mjs",
  ) as { JS_WINDOW_ACTORS?: ActorTable };
  assert(glue.JS_WINDOW_ACTORS, "BrowserGlue exposes its actor table");
  return glue.JS_WINDOW_ACTORS;
}

/**
 * The scraper only serves Floorp OS / MCP (off by default). Without child
 * events Gecko creates it on the first getActor() instead of loading its
 * 178 KB child module into every web process and every iframe.
 */
function testWebScraperIsCreatedOnDemandOnly(): void {
  const scraper = actorTable().NRWebScraper;
  assertEquals(
    Object.keys(scraper.child?.events ?? {}).length,
    0,
    "NRWebScraper must not listen to page events",
  );
}

/** The parent ignores subframe pageshow, so subframes need no PWA actor. */
function testPwaActorIsTopFrameOnly(): void {
  assertEquals(
    actorTable().NRProgressiveWebApp.allFrames ?? false,
    false,
    "NRProgressiveWebApp must attach to top-level documents only",
  );
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "web scraper actor is created on demand only",
      fn: testWebScraperIsCreatedOnDemandOnly,
    },
    { name: "PWA actor is top-frame only", fn: testPwaActorIsTopFrameOnly },
  ];
  await runTests("LazyWebActors.test.mts", tests);
}
