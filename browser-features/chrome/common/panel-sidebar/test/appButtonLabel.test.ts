// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import i18next from "i18next";
import { assertEquals, runTests } from "../../../test/utils/test_harness.ts";
import { APP_BUTTON_KEYS, appButtonLabel } from "../utils/app-button-label.ts";
import { formatClock } from "../utils/inbox-format.ts";
import type { AppButtonLabelState } from "../utils/type.ts";

/** Echoes the key and its options, so the tests do not depend on a locale. */
const t = (key: string, options?: Record<string, string | number>) =>
  options ? `${key}${JSON.stringify(options)}` : key;
const time = (ms: number) => `@${ms}`;

const base: AppButtonLabelState = {
  name: "Messenger · Facebook",
  unread: { count: 0, dot: false },
  sleeping: false,
  mutedUntil: undefined,
};

function testPlainApp(): void {
  assertEquals(appButtonLabel(base, t, time), "Messenger · Facebook", "name");
}

function testUnread(): void {
  assertEquals(
    appButtonLabel({ ...base, unread: { count: 3, dot: false } }, t, time),
    `Messenger · Facebook, ${APP_BUTTON_KEYS.unread}{"count":3}`,
    "count",
  );
  assertEquals(
    appButtonLabel({ ...base, unread: { count: 0, dot: true } }, t, time),
    `Messenger · Facebook, ${APP_BUTTON_KEYS.activity}`,
    "activity without a number",
  );
  assertEquals(
    appButtonLabel({ ...base, unread: null }, t, time),
    "Messenger · Facebook",
    "Focus hides the badge: nothing to announce",
  );
}

function testSleepingAndMuted(): void {
  assertEquals(
    appButtonLabel(
      {
        ...base,
        unread: { count: 12, dot: false },
        sleeping: true,
        mutedUntil: null,
      },
      t,
      time,
    ),
    `Messenger · Facebook, ${APP_BUTTON_KEYS.unread}{"count":12}, ` +
      `${APP_BUTTON_KEYS.sleeping}, ${APP_BUTTON_KEYS.muted}`,
    "every state, in order",
  );
  assertEquals(
    appButtonLabel({ ...base, mutedUntil: 1000 }, t, time),
    `Messenger · Facebook, ${APP_BUTTON_KEYS.mutedUntil}{"time":"@1000"}`,
    "muted for a while",
  );
}

/** The keys exist in the loaded locale (en-US or vi-VN). */
function testKeysAreTranslated(): void {
  for (const key of Object.values(APP_BUTTON_KEYS)) {
    const text = i18next.t(key, { count: 2, time: "17:30" });
    assertEquals(text !== key && text.length > 0, true, `${key} translated`);
  }
  const label = appButtonLabel(
    {
      ...base,
      unread: { count: 2, dot: false },
      sleeping: true,
      mutedUntil: null,
    },
    (key, options) => i18next.t(key, options),
    formatClock,
  );
  assertEquals(label.includes("2"), true, `real label: ${label}`);
}

export async function runAllTests(): Promise<void> {
  await runTests("appButtonLabel.test.ts", [
    { name: "a plain app says its name", fn: testPlainApp },
    { name: "unread counts and activity", fn: testUnread },
    { name: "asleep and muted", fn: testSleepingAndMuted },
    { name: "keys are translated", fn: testKeysAreTranslated },
  ]);
}
