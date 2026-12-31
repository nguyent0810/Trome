// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  routeWorkerWindows,
  workerWindowRequest,
  type WorkerWindowRoute,
} from "../utils/push-open-window.ts";
import type { BrowserDOMWindowLike } from "../utils/type.ts";
import {
  assert,
  assertEquals,
  runTests,
} from "../../../test/utils/test_harness.ts";

const telegramWorker = {
  isContentPrincipal: true,
  originNoSuffix: "https://web.telegram.org",
  originAttributes: { userContextId: 11, privateBrowsingId: 0 },
};

function fakeOriginal(calls: unknown[][]): BrowserDOMWindowLike {
  return {
    createContentWindow: (...args) => {
      calls.push(args);
      return "new-tab";
    },
    openURI: () => null,
    createContentWindowInFrame: () => null,
    openURIInFrame: () => null,
    canClose: () => true,
    tabCount: 3,
  };
}

export async function runAllTests(): Promise<void> {
  await runTests("pushOpenWindow.test.ts", [
    {
      name: "recognises a service worker's openWindow",
      fn() {
        assertEquals(
          JSON.stringify(workerWindowRequest(null, {}, 0, telegramWorker)),
          JSON.stringify({
            origin: "https://web.telegram.org",
            userContextId: 11,
          }),
          "an openWindow from a worker is recognised",
        );
        assertEquals(
          workerWindowRequest({ spec: "https://x" }, {}, 0, telegramWorker),
          null,
          "an address means another caller",
        );
        assertEquals(
          workerWindowRequest(null, { parent: {} }, 0, telegramWorker),
          null,
          "a page opening a window has an opener",
        );
        assertEquals(
          workerWindowRequest(null, {}, 3, telegramWorker),
          null,
          "explicit new tab",
        );
        assertEquals(
          workerWindowRequest(null, {}, 0, { isContentPrincipal: false }),
          null,
          "system",
        );
        assertEquals(
          workerWindowRequest(null, {}, 0, {
            ...telegramWorker,
            originAttributes: { privateBrowsingId: 1 },
          }),
          null,
          "private",
        );
        assertEquals(
          workerWindowRequest(null, {}, 0, {
            isContentPrincipal: true,
            originNoSuffix: "moz-extension://abc",
          }),
          null,
          "not a web page",
        );
      },
    },
    {
      name: "a loaded panel receives the window",
      fn() {
        const calls: unknown[][] = [];
        const wrapped = routeWorkerWindows(
          fakeOriginal(calls),
          (request) =>
            request.origin === "https://web.telegram.org"
              ? { kind: "context", context: "panel-page" }
              : null,
        );
        assertEquals(
          wrapped.createContentWindow(null, {}, 0, 0, telegramWorker),
          "panel-page",
          "the window is the panel's page",
        );
        assertEquals(calls.length, 0, "no tab");
        assertEquals(wrapped.tabCount, 3, "passes the rest through");
      },
    },
    {
      name: "a sleeping panel is shown and the worker gets no window",
      fn() {
        const calls: unknown[][] = [];
        let cancelled = 0;
        const info = { cancel: () => cancelled++ };
        const wrapped = routeWorkerWindows(
          fakeOriginal(calls),
          () => ({ kind: "shown" }),
        );
        assertEquals(
          wrapped.createContentWindow(null, info, 0, 0, telegramWorker),
          null,
          "the worker gets no window",
        );
        assertEquals(cancelled, 1, "Gecko is told no window comes");
        assertEquals(calls.length, 0, "no tab");
      },
    },
    {
      name: "anything else opens a tab as before",
      fn() {
        const calls: unknown[][] = [];
        const routes: WorkerWindowRoute[] = [];
        const wrapped = routeWorkerWindows(fakeOriginal(calls), () => {
          throw new Error("sidebar gone");
        });
        assertEquals(
          wrapped.createContentWindow(null, {}, 0, 0, telegramWorker),
          "new-tab",
          "a failing route",
        );
        const none = routeWorkerWindows(fakeOriginal(calls), (r) => {
          routes.push(null);
          return r ? null : null;
        });
        assertEquals(
          none.createContentWindow(null, {}, 0, 0, telegramWorker),
          "new-tab",
          "no matching panel",
        );
        assertEquals(
          none.createContentWindow(null, { parent: {} }, 0, 0, telegramWorker),
          "new-tab",
          "not a worker",
        );
        assertEquals(routes.length, 1, "only the worker call is routed");
        assertEquals(calls.length, 3, "three tabs");
        assert(
          (calls[0] as unknown[])[4] === telegramWorker,
          "arguments passed through unchanged",
        );
      },
    },
  ]);
}
