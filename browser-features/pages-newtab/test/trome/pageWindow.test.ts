// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { resolvePageWindow } from "../../src/components/TromeHome/pageWindow.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

type FakeWindow = { name: string; private: boolean };

const normal: FakeWindow = { name: "A", private: false };
const secret: FakeWindow = { name: "B", private: true };
const isPrivate = (w: FakeWindow) => w.private;

const tests: TestCase[] = [
  {
    name: "the page's own window, never another focused one",
    fn: () => {
      // B (private) may be the most recent window; only the page's own
      // top chrome window is ever considered.
      assertEquals(resolvePageWindow(normal, false, isPrivate), normal, "A");
    },
  },
  {
    name: "nothing when the window's privacy differs from the page's",
    fn: () => {
      assertEquals(resolvePageWindow(secret, false, isPrivate), null, "B");
      assertEquals(resolvePageWindow(normal, true, isPrivate), null, "A");
    },
  },
  {
    name: "a private page in its private window sees that window",
    fn: () => {
      assertEquals(resolvePageWindow(secret, true, isPrivate), secret, "B");
    },
  },
  {
    name: "no window (dev server page) or a failing check reads nothing",
    fn: () => {
      assertEquals(resolvePageWindow(null, false, isPrivate), null, "none");
      assertEquals(
        resolvePageWindow(normal, false, () => {
          throw new Error("boom");
        }),
        null,
        "throws",
      );
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("pageWindow.test.ts", tests);
}
