// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser
import {
  assert,
  assertEquals,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";
import {
  button,
  calls,
  click,
  element,
  executeCases,
  faults,
  input,
  pause,
  prefs,
  runFixture,
  until,
  writes,
} from "../../../../libs/ui/test/page-fixture.ts";
import { state } from "./bridge.ts";
const THEME = "layout.css.prefers-color-scheme.content-override";
const MODE = "floorp.releaseNotes.mode";
const CATEGORY = "browser.contentblocking.category";
const GPC = "privacy.globalprivacycontrol.enabled";
async function step(path: string, selector: string) {
  await input("nav select", path);
  await until(
    () => document.querySelector(selector),
    `Welcome ${path} did not render`,
  );
  await pause();
}
async function finishStep() {
  await step("/finish", "#welcome-content h2");
  // Privacy also has an h2. Wait for the lazy Finish route's own actions,
  // rather than accepting the previous page during its asynchronous load.
  await until(
    () => {
      const actions = [...document.querySelectorAll<HTMLButtonElement>(
        "#welcome-content button",
      )];
      return ["Set as Default Browser", "Start using Trome"].every((label) =>
        actions.some((action) => action.textContent?.trim() === label)
      );
    },
    "Welcome finish actions did not render",
  );
}
export async function runPageTests() {
  await until(
    () => document.querySelector("nav select"),
    "Welcome did not start",
    15000,
  );
  const tests: TestCase[] = [{
    name: "Welcome Trome brand and fonts load without saving initial choices",
    fn: async () => {
      await until(
        () => document.querySelector("header [role=img][aria-label=Trome] svg"),
        "Trome brand missing",
      );
      assert(
        !document.querySelector("header img[alt=Floorp]"),
        "Floorp logo still shown",
      );
      for (
        const [font, sample] of [
          ["Inter", "Trome"],
          ["Inter", "Tiếng Việt"],
          ["Noto Sans JP", "設定"],
        ]
      ) {
        const loaded = await document.fonts.load(`16px "${font}"`, sample);
        assert(
          loaded.length > 0 && loaded.every((face) => face.status === "loaded"),
          `${font} failed to load`,
        );
      }
      assertEquals(
        prefs.get("floorp.browser.welcome.page.shown"),
        true,
        "Shown marker",
      );
      assert(
        !writes.some((write) =>
          write.method === THEME || write.method === MODE
        ),
        "Initial render changed user choices",
      );
    },
  }];
  for (
    const [theme, value] of [["dark", 0], ["light", 1], ["system", 2]] as const
  ) {
    tests.push({
      name: `Welcome ${theme} theme persists across steps`,
      fn: async () => {
        await step("/customize", "#setup-engine");
        await click(`input[type=radio][value=${theme}]`);
        await until(
          () => prefs.get(THEME) === value,
          "Theme value did not save",
        );
        await step("/", "#setup-title");
        await step("/customize", "#setup-engine");
        assert(
          element<HTMLInputElement>(`input[type=radio][value=${theme}]`)
            .checked,
          "Theme selection was lost",
        );
      },
    });
  }
  tests.push({
    name: "Welcome theme failure retains previous selection",
    fn: async () => {
      faults.write = THEME;
      try {
        await click("input[type=radio][value=dark]");
        await until(
          () => document.querySelector("[role=alert]"),
          "Theme error missing",
        );
        assertEquals(prefs.get(THEME), 2, "Failed theme saved");
        assert(
          element<HTMLInputElement>("input[value=system]").checked,
          "Failed theme shown as saved",
        );
      } finally {
        faults.write = "";
      }
    },
  });
  for (const engine of ["duckduckgo", "bing", "google"]) {
    tests.push({
      name: `Welcome ${engine} search selection saves and reloads`,
      fn: async () => {
        await step("/customize", "#setup-engine");
        await input("#setup-engine", engine);
        assertEquals(state.engine, engine, "Search engine backend");
        await step("/", "#setup-title");
        await step("/customize", "#setup-engine");
        assertEquals(
          element<HTMLSelectElement>("#setup-engine").value,
          engine,
          "Search engine reload",
        );
      },
    });
  }
  tests.push({
    name: "Welcome rejected search selection stays unchanged",
    fn: async () => {
      state.fail = "engine";
      try {
        await input("#setup-engine", "bing");
        await until(
          () => document.querySelector("[role=alert]"),
          "Search error missing",
        );
        assertEquals(
          element<HTMLSelectElement>("#setup-engine").value,
          "google",
          "Rejected engine shown as selected",
        );
      } finally {
        state.fail = "";
      }
    },
  });
  tests.push({
    name: "Welcome language install failure does not apply locale",
    fn: async () => {
      await step("/localization", "#setup-language");
      state.fail = "install";
      try {
        await input("#setup-language", "en-GB");
        await until(
          () => document.querySelector("[role=alert]"),
          "Install error missing",
        );
        assertEquals(state.locale, "en-US", "Failed install applied");
      } finally {
        state.fail = "";
      }
    },
  });
  tests.push({
    name: "Welcome language installs then applies and reloads",
    fn: async () => {
      calls.length = 0;
      await input("#setup-language", "en-GB");
      await until(() => state.locale === "en-GB", "Locale not applied");
      assertEquals(
        calls.filter((call) => /LangPack|AppLocale/.test(call.method)).map((
          call,
        ) => call.method).join(","),
        "NRInstallLangPack,NRSetAppLocale",
        "Install before apply",
      );
      await step("/", "#setup-title");
      await step("/localization", "#setup-language");
      assertEquals(
        element<HTMLSelectElement>("#setup-language").value,
        "en-GB",
        "Locale reload",
      );
    },
  });
  tests.push({
    name: "Welcome system language keeps region",
    fn: async () => {
      await button("Use System Language");
      await until(
        () => state.locale === "en-US",
        "System locale did not use installed en-US",
      );
      await until(
        () => element<HTMLSelectElement>("#setup-language").value === "en-US",
        "System locale selection did not render",
      );
    },
  });
  tests.push({
    name: "Welcome rejected locale is not displayed as applied",
    fn: async () => {
      await input("#setup-language", "en-US");
      state.fail = "locale";
      try {
        await input("#setup-language", "en-GB");
        await until(
          () => document.querySelector("[role=alert]"),
          "Locale error missing",
        );
        assertEquals(
          element<HTMLSelectElement>("#setup-language").value,
          "en-US",
          "Rejected locale shown as selected",
        );
      } finally {
        state.fail = "";
      }
    },
  });
  for (const path of ["/features", "/hub", "/customize", "/privacy"]) {
    tests.push({
      name: `Welcome ${path} navigation renders content`,
      fn: async () => {
        await step(
          path,
          path === "/privacy" ? "input[value=strict]" : "#welcome-content h2",
        );
        assert(
          element("#welcome-content").textContent!.trim().length > 100,
          "Blank welcome page",
        );
      },
    });
  }
  tests.push({
    name: "Welcome privacy level stays a draft until completion",
    fn: async () => {
      for (const level of ["standard", "strict"]) {
        await click(`input[type=radio][value=${level}]`);
        await step("/customize", "#setup-engine");
        await step("/privacy", "input[value=strict]");
        await until(
          () => element<HTMLInputElement>(`input[value=${level}]`).checked,
          `${level} selection lost`,
        );
        assert(!prefs.has(CATEGORY), "Privacy saved before completion");
        assert(!prefs.has(GPC), "GPC saved before completion");
      }
      assert(!prefs.has(MODE), "Release notes saved before completion");
    },
  });
  tests.push({
    name: "Welcome default browser reports failure and success",
    fn: async () => {
      await finishStep();
      state.fail = "default";
      try {
        await button("Set as Default Browser");
        await until(
          () => document.querySelector("[role=alert]"),
          "Default browser failure not shown",
        );
      } finally {
        state.fail = "";
      }
      await button("Set as Default Browser");
      assert(
        calls.some((call) => call.method === "NRSetDefaultBrowser"),
        "Default browser API not called",
      );
    },
  });
  tests.push({
    name: "Welcome completion failure keeps page open; retry applies choices",
    fn: async () => {
      await finishStep();
      faults.write = CATEGORY;
      try {
        await button("Start using Trome");
        await until(
          () => document.querySelector("[role=alert]"),
          "Privacy failure missing",
        );
        assert(
          !calls.some((call) => call.method === "close"),
          "Closed after privacy save failure",
        );
      } finally {
        faults.write = "";
      }
      faults.write = MODE;
      try {
        await button("Start using Trome");
        await until(
          () => document.querySelector("[role=alert]"),
          "Completion failure missing",
        );
        assert(
          !calls.some((call) => call.method === "close"),
          "Closed after save failure",
        );
      } finally {
        faults.write = "";
      }
      await button("Start using Trome");
      await until(
        () => calls.some((call) => call.method === "close"),
        "Completion did not close",
      );
      assertEquals(
        prefs.get(MODE),
        "disabled",
        "Trome keeps release notes off",
      );
      assertEquals(prefs.get(CATEGORY), "strict", "Privacy draft applied");
      assertEquals(prefs.get(GPC), true, "Strict turns on GPC");
      assertEquals(
        prefs.get("floorp.releaseNotes.choiceConfirmed"),
        true,
        "Choice confirmed",
      );
      assert(
        calls.some((call) =>
          call.method === "open" && call.args[0] === "about:newtab"
        ),
        "New tab not opened",
      );
    },
  });
  await executeCases(tests);
}
export async function runAllTests() {
  await runFixture("http://localhost:5197/test/integration/index.html");
}
