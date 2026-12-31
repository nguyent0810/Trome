// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  DEFAULT_PUSH_SLEEP_MINUTES,
  isPushWake,
  mayFreeOnLowMemory,
  panelForOpenWindow,
  panelsWokenByPush,
  pushSleepMs,
  scopeOrigin,
} from "../utils/push-wake.ts";
import { hiddenUnloadMs } from "../utils/panel-lifecycle.ts";
import { socialPresetPanels } from "../utils/social-preset.ts";
import type { Panel, PanelSidebarConfig } from "../utils/type.ts";
import {
  assert,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";

function panel(id: string, extra: Partial<Panel> = {}): Panel {
  return {
    id,
    type: "web",
    url: "https://example.com/",
    width: 0,
    icon: undefined,
    userContextId: undefined,
    zoomLevel: undefined,
    userAgent: false,
    extensionId: undefined,
    ...extra,
  };
}

const telegram = panel("social-telegram", {
  url: "https://web.telegram.org/a/",
  userContextId: 11,
  keepAlive: true,
});

const config: PanelSidebarConfig = {
  globalWidth: 400,
  autoUnload: false,
  position_start: true,
  displayed: true,
  webExtensionRunningEnabled: false,
  idleUnloadMinutes: 10,
};

export async function runAllTests(): Promise<void> {
  await runTests("pushWake.test.ts", [
    {
      name: "only Telegram sleeps early by default",
      fn() {
        const early = socialPresetPanels().filter((p) => isPushWake(p));
        assertEquals(
          early.map((p) => p.id).join(","),
          "social-telegram",
          "only the Telegram preset",
        );
        assert(isPushWake(telegram), "preset Telegram");
        assert(
          isPushWake(panel("added", { url: "https://web.telegram.org/k/" })),
          "Telegram K added from the catalog",
        );
        assert(
          !isPushWake({ ...telegram, pushWake: false }),
          "the user's choice wins",
        );
        assert(
          isPushWake(panel("x", { pushWake: true })),
          "any app the user turns it on for",
        );
        assert(
          !isPushWake(panel("s", { type: "static", pushWake: true })),
          "built-in panels never",
        );
        assert(!isPushWake(undefined), "deleted panel");
        assert(!isPushWake(panel("bad", { url: "not a url" })), "bad url");
      },
    },
    {
      name: "sleep minutes",
      fn() {
        assertEquals(DEFAULT_PUSH_SLEEP_MINUTES, 5, "default is 5 minutes");
        assertEquals(pushSleepMs(5), 300_000, "minutes to ms");
        assertEquals(pushSleepMs(0), 0, "0 turns early sleep off");
        assertEquals(pushSleepMs(-1), 0, "negative is off");
        assertEquals(pushSleepMs(Number.NaN), 0, "NaN is off");
        assertEquals(
          pushSleepMs(10_000_000),
          24 * 60 * 60_000,
          "capped at a day: setTimeout must not overflow",
        );
      },
    },
    {
      name: "a hidden push app unloads after the push delay, kept or not",
      fn() {
        assertEquals(
          hiddenUnloadMs(telegram, null, config, 5),
          300_000,
          "hidden Telegram unloads after the push delay",
        );
        assertEquals(
          hiddenUnloadMs(telegram, "social-telegram", config, 5),
          0,
          "shown",
        );
        assertEquals(
          hiddenUnloadMs(telegram, null, config, 0),
          0,
          "early sleep off: a kept app stays",
        );
        assertEquals(
          hiddenUnloadMs({ ...telegram, keepAlive: false }, null, config, 0),
          600_000,
          "early sleep off: the ordinary idle delay",
        );
        assertEquals(
          hiddenUnloadMs({ ...telegram, keepAlive: false }, null, config, 30),
          600_000,
          "the shorter delay wins",
        );
        assertEquals(
          hiddenUnloadMs(
            telegram,
            null,
            { ...config, idleUnloadMinutes: 0 },
            5,
          ),
          300_000,
          '"never unload" is about apps without push',
        );
      },
    },
    {
      name: "other apps keep their old rules",
      fn() {
        const kept = panel("wa", { keepAlive: true });
        assertEquals(hiddenUnloadMs(kept, null, config, 5), 0, "kept");
        assertEquals(
          hiddenUnloadMs(panel("fb"), null, config, 5),
          600_000,
          "ordinary app uses the normal delay",
        );
        assertEquals(
          hiddenUnloadMs(undefined, null, config, 5),
          0,
          "deleted panel",
        );
        assertEquals(
          hiddenUnloadMs(panel("s", { type: "static" }), null, config, 5),
          0,
          "built-in panels never",
        );
      },
    },
    {
      name: "low memory frees push apps too",
      fn() {
        assert(mayFreeOnLowMemory(telegram, null), "hidden Telegram");
        assert(!mayFreeOnLowMemory(telegram, "social-telegram"), "shown");
        assert(
          !mayFreeOnLowMemory(panel("wa", { keepAlive: true }), null),
          "kept app without push",
        );
        assert(mayFreeOnLowMemory(panel("fb"), null), "ordinary app");
      },
    },
    {
      name: "push scope to origin",
      fn() {
        assertEquals(
          scopeOrigin("https://web.telegram.org/a/"),
          "https://web.telegram.org",
          "path dropped",
        );
        assertEquals(
          scopeOrigin("https://chat.zalo.me:8443/x"),
          "https://chat.zalo.me:8443",
          "port kept",
        );
        assertEquals(
          scopeOrigin("moz-extension://abc/"),
          null,
          "not a web origin",
        );
        assertEquals(scopeOrigin(""), null, "empty scope");
        assertEquals(scopeOrigin(null), null, "no scope");
      },
    },
    {
      name: "a push dots sleeping panels of its origin and container",
      fn() {
        const second = { ...telegram, id: "tg-2", userContextId: 12 };
        const panels = [telegram, second, panel("other")];
        const loaded = new Set<string>();
        const woken = (scope: string, uc: number) =>
          panelsWokenByPush(panels, scope, uc, (id) => loaded.has(id)).join(
            ",",
          );
        assertEquals(
          woken("https://web.telegram.org/a/", 11),
          "social-telegram",
          "sleeping panel of the origin and container",
        );
        assertEquals(
          woken("https://web.telegram.org/k/", 12),
          "tg-2",
          "second container",
        );
        assertEquals(woken("https://web.telegram.org/", 0), "", "no container");
        assertEquals(woken("https://telegram.org/", 11), "", "other origin");
        loaded.add("social-telegram");
        assertEquals(
          woken("https://web.telegram.org/a/", 11),
          "",
          "a loaded page shows its own unread count",
        );
        assertEquals(woken("not a scope", 11), "", "bad scope");
      },
    },
    {
      name: "a notification click opens the app's panel",
      fn() {
        const facebook = panel("social-facebook", {
          url: "https://www.facebook.com/",
          userContextId: 6,
        });
        const messages = panel("social-messenger", {
          url: "https://www.facebook.com/messages/",
          userContextId: 6,
        });
        const panels = [facebook, messages, telegram];
        const loaded = new Set<string>();
        const pick = (origin: string, uc: number) =>
          panelForOpenWindow(panels, origin, uc, (id) => loaded.has(id));
        assertEquals(
          pick("https://web.telegram.org", 11),
          "social-telegram",
          "Telegram panel",
        );
        assertEquals(pick("https://web.telegram.org", 0), null, "container");
        assertEquals(pick("https://example.org", 11), null, "no panel");
        assertEquals(
          pick("https://www.facebook.com", 6),
          "social-facebook",
          "first in rail order",
        );
        loaded.add("social-messenger");
        assertEquals(
          pick("https://www.facebook.com", 6),
          "social-messenger",
          "a loaded one first",
        );
        assertEquals(
          panelForOpenWindow(
            [panel("s", { type: "static", url: "https://web.telegram.org/" })],
            "https://web.telegram.org",
            0,
            () => false,
          ),
          null,
          "web panels only",
        );
      },
    },
  ]);
}
