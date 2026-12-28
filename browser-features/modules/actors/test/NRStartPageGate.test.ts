// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  isTrustedStartPage,
  type StartPageCaller,
} from "../NRStartPageGate.ts";
import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

function caller(overrides: Partial<StartPageCaller>): StartPageCaller {
  return {
    url: "",
    isSystemPrincipal: false,
    devLoaderAllowed: false,
    devNewtabPort: "5186",
    ...overrides,
  };
}

const tests: TestCase[] = [
  {
    name: "system principal is trusted",
    fn: () =>
      assertEquals(
        isTrustedStartPage(
          caller({ url: "about:blank", isSystemPrincipal: true }),
        ),
        true,
        "system",
      ),
  },
  {
    name: "the start page URLs are trusted",
    fn: () => {
      for (
        const url of [
          "about:newtab",
          "about:home",
          "about:newtab#x",
          "about:home?y=1",
          "chrome://noraneko-newtab/content/index.html",
        ]
      ) {
        assertEquals(isTrustedStartPage(caller({ url })), true, url);
      }
    },
  },
  {
    name: "other pages a web page can reach are refused",
    fn: () => {
      for (
        const url of [
          "about:blank",
          "about:srcdoc",
          "about:newtab-evil",
          "about:config",
          "https://example.com/",
          "chrome://noraneko-settings/content/index.html",
          "data:text/html,hi",
          "",
          "not a url",
        ]
      ) {
        assertEquals(isTrustedStartPage(caller({ url })), false, url);
      }
    },
  },
  {
    name: "the dev server page is trusted only with the dev loader on",
    fn: () => {
      const url = "http://localhost:5186/";
      assertEquals(isTrustedStartPage(caller({ url })), false, "loader off");
      assertEquals(
        isTrustedStartPage(caller({ url, devLoaderAllowed: true })),
        true,
        "loader on",
      );
      assertEquals(
        isTrustedStartPage(
          caller({ url: "http://127.0.0.1:5186/", devLoaderAllowed: true }),
        ),
        true,
        "loopback ip",
      );
      assertEquals(
        isTrustedStartPage(
          caller({ url: "http://localhost:5187/", devLoaderAllowed: true }),
        ),
        false,
        "other port",
      );
      assertEquals(
        isTrustedStartPage(
          caller({ url: "http://evil.test:5186/", devLoaderAllowed: true }),
        ),
        false,
        "other host",
      );
    },
  },
];

export async function runAllTests(): Promise<void> {
  await runTests("NRStartPageGate.test.ts", tests);
}
