// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  isWorkspaceSyncConfigured,
  startWhenWorkspaceSyncConfigured,
  SYNC_ACCOUNT_PREF,
  SYNC_MANUAL_TEST_PREF,
  type SyncGatePrefs,
} from "../utils/workspace-sync-gate.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

function fakePrefs(initial: Record<string, string | boolean> = {}) {
  const values = new Map<string, string | boolean>(Object.entries(initial));
  const observers = new Map<string, Set<() => void>>();
  const prefs: SyncGatePrefs = {
    readString: (name) => {
      const value = values.get(name);
      return typeof value === "string" ? value : "";
    },
    readBool: (name) => values.get(name) === true,
    addObserver: (name, callback) => {
      if (!observers.has(name)) observers.set(name, new Set());
      observers.get(name)!.add(callback);
    },
    removeObserver: (name, callback) => observers.get(name)?.delete(callback),
  };
  const set = (name: string, value: string | boolean) => {
    values.set(name, value);
    for (const callback of [...(observers.get(name) ?? [])]) callback();
  };
  const observerCount = () =>
    [...observers.values()].reduce((sum, set) => sum + set.size, 0);
  return { prefs, set, observerCount };
}

function testNotConfiguredWithoutAnAccount(): void {
  assertEquals(
    isWorkspaceSyncConfigured(fakePrefs().prefs),
    false,
    "no account",
  );
  assertEquals(
    isWorkspaceSyncConfigured(
      fakePrefs({ [SYNC_ACCOUNT_PREF]: "me@example.com" }).prefs,
    ),
    true,
    "a connected Sync account",
  );
  assertEquals(
    isWorkspaceSyncConfigured(
      fakePrefs({ [SYNC_MANUAL_TEST_PREF]: true }).prefs,
    ),
    true,
    "the manual sync verification profile",
  );
}

function testStartsNowWhenConfigured(): void {
  const fake = fakePrefs({ [SYNC_ACCOUNT_PREF]: "me@example.com" });
  let started = 0;
  startWhenWorkspaceSyncConfigured(fake.prefs, () => started++);
  assertEquals(started, 1, "starts immediately");
  assertEquals(fake.observerCount(), 0, "and watches nothing");
}

function testStartsOnceOnSignIn(): void {
  const fake = fakePrefs();
  let started = 0;
  startWhenWorkspaceSyncConfigured(fake.prefs, () => started++);
  assertEquals(started, 0, "nothing is imported before sign-in");
  fake.set(SYNC_ACCOUNT_PREF, "");
  assertEquals(started, 0, "an empty account is not a sign-in");
  fake.set(SYNC_ACCOUNT_PREF, "me@example.com");
  assertEquals(started, 1, "signing in starts sync in the open window");
  assertEquals(fake.observerCount(), 0, "observers are removed after start");
  fake.set(SYNC_ACCOUNT_PREF, "other@example.com");
  assertEquals(started, 1, "it starts only once");
}

function testStopRemovesObservers(): void {
  const fake = fakePrefs();
  let started = 0;
  const stop = startWhenWorkspaceSyncConfigured(fake.prefs, () => started++);
  stop();
  assertEquals(fake.observerCount(), 0, "a closed window stops waiting");
  fake.set(SYNC_ACCOUNT_PREF, "me@example.com");
  assertEquals(started, 0, "and never starts");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "not configured without an account",
      fn: testNotConfiguredWithoutAnAccount,
    },
    { name: "starts now when configured", fn: testStartsNowWhenConfigured },
    { name: "starts once on sign-in", fn: testStartsOnceOnSignIn },
    { name: "stop removes observers", fn: testStopRemovesObservers },
  ];
  await runTests("workspaceSyncGate.test.ts", tests);
}
