// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../chrome/test/utils/test_harness.ts";
import { mayFetchExperimentsManifest } from "../network-policy.ts";

const base = {
  enabled: false,
  manifestOverride: null,
  nonLocalConnectionsDisabled: false,
};

const tests: TestCase[] = [
  {
    name: "Trome default makes no request to Floorp's manifest",
    fn() {
      assertEquals(mayFetchExperimentsManifest(base), false, "off by default");
    },
  },
  {
    name: "opting in fetches the manifest",
    fn() {
      assertEquals(
        mayFetchExperimentsManifest({ ...base, enabled: true }),
        true,
        "floorp.experiments.enabled=true",
      );
    },
  },
  {
    name: "a local manifest override is still honoured",
    fn() {
      assertEquals(
        mayFetchExperimentsManifest({
          ...base,
          manifestOverride: "http://127.0.0.1:8000/experiments.json",
        }),
        true,
        "manifestUrl override for local testing",
      );
    },
  },
  {
    name: "test environments without network never fetch the default",
    fn() {
      assertEquals(
        mayFetchExperimentsManifest({
          ...base,
          enabled: true,
          nonLocalConnectionsDisabled: true,
        }),
        false,
        "MOZ_DISABLE_NONLOCAL_CONNECTIONS=1",
      );
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("networkPolicy.test.ts", tests);
}
