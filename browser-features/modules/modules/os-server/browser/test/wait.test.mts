// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../../chrome/test/utils/test_harness.ts";
import {
  activeWaitCount,
  MAX_CONCURRENT_WAITS,
  MAX_WAIT_MS,
  parseWaitRequest,
  UNREAD_CHANGED_TOPIC,
  urlMatcher,
  waitForBrowserEvent,
} from "../wait.sys.mts";

const q = (s: string) => new URLSearchParams(s);

function testParseDefaultsAndClamp(): void {
  const req = parseWaitRequest(q("event=load"));
  assert(!("error" in req), "load needs nothing else");
  if (!("error" in req)) {
    assertEquals(req.timeoutMs, 30_000, "default timeout 30 s");
  }
  const long = parseWaitRequest(q("event=load&timeoutMs=999999"));
  assertEquals(
    "error" in long ? -1 : long.timeoutMs,
    MAX_WAIT_MS,
    "clamped to 120 s",
  );
}

function testParseErrors(): void {
  const cases: Array<[string, string]> = [
    ["event=nope", "unknown event"],
    ["", "missing event"],
    ["event=url", "url needs a pattern"],
    ["event=element&instanceId=a", "element needs a selector"],
    ["event=element&selector=p", "element needs an instance"],
    ["event=load&timeoutMs=-1", "negative timeout"],
    ["event=load&timeoutMs=abc", "bad timeout"],
    ["event=url&pattern=/[/", "bad regular expression"],
  ];
  for (const [query, label] of cases) {
    assert("error" in parseWaitRequest(q(query)), label);
  }
}

function testUrlMatcher(): void {
  assertEquals(
    urlMatcher("studio")("https://studio.youtube.com/x"),
    true,
    "substring",
  );
  assertEquals(
    urlMatcher("studio")("https://www.tiktok.com/"),
    false,
    "no substring",
  );
  assertEquals(
    urlMatcher("https://*.tiktok.com/*")("https://www.tiktok.com/upload"),
    true,
    "glob",
  );
  assertEquals(
    urlMatcher("https://*.tiktok.com/")("https://www.tiktok.com/upload"),
    false,
    "glob is anchored",
  );
  assertEquals(
    urlMatcher("/video\\/\\d+$/")("https://a/video/42"),
    true,
    "regex",
  );
  assertEquals(urlMatcher("/ABC/i")("x abc"), true, "regex flags");
  assertEquals(urlMatcher("a.b")("axb"), false, "substring is literal");
}

async function testUnreadChangeTopic(): Promise<void> {
  const deps = {
    getBrowser: () => null,
    waitForElement: () => Promise.resolve(false),
  };
  const pending = waitForBrowserEvent(
    { event: "unread-change", timeoutMs: 2000 },
    deps,
  );
  Services.obs.notifyObservers(
    null as unknown as nsISupports,
    UNREAD_CHANGED_TOPIC,
    "not json",
  );
  const result = await pending;
  assertEquals(result.matched, true, "observer topic settles the wait");
  assertEquals(result.event?.data, "not json", "non-JSON data passed as text");
  assertEquals(UNREAD_CHANGED_TOPIC, "trome-unread-changed", "topic name");
}

async function testTimeoutAndUnknownInstance(): Promise<void> {
  const deps = {
    getBrowser: () => null,
    waitForElement: () => Promise.resolve(false),
  };
  const t0 = Date.now();
  const result = await waitForBrowserEvent(
    { event: "unread-change", timeoutMs: 100 },
    deps,
  );
  assertEquals(result.matched, false, "times out unmatched");
  assert(Date.now() - t0 < 1500, "within the timeout");
  let threw = "";
  try {
    await waitForBrowserEvent(
      { event: "load", instanceId: "missing", timeoutMs: 100 },
      deps,
    );
  } catch (e) {
    threw = String(e);
  }
  assert(/Instance not found/.test(threw), "unknown instance throws");
}

function fakeSignal() {
  let aborted = false;
  const fns = new Set<() => void>();
  return {
    get aborted() {
      return aborted;
    },
    onAbort(fn: () => void) {
      fns.add(fn);
      return () => fns.delete(fn);
    },
    abort() {
      aborted = true;
      for (const fn of fns) fn();
    },
    listeners: () => fns.size,
  };
}

async function testClientHangUpEndsWait(): Promise<void> {
  const deps = {
    getBrowser: () => null,
    waitForElement: () => Promise.resolve(false),
  };
  const signal = fakeSignal();
  const t0 = Date.now();
  const pending = waitForBrowserEvent(
    { event: "unread-change", timeoutMs: 60_000 },
    deps,
    signal,
  );
  setTimeout(() => signal.abort(), 50);
  const result = await pending;
  assertEquals(result.aborted, true, "hang-up ends the wait");
  assert(Date.now() - t0 < 2000, "well before the timeout");
  assertEquals(signal.listeners(), 0, "abort listener removed");
  assertEquals(activeWaitCount(), 0, "no wait left running");
}

async function testConcurrentWaitsCapped(): Promise<void> {
  const deps = {
    getBrowser: () => null,
    waitForElement: () => Promise.resolve(false),
  };
  const signals = Array.from({ length: MAX_CONCURRENT_WAITS }, fakeSignal);
  const running = signals.map((signal) =>
    waitForBrowserEvent(
      { event: "unread-change", timeoutMs: 60_000 },
      deps,
      signal,
    )
  );
  let error = "";
  try {
    await waitForBrowserEvent({ event: "unread-change", timeoutMs: 10 }, deps);
  } catch (e) {
    error = (e as Error).name;
  }
  assertEquals(error, "TooManyWaitsError", "one wait too many is refused");
  for (const signal of signals) signal.abort();
  await Promise.all(running);
  assertEquals(activeWaitCount(), 0, "slots freed");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    { name: "parse defaults and clamp", fn: testParseDefaultsAndClamp },
    { name: "parse errors", fn: testParseErrors },
    { name: "url matcher", fn: testUrlMatcher },
    { name: "unread-change topic", fn: testUnreadChangeTopic },
    { name: "timeout and unknown instance", fn: testTimeoutAndUnknownInstance },
    { name: "client hang-up ends the wait", fn: testClientHangUpEndsWait },
    { name: "concurrent waits capped", fn: testConcurrentWaitsCapped },
  ];
  await runTests("wait.test.mts", tests);
}
