// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * Home import card and sheet against a stubbed browser API: no migrator runs
 * and no other browser is read.
 */

import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance, type i18n as I18nInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { ImportCard } from "../../src/components/TromeHome/ImportCard.tsx";
import type { ImportProfile } from "../../src/components/TromeHome/types.ts";
import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../chrome/test/utils/test_harness.ts";

const LOCALES = import.meta.glob("../../src/lib/i18n/locales/*.json", {
  eager: true,
  import: "default",
}) as Record<string, object>;

async function createI18n(lng: string): Promise<I18nInstance> {
  const resources: Record<string, { translations: object }> = {};
  for (const [path, content] of Object.entries(LOCALES)) {
    const name = path.match(/locales\/(.*)\.json$/)?.[1];
    if (name) resources[name] = { translations: content };
  }
  const instance = createInstance();
  await instance.init({
    lng,
    fallbackLng: "en-US",
    initImmediate: false,
    resources,
    defaultNS: "translations",
    ns: ["translations"],
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
  });
  return instance;
}

const PROFILES: ImportProfile[] = [
  {
    source: "chrome",
    profileId: "Default",
    browser: "Chrome",
    profile: "Cá nhân",
    types: ["bookmarks", "passwords", "history", "formdata", "payments"],
    running: false,
  },
  {
    source: "chrome",
    profileId: "Profile 1",
    browser: "Chrome",
    profile: "Công việc",
    types: ["bookmarks", "passwords", "history"],
    running: true,
  },
];

type Stub = {
  state: string;
  statusCalls: boolean[];
  runs: Record<string, unknown>[];
  saved: string[];
  syncOpened: number;
};

const API = [
  "NRImportStatus",
  "NRImportRun",
  "NRImportSetState",
  "NROpenSync",
] as const;

function installStub(stub: Stub): () => void {
  const g = globalThis as unknown as Record<string, unknown>;
  const before = API.map((name) => [name, g[name]] as const);
  g.NRImportStatus = (force: boolean, cb: (d: string) => void) => {
    stub.statusCalls.push(force);
    const hidden = stub.state !== "" && !force;
    setTimeout(() =>
      cb(JSON.stringify({
        state: stub.state,
        busy: false,
        profiles: hidden ? [] : PROFILES,
      })), 0);
  };
  g.NRImportRun = (json: string, cb: (d: string) => void) => {
    const request = JSON.parse(json);
    stub.runs.push(request);
    const work = request.profileId === "Profile 1";
    setTimeout(() =>
      cb(JSON.stringify(
        work
          ? {
            status: "done",
            outcome: "close-browser",
            results: [
              { type: "bookmarks", ok: true, count: 4 },
              { type: "passwords", ok: false, count: null },
            ],
          }
          : {
            status: "done",
            outcome: "ok",
            results: request.types.map((type: string) => ({
              type,
              ok: true,
              count: type === "history" ? null : 12,
            })),
          },
      )), 0);
  };
  g.NRImportSetState = (state: string, cb: (d: string) => void) => {
    stub.saved.push(state);
    setTimeout(() => cb(JSON.stringify({ saved: true })), 0);
  };
  g.NROpenSync = () => {
    stub.syncOpened++;
  };
  return () => {
    for (const [name, value] of before) {
      if (value === undefined) delete g[name];
      else g[name] = value;
    }
  };
}

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function mount(lng: string): Promise<{ root: Root; host: HTMLElement }> {
  const i18n = await createI18n(lng);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(() => {
    root.render(h(I18nextProvider, { i18n }, h(ImportCard)));
  });
  return { root, host };
}

function unmount({ root, host }: { root: Root; host: HTMLElement }) {
  act(() => root.unmount());
  host.remove();
}

async function click(button: HTMLButtonElement | undefined): Promise<void> {
  assert(button, "button exists");
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
}

function newStub(state = ""): Stub {
  return { state, statusCalls: [], runs: [], saved: [], syncOpened: 0 };
}

const card = () =>
  document.querySelector<HTMLElement>("[data-testid=trome-import-card]");
const sheet = () =>
  document.querySelector<HTMLDialogElement>("[data-testid=trome-import-sheet]");
const buttonNamed = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.trim() === text || b.getAttribute("aria-label") === text
  );

const tests: TestCase[] = [
  {
    name: "card shows, sheet imports both profiles and reports per type",
    fn: async () => {
      const stub = newStub();
      const restore = installStub(stub);
      const mounted = await mount("vi-VN");
      try {
        await waitFor(() => !!card(), "the card");
        same(stub.statusCalls, [false], "light status on Home");
        const c = card()!;
        assert(
          c.textContent?.includes("Chuyển dữ liệu từ Chrome"),
          "title names Chrome",
        );
        assert(c.textContent?.includes("2 hồ sơ"), "profile count");

        buttonNamed(c, "Đồng bộ bằng tài khoản Mozilla")?.click();
        assertEquals(stub.syncOpened, 1, "sync link");

        await click(buttonNamed(c, "Chọn hồ sơ…"));
        await waitFor(() => !!sheet()?.open, "the sheet");
        const s = sheet()!;
        const text = s.textContent ?? "";
        assert(text.includes("Chrome — Cá nhân"), "profile 1 listed");
        assert(text.includes("Chrome — Công việc"), "profile 2 listed");
        assert(text.includes("Chrome đang mở"), "open browser flagged");
        assert(
          text.includes("bạn sẽ đăng nhập lại từng trang một lần"),
          "cookie note",
        );
        const boxes = [...s.querySelectorAll<HTMLInputElement>("input")];
        const checked = boxes.filter((b) => b.checked).map((b) =>
          b.closest("label")?.textContent?.trim()
        );
        same(
          checked,
          [
            "Chrome — Cá nhân",
            "Chrome — Công việcChrome đang mở",
            "Dấu trang",
            "Mật khẩu",
            "Lịch sử",
            "Biểu mẫu",
          ],
          "both profiles and four types start checked",
        );
        assert(
          boxes.some((b) =>
            !b.checked && b.closest("label")?.textContent === "Thẻ thanh toán"
          ),
          "payments offered but off",
        );

        await click(buttonNamed(s, "Nhập 2 hồ sơ"));
        await waitFor(
          () => !!buttonNamed(sheet()!, "Xong"),
          "the run to finish",
        );
        same(
          stub.runs.map((r) => [r.profileId, r.types, r.otherFolderLabel]),
          [
            [
              "Default",
              ["bookmarks", "passwords", "history", "formdata"],
              "Dấu trang khác",
            ],
            [
              "Profile 1",
              ["bookmarks", "passwords", "history"],
              "Dấu trang khác",
            ],
          ],
          "one request per profile, in order, only offered types",
        );
        const done = sheet()!.textContent ?? "";
        assert(done.includes("Dấu trang: 12"), "count shown");
        assert(done.includes("Lịch sử: xong"), "done without count");
        assert(done.includes("Mật khẩu: lỗi"), "failed type shown");
        assert(done.includes("Đóng Chrome rồi thử lại"), "close Chrome hint");
        same(stub.saved, ["done"], "card marked done");
        assert(!!buttonNamed(sheet()!, "Thử lại hồ sơ lỗi"), "retry offered");

        await click(buttonNamed(sheet()!, "Xong"));
        await waitFor(() => !sheet() && !card(), "sheet and card to go");
      } finally {
        unmount(mounted);
        restore();
      }
    },
  },
  {
    name: "hiding the card saves dismissed",
    fn: async () => {
      const stub = newStub();
      const restore = installStub(stub);
      const mounted = await mount("en-US");
      try {
        await waitFor(() => !!card(), "the card");
        await click(buttonNamed(card()!, "Hide this card"));
        await waitFor(() => !card(), "card gone");
        same(stub.saved, ["dismissed"], "saved");
      } finally {
        unmount(mounted);
        restore();
      }
    },
  },
  {
    name: "a dismissed card stays hidden, but #import still opens the sheet",
    fn: async () => {
      const stub = newStub("dismissed");
      const restore = installStub(stub);
      let mounted = await mount("en-US");
      try {
        await waitFor(() => stub.statusCalls.length > 0, "status");
        await act(async () => {
          await new Promise((r) => setTimeout(r, 100));
        });
        assert(!card(), "no card");
        unmount(mounted);

        const url = location.href;
        history.replaceState(null, "", "#import");
        mounted = await mount("en-US");
        await waitFor(() => !!sheet()?.open, "sheet from #import");
        assertEquals(stub.statusCalls.at(-1), true, "forced listing");
        assertEquals(location.hash, "", "hash cleared");
        history.replaceState(null, "", url);
        assert(!card(), "card still hidden");
        await click(buttonNamed(sheet()!, "Cancel"));
        await waitFor(() => !sheet(), "sheet closed");
        same(stub.runs, [], "nothing imported");
      } finally {
        unmount(mounted);
        restore();
      }
    },
  },
];

function same(actual: unknown, expected: unknown, message: string): void {
  assertEquals(JSON.stringify(actual), JSON.stringify(expected), message);
}

export async function runAllTests(): Promise<void> {
  await runTests("importCard.test.ts", tests);
}
