// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  runTests,
} from "../../../../chrome/test/utils/test_harness.ts";
import {
  iconOutlivesClose,
  launchOnlyRestores,
  shouldHideOnClose,
} from "../tray-policy.ts";

export async function runAllTests(): Promise<void> {
  await runTests("trayPolicy.test.mts", [
    {
      name: "only the last ordinary window hides",
      fn() {
        assert(shouldHideOnClose(true, true, false), "last window hides");
        assert(!shouldHideOnClose(true, true, true), "another one is open");
        assert(!shouldHideOnClose(true, false, false), "private or popup");
        assert(!shouldHideOnClose(false, true, false), "turned off");
      },
    },
    {
      name: "a bare second launch only restores the hidden window",
      fn() {
        assert(launchOnlyRestores(true, true, 0), "bare launch");
        assert(!launchOnlyRestores(true, true, 1), "a link still opens");
        assert(!launchOnlyRestores(false, true, 0), "nothing hidden");
        assert(!launchOnlyRestores(true, false, 0), "first launch");
      },
    },
    {
      name: "the icon goes with the last browser window",
      fn() {
        assert(!iconOutlivesClose(true, false), "last browser window closed");
        assert(
          iconOutlivesClose(true, true),
          "a window, maybe hidden, is left",
        );
        assert(iconOutlivesClose(false, false), "a dialog closed");
      },
    },
  ]);
}
