// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import { createRoot } from "solid-js";
import { render } from "@nora/solid-xul";
import {
  attachZenModeToWindow,
  COMPACT_MODE_KEY_ID,
  destroyZenModeForWindow,
  getZenModeController,
  installCompactModeKey,
  toggleZenModeForWindow,
  ZEN_MODE_HIDE_DELAY_MS,
  ZEN_MODE_PREF,
  ZEN_MODE_STYLE_ID,
  ZenModeMenuElement,
} from "../zen-mode.tsx";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";

type TestWindowBundle = {
  win: Window;
  doc: Document;
  toolbox: Element;
  dispatchWindowEvent: (event: Event) => boolean;
  /** Window listeners currently attached, by event type. */
  listeners: () => Record<string, number>;
};

function makeRect(
  width: number,
  height: number,
  left = 0,
  top = 0,
): DOMRect {
  return {
    x: left,
    y: top,
    width,
    height,
    left,
    top,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({ width, height, left, top }),
  } as DOMRect;
}

function setRect(
  element: Element,
  width: number,
  height: number,
  left = 0,
  top = 0,
): void {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => makeRect(width, height, left, top),
  });
}

function createTestWindow(): TestWindowBundle {
  const doc = document.implementation.createHTMLDocument("Zen test window");
  const windowEvents = new EventTarget();
  const toolbox = doc.createElement("div");
  toolbox.id = "navigator-toolbox";
  setRect(toolbox, 1000, 100, 0, 0);
  doc.body!.appendChild(toolbox);

  const hostWindow = window;
  const counts: Record<string, number> = {};
  const win = {
    document: doc,
    closed: false,
    innerWidth: 1000,
    innerHeight: 800,
    MutationObserver,
    setTimeout: hostWindow.setTimeout.bind(hostWindow),
    clearTimeout: hostWindow.clearTimeout.bind(hostWindow),
    addEventListener: (
      type: string,
      listener: EventListener,
      options?: AddEventListenerOptions,
    ) => {
      counts[type] = (counts[type] ?? 0) + 1;
      windowEvents.addEventListener(type, listener, options);
    },
    removeEventListener: (type: string, listener: EventListener) => {
      counts[type] = Math.max(0, (counts[type] ?? 0) - 1);
      windowEvents.removeEventListener(type, listener);
    },
    get gNavToolbox() {
      throw new Error("Zen mode must leave the native lazy getter untouched");
    },
  } as unknown as Window;

  return {
    win,
    doc,
    toolbox,
    dispatchWindowEvent: (event) => windowEvents.dispatchEvent(event),
    listeners: () => ({ ...counts }),
  };
}

async function withSeed<T>(
  seed: boolean,
  callback: () => T | Promise<T>,
): Promise<T> {
  const hadUserValue = Services.prefs.prefHasUserValue(ZEN_MODE_PREF);
  const original = Services.prefs.getBoolPref(ZEN_MODE_PREF, false);
  Services.prefs.setBoolPref(ZEN_MODE_PREF, seed);
  try {
    return await callback();
  } finally {
    if (hadUserValue) {
      Services.prefs.setBoolPref(ZEN_MODE_PREF, original);
    } else {
      Services.prefs.clearUserPref(ZEN_MODE_PREF);
    }
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

/** Counts document observers that are currently connected. */
function trackObservers(win: Window): () => number {
  let active = 0;
  class CountingObserver extends MutationObserver {
    private connected = false;
    override observe(target: Node, options?: MutationObserverInit): void {
      if (!this.connected) active++;
      this.connected = true;
      super.observe(target, options);
    }
    override disconnect(): void {
      if (this.connected) active--;
      this.connected = false;
      super.disconnect();
    }
  }
  (win as unknown as { MutationObserver: typeof MutationObserver })
    .MutationObserver = CountingObserver;
  return () => active;
}

const tests: TestCase[] = [
  {
    name: "compact mode off costs no pointer listener, observer or timer",
    async fn() {
      await withSeed(false, () => {
        const bundle = createTestWindow();
        const urlbar = bundle.doc.createElement("div");
        urlbar.id = "urlbar";
        bundle.doc.body!.appendChild(urlbar);
        const activeObservers = trackObservers(bundle.win);
        const controller = attachZenModeToWindow(bundle.win);
        assert(controller !== null, "controller should exist");
        assertEquals(activeObservers(), 0, "off: no observer");
        assertEquals(
          bundle.listeners().mousemove ?? 0,
          0,
          "off: no pointer listener",
        );

        controller.setEnabledFromUser(true);
        assertEquals(activeObservers(), 1, "on: the urlbar is watched");
        assertEquals(bundle.listeners().mousemove, 1, "on: one listener");
        assertEquals(
          bundle.doc.documentElement!.getAttribute("zenmode-column"),
          "left",
          "the tab column side is recorded",
        );

        controller.setEnabledFromUser(false);
        assertEquals(activeObservers(), 0, "off again: observer released");
        assertEquals(
          bundle.listeners().mousemove,
          0,
          "off again: listener released",
        );
        destroyZenModeForWindow(bundle.win);
      });
    },
  },
  {
    name: "one controller and one owned stylesheet are created per window",
    async fn() {
      await withSeed(false, () => {
        const bundle = createTestWindow();
        const first = attachZenModeToWindow(bundle.win);
        const second = attachZenModeToWindow(bundle.win);
        assert(first !== null, "first controller should be created");
        assertEquals(second, first, "the window registry should be idempotent");
        assertEquals(
          bundle.doc.querySelectorAll(`#${ZEN_MODE_STYLE_ID}`).length,
          1,
          "the window should own exactly one Zen stylesheet",
        );

        const css = bundle.doc.getElementById(ZEN_MODE_STYLE_ID)?.textContent ??
          "";
        assert(
          css.includes("translateY(-100%)"),
          "toolbox retraction should use its own current height",
        );
        assert(
          css.includes("translateY(100%)"),
          "statusbar retraction should use its own current height",
        );
        assert(
          css.includes("prefers-reduced-motion: reduce"),
          "the owned stylesheet should honor reduced motion",
        );
        assert(
          css.includes("translateX(-100%)"),
          "the tab column slides away by its own width",
        );
        assert(
          !/backdrop-filter\s*:/.test(css) &&
            !/margin-inline-start\s*:/.test(css),
          "only transform and opacity animate: no blur, no layout",
        );

        destroyZenModeForWindow(bundle.win);
        assertEquals(
          bundle.doc.getElementById(ZEN_MODE_STYLE_ID),
          null,
          "destroy should remove the owned stylesheet",
        );
      });
    },
  },
  {
    name:
      "existing controllers ignore external pref writes and new ones snapshot them",
    async fn() {
      await withSeed(false, () => {
        const firstWindow = createTestWindow();
        const first = attachZenModeToWindow(firstWindow.win);
        assert(first !== null, "first controller should be created");
        assertEquals(first.enabled(), false, "first window should seed false");

        Services.prefs.setBoolPref(ZEN_MODE_PREF, true);
        assertEquals(
          first.enabled(),
          false,
          "external writes must not mutate an existing controller",
        );

        const secondWindow = createTestWindow();
        const second = attachZenModeToWindow(secondWindow.win);
        assert(second !== null, "second controller should be created");
        assertEquals(second.enabled(), true, "new window should seed true");

        Services.prefs.setBoolPref(ZEN_MODE_PREF, false);
        assertEquals(
          first.enabled(),
          false,
          "first window should remain false",
        );
        assertEquals(
          second.enabled(),
          true,
          "second window should remain true",
        );

        destroyZenModeForWindow(firstWindow.win);
        destroyZenModeForWindow(secondWindow.win);
      });
    },
  },
  {
    name: "explicit target-window toggles persist without changing peers",
    async fn() {
      await withSeed(false, () => {
        const firstWindow = createTestWindow();
        const secondWindow = createTestWindow();
        const first = attachZenModeToWindow(firstWindow.win);
        const second = attachZenModeToWindow(secondWindow.win);
        assert(first !== null && second !== null, "controllers should exist");

        assertEquals(toggleZenModeForWindow(secondWindow.win), true, "toggle");
        assertEquals(
          first.enabled(),
          false,
          "untargeted window must not change",
        );
        assertEquals(second.enabled(), true, "targeted window should change");
        assertEquals(
          Services.prefs.getBoolPref(ZEN_MODE_PREF, false),
          true,
          "explicit toggle should persist the future-window seed",
        );

        destroyZenModeForWindow(firstWindow.win);
        destroyZenModeForWindow(secondWindow.win);
      });
    },
  },
  {
    name:
      "owning navigator toolbox customization disables locally without restore",
    async fn() {
      await withSeed(true, () => {
        const bundle = createTestWindow();
        const controller = attachZenModeToWindow(bundle.win);
        assert(controller !== null, "controller should exist");
        assertEquals(controller.enabled(), true, "window should seed enabled");

        bundle.toolbox.dispatchEvent(new Event("customizationstarting"));
        assertEquals(
          controller.enabled(),
          false,
          "customization should disable only this controller",
        );
        assertEquals(
          Services.prefs.getBoolPref(ZEN_MODE_PREF, false),
          true,
          "customization must not persist the temporary disable",
        );

        bundle.toolbox.dispatchEvent(new Event("aftercustomization"));
        assertEquals(
          controller.enabled(),
          false,
          "leaving customization must not auto-restore Zen",
        );

        destroyZenModeForWindow(bundle.win);
      });
    },
  },
  {
    name: "the left edge shows the tab column until the pointer leaves it",
    async fn() {
      await withSeed(true, async () => {
        const bundle = createTestWindow();
        const column = bundle.doc.createElement("div");
        column.id = "sidebar-container";
        setRect(column, 240, 800, 0, 0);
        bundle.doc.body!.appendChild(column);
        const controller = attachZenModeToWindow(bundle.win);
        assert(controller !== null, "controller should exist");
        const root = bundle.doc.documentElement!;
        const move = (clientX: number, clientY: number, buttons = 0) =>
          bundle.dispatchWindowEvent(
            new MouseEvent("mousemove", { clientX, clientY, buttons }),
          );

        move(500, 400, 1);
        move(0, 400, 1);
        assert(
          !root.hasAttribute("zenmode-reveal-side"),
          "a drag to the edge (text selection) reveals nothing",
        );

        move(0, 400);
        assert(root.hasAttribute("zenmode-reveal-side"), "edge reveals");
        move(120, 400);
        await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
        assert(
          root.hasAttribute("zenmode-reveal-side"),
          "the column stays while the pointer is on it",
        );

        move(600, 400);
        await wait(ZEN_MODE_HIDE_DELAY_MS / 2);
        assert(
          root.hasAttribute("zenmode-reveal-side"),
          "the column lingers for the hide delay",
        );
        move(120, 400);
        await wait(ZEN_MODE_HIDE_DELAY_MS);
        assert(
          root.hasAttribute("zenmode-reveal-side"),
          "coming back cancels the pending hide",
        );
        move(600, 400);
        await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
        assert(
          !root.hasAttribute("zenmode-reveal-side"),
          "the column hides once the pointer has left it for the delay",
        );

        move(1000, 400);
        assert(
          !root.hasAttribute("zenmode-reveal-side"),
          "the right edge is the app rail's, not a reveal zone",
        );

        destroyZenModeForWindow(bundle.win);
      });
    },
  },
  {
    name: "sibling mainPopupSet app-menu keeps the owning window revealed",
    async fn() {
      await withSeed(true, async () => {
        const bundle = createTestWindow();
        const popupSet = bundle.doc.createElement("div");
        popupSet.id = "mainPopupSet";
        const appMenu = bundle.doc.createElement("panel");
        appMenu.setAttribute("open", "true");
        popupSet.appendChild(appMenu);
        bundle.doc.body!.appendChild(popupSet);

        const controller = attachZenModeToWindow(bundle.win);
        assert(controller !== null, "controller should exist");

        bundle.dispatchWindowEvent(
          new MouseEvent("mousemove", { clientX: 100, clientY: 5 }),
        );
        bundle.dispatchWindowEvent(
          new MouseEvent("mousemove", { clientX: 100, clientY: 200 }),
        );
        await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
        assert(
          bundle.doc.documentElement!.hasAttribute("zenmode-reveal-top"),
          "an app-menu in the owning document should hold the reveal open",
        );

        appMenu.removeAttribute("open");
        await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
        assert(
          !bundle.doc.documentElement!.hasAttribute("zenmode-reveal-top"),
          "closing the owning app-menu should allow the reveal to retract",
        );

        destroyZenModeForWindow(bundle.win);
      });
    },
  },
  {
    name: "late urlbar focus and open state preserve the top reveal",
    async fn() {
      await withSeed(true, async () => {
        const bundle = createTestWindow();
        const controller = attachZenModeToWindow(bundle.win);
        assert(controller !== null, "controller should exist");

        const urlbar = bundle.doc.createElement("div");
        urlbar.id = "urlbar";
        bundle.doc.body!.appendChild(urlbar);
        urlbar.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        assert(
          bundle.doc.documentElement!.hasAttribute("zenmode-reveal-top"),
          "a late-mounted urlbar should reveal on focus",
        );

        urlbar.setAttribute("open", "true");
        urlbar.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
        assert(
          bundle.doc.documentElement!.hasAttribute("zenmode-reveal-top"),
          "an open urlbar view should hold the reveal open",
        );

        urlbar.removeAttribute("open");
        await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
        assert(
          !bundle.doc.documentElement!.hasAttribute("zenmode-reveal-top"),
          "closing the urlbar view should allow retraction",
        );

        destroyZenModeForWindow(bundle.win);
      });
    },
  },
  {
    name:
      "destroy removes attributes observers listeners and registry state",
    async fn() {
      await withSeed(false, () => {
        const bundle = createTestWindow();
        const controller = attachZenModeToWindow(bundle.win);
        assert(controller !== null, "controller should exist");
        controller.setEnabledFromUser(true);

        const root = bundle.doc.documentElement as HTMLElement;
        root.setAttribute("zenmode-reveal-top", "");
        root.setAttribute("zenmode-reveal-bottom", "");
        root.setAttribute("zenmode-reveal-side", "");

        destroyZenModeForWindow(bundle.win);
        for (
          const attribute of [
            "zenmode",
            "zenmode-reveal-top",
            "zenmode-reveal-bottom",
            "zenmode-reveal-side",
            "zenmode-column",
          ]
        ) {
          assert(
            !root.hasAttribute(attribute),
            `destroy should remove ${attribute}`,
          );
        }
        assertEquals(
          getZenModeController(bundle.win),
          undefined,
          "destroy should remove the registry entry",
        );
        assertEquals(
          (bundle.win as unknown as { __floorpZenModeController?: unknown })
            .__floorpZenModeController,
          undefined,
          "destroy should remove the cross-context window marker",
        );
        assertEquals(
          bundle.doc.getElementById(ZEN_MODE_STYLE_ID),
          null,
          "destroy should remove Zen CSS",
        );

        bundle.dispatchWindowEvent(
          new MouseEvent("mousemove", { clientX: 100, clientY: 5 }),
        );
        bundle.toolbox.dispatchEvent(new Event("customizationstarting"));
        assert(
          !root.hasAttribute("zenmode-reveal-top"),
          "destroyed listeners must not mutate the document",
        );
      });
    },
  },
  {
    name: "menu reflects and toggles its owning window controller",
    async fn() {
      await withSeed(false, () => {
        const controller = attachZenModeToWindow(window);
        assert(controller !== null, "real window controller should exist");
        const originalEnabled = controller.enabled();
        controller.setEnabledFromUser(false);

        const container = document.createElement("div");
        document.body?.appendChild(container);
        const dispose = createRoot((rootDispose) => {
          render(
            () => ZenModeMenuElement({ targetWindow: window }),
            container,
          );
          return rootDispose;
        });

        try {
          const menuitem = container.querySelector("#toggle_zenmode");
          assert(menuitem !== null, "menu item should render");
          assertEquals(
            menuitem.getAttribute("accesskey"),
            "Z",
            "menu item should retain its access key",
          );
          menuitem.dispatchEvent(new Event("command", { bubbles: true }));
          assertEquals(
            controller.enabled(),
            true,
            "menu command should toggle its owning window",
          );
          assert(
            menuitem.hasAttribute("checked"),
            "menu checked state should react to its controller",
          );
        } finally {
          dispose();
          container.remove();
          controller.setEnabledFromUser(originalEnabled);
        }
      });
    },
  },
];

tests.push({
  name: "Ctrl+Alt+C is a XUL key that toggles its own window",
  async fn() {
    await withSeed(false, () => {
      const bundle = createTestWindow();
      const keyset = bundle.doc.createElement("div");
      keyset.id = "mainKeyset";
      bundle.doc.body!.appendChild(keyset);
      (bundle.doc as unknown as { createXULElement: (n: string) => Element })
        .createXULElement = (name: string) => bundle.doc.createElement(name);
      const controller = attachZenModeToWindow(bundle.win);
      assert(controller !== null, "controller should exist");

      const remove = installCompactModeKey(bundle.win);
      const key = bundle.doc.getElementById(COMPACT_MODE_KEY_ID);
      assert(key !== null, "the key is in the keyset");
      assertEquals(key.getAttribute("key"), "C", "key C");
      assertEquals(key.getAttribute("modifiers"), "accel,alt", "Ctrl+Alt");
      installCompactModeKey(bundle.win);
      assertEquals(
        bundle.doc.querySelectorAll(`#${COMPACT_MODE_KEY_ID}`).length,
        1,
        "installing twice keeps one key",
      );
      bundle.doc.getElementById(COMPACT_MODE_KEY_ID)!.dispatchEvent(
        new Event("command"),
      );
      assertEquals(controller.enabled(), true, "the key turns compact mode on");

      remove();
      destroyZenModeForWindow(bundle.win);
    });
  },
});

tests.push({
  name: "a focused urlbar keeps the toolbars after Esc closes its results",
  async fn() {
    await withSeed(false, async () => {
      const bundle = createTestWindow();
      const urlbar = bundle.doc.createElement("div");
      urlbar.id = "urlbar";
      bundle.toolbox.appendChild(urlbar);
      const controller = attachZenModeToWindow(bundle.win);
      assert(controller !== null, "controller should exist");
      controller.setEnabledFromUser(true);
      const root = bundle.doc.documentElement!;

      urlbar.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      urlbar.setAttribute("open", "true");
      await wait(0);
      urlbar.removeAttribute("open"); // Esc: results close, focus stays.
      await wait(0);
      bundle.dispatchWindowEvent(
        new MouseEvent("mousemove", { clientX: 100, clientY: 400 }),
      );
      await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
      assert(
        root.hasAttribute("zenmode-reveal-top"),
        "the toolbars stay while the urlbar has focus",
      );

      urlbar.setAttribute("open", "true"); // Typing reopens results.
      await wait(0);
      assert(root.hasAttribute("zenmode-reveal-top"), "still in view");
      urlbar.removeAttribute("open");
      urlbar.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
      );
      await wait(ZEN_MODE_HIDE_DELAY_MS + 60);
      assert(
        !root.hasAttribute("zenmode-reveal-top"),
        "the toolbars go once focus has left them",
      );

      const css = bundle.doc.getElementById(ZEN_MODE_STYLE_ID)?.textContent ??
        "";
      assert(
        !/#sidebar-box[^{]*\{[^}]*display:\s*none/.test(css),
        "Ctrl+B and Ctrl+H can still open the sidebar panel",
      );
      destroyZenModeForWindow(bundle.win);
    });
  },
});

export async function runAllTests(): Promise<void> {
  await runTests("zenMode.test.ts", tests);
}
