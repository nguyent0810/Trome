/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Every tool → the exact OS API request it sends (method, path, query, body).

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { ALL_TOOLS } from "../server.ts";
import { call, harness, lastRequest, PNG_B64 } from "./helpers.ts";
import { CONTRACT_ROUTES, existingRoutes, findRoute } from "./route_table.ts";

const OS_SERVER = new URL(
  "../../../browser-features/modules/modules/os-server/",
  import.meta.url,
);

type Expect = {
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
};

const I = "tab-9";
const P = `/tabs/instances/${I}`;

const CASES: Array<[string, Record<string, unknown>, Expect]> = [
  ["trome_windows", { action: "list" }, { method: "GET", path: "/windows" }],
  ["trome_windows", { action: "open_claude" }, {
    method: "POST",
    path: "/windows/claude",
    body: {},
  }],
  ["trome_windows", { action: "show" }, {
    method: "POST",
    path: "/windows/claude",
    body: { show: true },
  }],
  ["trome_tabs", { action: "list" }, { method: "GET", path: "/tabs/list" }],
  ["trome_tabs", { action: "open", url: "https://x.test/" }, {
    method: "POST",
    path: "/tabs/instances",
    body: {
      url: "https://x.test/",
      inBackground: true,
      waitForLoad: true,
      windowId: "claude",
    },
  }],
  ["trome_tabs", {
    action: "open",
    url: "https://x.test/",
    windowId: "user",
    keepAlive: false,
    overlay: true,
    focus: true,
  }, {
    method: "POST",
    path: "/tabs/instances",
    body: {
      url: "https://x.test/",
      inBackground: true,
      waitForLoad: true,
      windowId: "user",
      keepAlive: false,
      overlay: true,
      focus: true,
    },
  }],
  ["trome_tabs", { action: "attach", browserId: "7", overlay: true }, {
    method: "POST",
    path: "/tabs/attach",
    body: { browserId: "7", overlay: true },
  }],
  ["trome_tabs", { action: "attach", browserId: "7" }, {
    method: "POST",
    path: "/tabs/attach",
    body: { browserId: "7" },
  }],
  [
    "trome_tabs",
    { action: "navigate", instanceId: I, url: "https://y.test/" },
    { method: "POST", path: `${P}/navigate`, body: { url: "https://y.test/" } },
  ],
  ["trome_tabs", { action: "back", instanceId: I }, {
    method: "POST",
    path: `${P}/evaluate`,
    body: { script: "setTimeout(() => history.back(), 0); return true;" },
  }],
  ["trome_tabs", { action: "close", instanceId: I }, {
    method: "POST",
    path: `${P}/close`,
  }],
  ["trome_tabs", { action: "release", instanceId: I }, {
    method: "DELETE",
    path: P,
  }],
  ["trome_tabs", { action: "keep_alive", instanceId: I, enabled: false }, {
    method: "POST",
    path: `${P}/keep-alive`,
    body: { enabled: false },
  }],
  ["trome_workspaces", { action: "list" }, {
    method: "GET",
    path: "/workspaces/",
  }],
  ["trome_workspaces", { action: "current" }, {
    method: "GET",
    path: "/workspaces/current",
  }],
  ["trome_workspaces", { action: "next" }, {
    method: "POST",
    path: "/workspaces/next",
  }],
  ["trome_workspaces", { action: "switch", workspaceId: "w 1" }, {
    method: "POST",
    path: "/workspaces/w%201/switch",
  }],
  ["trome_downloads", {}, {
    method: "GET",
    path: "/browser/downloads",
    query: { limit: "20" },
  }],
  ["trome_history", { limit: 5 }, {
    method: "GET",
    path: "/browser/history",
    query: { limit: "5" },
  }],
  ["trome_raw_request", {
    method: "GET",
    path: "/tabs/instances/a/attribute",
    query: { name: "href" },
  }, {
    method: "GET",
    path: "/tabs/instances/a/attribute",
    query: { name: "href" },
  }],
  ["trome_read", { instanceId: I, what: "text" }, {
    method: "POST",
    path: `${P}/text`,
    body: { mode: "full", enableFingerprints: true, includeSelectorMap: false },
  }],
  ["trome_read", { instanceId: I, what: "text", selector: "main" }, {
    method: "POST",
    path: `${P}/text`,
    body: {
      mode: "scoped",
      selector: "main",
      enableFingerprints: true,
      includeSelectorMap: false,
    },
  }],
  ["trome_read", { instanceId: I, what: "html", selector: "#a" }, {
    method: "GET",
    path: `${P}/html`,
    query: { selector: "#a" },
  }],
  ["trome_read", { instanceId: I, what: "article" }, {
    method: "GET",
    path: `${P}/article`,
  }],
  ["trome_read", { instanceId: I, what: "ax_tree", interestingOnly: false }, {
    method: "GET",
    path: `${P}/ax-tree`,
    query: { interestingOnly: "false" },
  }],
  ["trome_read", { instanceId: I, what: "title" }, {
    method: "GET",
    path: `${P}/title`,
  }],
  ["trome_read", { instanceId: I, what: "url" }, {
    method: "GET",
    path: `${P}/uri`,
  }],
  ["trome_find", { instanceId: I, query: "elements", selector: "a" }, {
    method: "GET",
    path: `${P}/elements`,
    query: { selector: "a" },
  }],
  ["trome_find", { instanceId: I, query: "by_text", text: "Đăng" }, {
    method: "GET",
    path: `${P}/elementByText`,
    query: { text: "Đăng" },
  }],
  ["trome_find", {
    instanceId: I,
    query: "attribute",
    selector: "a",
    name: "href",
  }, {
    method: "GET",
    path: `${P}/attribute`,
    query: { selector: "a", name: "href" },
  }],
  ["trome_find", { instanceId: I, query: "visible", fingerprint: "abcd1234" }, {
    method: "GET",
    path: `${P}/isVisible`,
    query: { fingerprint: "abcd1234" },
  }],
  ["trome_find", {
    instanceId: I,
    query: "resolve_fingerprint",
    fingerprint: "abcd1234",
  }, {
    method: "GET",
    path: `${P}/resolveFingerprint`,
    query: { fingerprint: "abcd1234" },
  }],
  ["trome_screenshot", { instanceId: I }, {
    method: "GET",
    path: `${P}/screenshot`,
  }],
  ["trome_screenshot", { instanceId: I, kind: "full" }, {
    method: "GET",
    path: `${P}/fullPageScreenshot`,
  }],
  ["trome_screenshot", { instanceId: I, kind: "element", selector: "#v" }, {
    method: "GET",
    path: `${P}/elementScreenshot`,
    query: { selector: "#v" },
  }],
  ["trome_screenshot", {
    instanceId: I,
    kind: "region",
    rect: { x: 0, y: 0, width: 10, height: 10 },
  }, {
    method: "POST",
    path: `${P}/regionScreenshot`,
    body: { rect: { x: 0, y: 0, width: 10, height: 10 } },
  }],
  ["trome_wait_for", { event: "load", instanceId: I, timeoutMs: 5000 }, {
    method: "GET",
    path: "/browser/wait",
    query: { event: "load", instanceId: I, timeoutMs: "5000" },
  }],
  ["trome_wait_for", { event: "download-complete", pattern: ".mp4" }, {
    method: "GET",
    path: "/browser/wait",
    query: { event: "download-complete", pattern: ".mp4", timeoutMs: "30000" },
  }],
  ["trome_wait_for", {
    event: "element",
    instanceId: I,
    selector: "#done",
    state: "visible",
    timeoutMs: 1000,
  }, {
    method: "POST",
    path: `${P}/waitForElement`,
    body: { selector: "#done", state: "visible", timeout: 1000 },
  }],
  ["trome_wait_for", {
    event: "element",
    instanceId: I,
    selector: "#done",
    timeoutMs: 90000,
  }, {
    method: "GET",
    path: "/browser/wait",
    query: {
      event: "element",
      instanceId: I,
      selector: "#done",
      timeoutMs: "90000",
    },
  }],
  ["trome_wait_for", { event: "network_idle", instanceId: I }, {
    method: "POST",
    path: `${P}/waitForNetworkIdle`,
    body: { timeout: 30000 },
  }],
  ["trome_evaluate", { instanceId: I, script: "1+1" }, {
    method: "POST",
    path: `${P}/evaluate`,
    body: { script: "1+1" },
  }],
  ["trome_cookies", { instanceId: I, action: "get" }, {
    method: "GET",
    path: `${P}/cookies`,
  }],
  ["trome_cookies", {
    instanceId: I,
    action: "set",
    cookie: { name: "a", value: "b" },
  }, { method: "POST", path: `${P}/cookie`, body: { name: "a", value: "b" } }],
  ["trome_click", { instanceId: I, fingerprint: "abcd1234" }, {
    method: "POST",
    path: `${P}/click`,
    body: { fingerprint: "abcd1234", button: "left" },
  }],
  ["trome_click", {
    instanceId: I,
    selector: "#b",
    action: "double",
    focus: true,
  }, {
    method: "POST",
    path: `${P}/click`,
    body: { selector: "#b", focus: true, button: "left", clickCount: 2 },
  }],
  ["trome_click", { instanceId: I, selector: "#b", action: "right" }, {
    method: "POST",
    path: `${P}/click`,
    body: { selector: "#b", button: "right" },
  }],
  ["trome_click", { instanceId: I, selector: "#b", action: "hover" }, {
    method: "POST",
    path: `${P}/hover`,
    body: { selector: "#b" },
  }],
  ["trome_click", { instanceId: I, selector: "#b", action: "focus_element" }, {
    method: "POST",
    path: `${P}/focus`,
    body: { selector: "#b" },
  }],
  ["trome_type", {
    instanceId: I,
    selector: "[contenteditable]",
    text: "Xin chào",
    clear: true,
  }, {
    method: "POST",
    path: `${P}/type`,
    body: { selector: "[contenteditable]", text: "Xin chào", clear: true },
  }],
  ["trome_type", { instanceId: I, text: "a", mode: "dom", delayMs: 20 }, {
    method: "POST",
    path: `${P}/type`,
    body: { text: "a", mode: "dom", delayMs: 20 },
  }],
  ["trome_press", { instanceId: I, keys: "Control+Enter" }, {
    method: "POST",
    path: `${P}/press`,
    body: { keys: "Control+Enter" },
  }],
  ["trome_fill_form", {
    instanceId: I,
    fields: { "#u": "me" },
    typingMode: true,
  }, {
    method: "POST",
    path: `${P}/fillForm`,
    body: { formData: { "#u": "me" }, typingMode: true },
  }],
  ["trome_select", { instanceId: I, selector: "select", value: "22" }, {
    method: "POST",
    path: `${P}/selectOption`,
    body: { selector: "select", value: "22" },
  }],
  ["trome_check", { instanceId: I, selector: "#kids", checked: false }, {
    method: "POST",
    path: `${P}/setChecked`,
    body: { selector: "#kids", checked: false },
  }],
  ["trome_scroll", { instanceId: I, selector: "#end" }, {
    method: "POST",
    path: `${P}/scrollTo`,
    body: { selector: "#end" },
  }],
  ["trome_scroll", { instanceId: I, dy: 500 }, {
    method: "POST",
    path: `${P}/evaluate`,
    body: { script: "window.scrollBy(0, 500); return [scrollX, scrollY];" },
  }],
  [
    "trome_drag",
    { instanceId: I, sourceSelector: "#a", targetSelector: "#b" },
    {
      method: "POST",
      path: `${P}/dragAndDrop`,
      body: { sourceSelector: "#a", targetSelector: "#b" },
    },
  ],
  ["trome_dialog", { instanceId: I, action: "accept" }, {
    method: "POST",
    path: `${P}/acceptAlert`,
  }],
  ["trome_dialog", { instanceId: I, action: "dismiss" }, {
    method: "POST",
    path: `${P}/dismissAlert`,
  }],
  ["trome_dom", {
    instanceId: I,
    action: "set_text_content",
    selector: "#t",
    text: "hi",
  }, {
    method: "POST",
    path: `${P}/setTextContent`,
    body: { selector: "#t", text: "hi" },
  }],
  ["trome_dom", {
    instanceId: I,
    action: "dispatch_event",
    selector: "#t",
    eventType: "change",
  }, {
    method: "POST",
    path: `${P}/dispatchEvent`,
    body: { selector: "#t", eventType: "change" },
  }],
  ["trome_dom", { instanceId: I, action: "clear_effects" }, {
    method: "POST",
    path: `${P}/clearEffects`,
  }],
  ["trome_apps", { action: "list" }, { method: "GET", path: "/trome/apps" }],
  ["trome_apps", { action: "attach", id: "zalo" }, {
    method: "POST",
    path: "/trome/apps/zalo/attach",
  }],
  ["trome_apps", { action: "mute", id: "zalo", until: "morning" }, {
    method: "POST",
    path: "/trome/apps/zalo/mute",
    body: { until: "morning" },
  }],
  ["trome_apps", { action: "add_account", id: "fb" }, {
    method: "POST",
    path: "/trome/apps/fb/add-account",
  }],
  ["trome_apps", { action: "popout", id: "fb" }, {
    method: "POST",
    path: "/trome/apps/fb/popout",
  }],
  ["trome_apps", { action: "sleep", id: "fb" }, {
    method: "POST",
    path: "/trome/apps/fb/sleep",
  }],
  ["trome_apps", { action: "open", id: "fb" }, {
    method: "POST",
    path: "/trome/apps/fb/open",
  }],
  ["trome_apps", { action: "inbox" }, { method: "POST", path: "/trome/inbox" }],
  ["trome_apps", { action: "jump_unread" }, {
    method: "POST",
    path: "/trome/jump-unread",
  }],
  ["trome_apps", { action: "focus", minutes: 25 }, {
    method: "POST",
    path: "/trome/focus",
    body: { minutes: 25 },
  }],
  ["trome_apps", { action: "focus", stop: true }, {
    method: "POST",
    path: "/trome/focus",
    body: { stop: true },
  }],
  ["trome_apps", { action: "sleep_all", includeChats: true }, {
    method: "POST",
    path: "/trome/sleep-all",
    body: { includeChats: true },
  }],
  ["trome_chrome_eval", { code: "Services.appinfo.version" }, {
    method: "POST",
    path: "/trome/chrome-eval",
    body: { code: "Services.appinfo.version" },
  }],
];

Deno.test("tools/list exposes every tool with a description and schema", async () => {
  const h = await harness();
  try {
    const { tools } = await h.client.listTools();
    assertEquals(tools.length, ALL_TOOLS.length);
    assert(
      tools.length >= 29 && tools.length <= 40,
      `tool count ${tools.length}`,
    );
    for (const t of tools) {
      assert(t.description && t.description.length > 20, t.name);
      assertEquals(t.inputSchema.type, "object");
    }
    const names = tools.map((t: { name: string }) => t.name);
    for (
      const n of [
        "trome_raw_request",
        "trome_upload",
        "youtube_upload",
        "youtube_auth",
      ]
    ) assert(names.includes(n), n);
  } finally {
    await h.close();
  }
});

Deno.test("every tool maps to the right OS API request", async () => {
  const h = await harness();
  try {
    const covered = new Set<string>();
    for (const [name, args, exp] of CASES) {
      const before = h.fake.requests.length;
      const res = await call(h, name, args);
      assert(
        !res.isError,
        `${name} ${JSON.stringify(args)} → ${res.content[0]?.text}`,
      );
      assert(h.fake.requests.length > before, `${name} sent nothing`);
      const r = lastRequest(h);
      const label = `${name} ${JSON.stringify(args)}`;
      assertEquals(r.method, exp.method, label);
      assertEquals(r.path, exp.path, label);
      assertEquals(r.query, exp.query ?? {}, label);
      if ("body" in exp) assertEquals(r.body, exp.body, label);
      assertEquals(r.auth, "Bearer test-token");
      covered.add(name);
    }
    const untested = ALL_TOOLS.map((t) => t.name).filter(
      (n) =>
        !covered.has(n) && !n.startsWith("youtube_") &&
        !["trome_status", "trome_upload", "trome_fill_form"].includes(n),
    );
    assertEquals(untested, [], "tools without a mapping case");

    // Every request must hit a route that exists in the browser sources or
    // in the round-9 contract.
    const routes = [...(await existingRoutes(OS_SERVER)), ...CONTRACT_ROUTES];
    const unknown = h.fake.requests
      .filter((r) => !findRoute(routes, r.method, r.path))
      .map((r) => `${r.method} ${r.path}`);
    assertEquals(unknown, [], "requests to routes that do not exist");
  } finally {
    await h.close();
  }
});

Deno.test("trome_status combines /health and /trome/status, tolerates old builds", async () => {
  const h = await harness((r) =>
    r.path === "/trome/status"
      ? { status: 404, body: { error: "not found" } }
      : undefined
  );
  try {
    const res = await call(h, "trome_status");
    assert(!res.isError);
    assertStringIncludes(res.content[0].text!, '"status":"ok"');
    assertStringIncludes(res.content[0].text!, "older Trome");
  } finally {
    await h.close();
  }
});

Deno.test("trome_fill_form with submit sends fillForm then submit", async () => {
  const h = await harness();
  try {
    await call(h, "trome_fill_form", {
      instanceId: I,
      fields: { "#a": "1" },
      submit: { selector: "form" },
    });
    const [a, b] = h.fake.requests.slice(-2);
    assertEquals([a.path, b.path], [`${P}/fillForm`, `${P}/submit`]);
    assertEquals(b.body, { selector: "form" });
  } finally {
    await h.close();
  }
});

Deno.test("trome_upload resolves absolute paths and picks input vs drop route", async () => {
  const dir = await Deno.makeTempDir();
  const file = `${dir}/clip.mp4`;
  await Deno.writeFile(file, new Uint8Array([1, 2, 3]));
  const h = await harness();
  try {
    await call(h, "trome_upload", {
      instanceId: I,
      paths: [file],
      selector: "input[type=file]",
    });
    let r = lastRequest(h);
    assertEquals(r.path, `${P}/upload-path`);
    const sent = (r.body as { paths: string[] }).paths;
    assertEquals(sent, [await Deno.realPath(file)]);
    await call(h, "trome_upload", {
      instanceId: I,
      paths: [file],
      method: "drop",
      selector: "#zone",
    });
    r = lastRequest(h);
    assertEquals(r.path, `${P}/drop-files`);
    assertEquals((r.body as { selector: string }).selector, "#zone");
    const missing = await call(h, "trome_upload", {
      instanceId: I,
      paths: [`${dir}/nope.mp4`],
    });
    assertEquals(missing.isError, true);
    assertStringIncludes(missing.content[0].text!, "File not found");
  } finally {
    await h.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("hidden scraper instances route to /scraper and close with DELETE", async () => {
  const h = await harness();
  try {
    const res = await call(h, "trome_tabs", {
      action: "open_hidden",
      url: "https://a.test/",
    });
    assertStringIncludes(res.content[0].text!, '"instanceId":"hidden:scr-1"');
    assertEquals(lastRequest(h).path, "/scraper/instances/scr-1/navigate");
    await call(h, "trome_read", { instanceId: "hidden:scr-1", what: "title" });
    assertEquals(lastRequest(h).path, "/scraper/instances/scr-1/title");
    const el = await call(h, "trome_find", {
      instanceId: "hidden:scr-1",
      query: "element",
      selector: "a",
    });
    assertEquals(el.isError, true);
    await call(h, "trome_tabs", {
      action: "close",
      instanceId: "hidden:scr-1",
    });
    assertEquals(lastRequest(h).method, "DELETE");
    assertEquals(lastRequest(h).path, "/scraper/instances/scr-1");
  } finally {
    await h.close();
  }
});

Deno.test("screenshots come back as MCP image content", async () => {
  const h = await harness();
  try {
    const res = await call(h, "trome_screenshot", { instanceId: I });
    assertEquals(res.content[0].type, "image");
    assertEquals(res.content[0].mimeType, "image/png");
    assertEquals(res.content[0].data, PNG_B64);
  } finally {
    await h.close();
  }
});

Deno.test("trome_read truncates by maxChars", async () => {
  const h = await harness();
  try {
    const res = await call(h, "trome_read", {
      instanceId: I,
      what: "html",
      maxChars: 30,
    });
    const t = res.content[0].text!;
    assertStringIncludes(t, "[truncated:");
    assert(t.startsWith("<p>yyy"));
  } finally {
    await h.close();
  }
});

Deno.test("errors become isError results with guidance", async () => {
  const h = await harness((r) => {
    if (r.path === "/trome/chrome-eval") {
      return { status: 403, body: { error: "chrome eval disabled" } };
    }
    if (r.path.endsWith("/press")) {
      return { status: 404, body: { error: "not found" } };
    }
    return undefined;
  });
  try {
    const a = await call(h, "trome_chrome_eval", { code: "1" });
    assertEquals(a.isError, true);
    assertStringIncludes(a.content[0].text!, "turned off");
    const b = await call(h, "trome_press", { instanceId: I, keys: "Enter" });
    assertStringIncludes(
      b.content[0].text!,
      "no route POST /tabs/instances/tab-9/press",
    );
    const c = await call(h, "trome_click", { instanceId: I });
    assertStringIncludes(c.content[0].text!, "selector or fingerprint");
    const d = await call(h, "trome_tabs", { action: "open" });
    assertStringIncludes(d.content[0].text!, "needs url");
  } finally {
    await h.close();
  }
});

Deno.test("open_hidden deletes the frame when the first navigation fails", async () => {
  const h = await harness((r) =>
    r.path.endsWith("/navigate")
      ? { status: 400, body: { error: "Invalid URL" } }
      : undefined
  );
  try {
    const res = await call(h, "trome_tabs", {
      action: "open_hidden",
      url: "https://a.test/",
    });
    assertEquals(res.isError, true);
    assertEquals(lastRequest(h).method, "DELETE");
    assertEquals(lastRequest(h).path, "/scraper/instances/scr-1");
  } finally {
    await h.close();
  }
});

Deno.test("trome_tabs info uses /uri + /title, not the heavy instance info", async () => {
  const h = await harness((r) => {
    if (r.path.endsWith("/uri")) return { body: { uri: "https://x.test/" } };
    if (r.path.endsWith("/title")) return { body: { title: "X" } };
    return undefined;
  });
  try {
    const res = await call(h, "trome_tabs", { action: "info", instanceId: I });
    assertEquals(JSON.parse(res.content[0].text!), {
      instanceId: I,
      url: "https://x.test/",
      title: "X",
      hidden: false,
    });
    assert(
      !h.fake.requests.some((r) => r.path === P),
      "must not call GET /tabs/instances/:id",
    );
  } finally {
    await h.close();
  }
});

Deno.test("trome_evaluate returns the value, maps success:false to isError", async () => {
  let reply: unknown = {
    success: true,
    result: { a: 1 },
    resultType: "object",
  };
  const h = await harness((r) =>
    r.path.endsWith("/evaluate") ? { body: reply } : undefined
  );
  try {
    let res = await call(h, "trome_evaluate", {
      instanceId: I,
      script: "return {a:1}",
    });
    assertEquals(res.content[0].text, '{"a":1}');
    reply = { success: false, error: "ReferenceError: x is not defined" };
    res = await call(h, "trome_evaluate", {
      instanceId: I,
      script: "return x",
    });
    assertEquals(res.isError, true);
    assertStringIncludes(res.content[0].text!, "ReferenceError");
    reply = { success: true, resultType: "undefined" };
    res = await call(h, "trome_evaluate", { instanceId: I, script: "1+1" });
    assertStringIncludes(res.content[0].text!, "use `return");
  } finally {
    await h.close();
  }
});

function pngOfSize(w: number, h: number): string {
  const b = new Uint8Array(33);
  b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return btoa(String.fromCharCode(...b));
}

Deno.test("oversized screenshots become an error with slicing advice", async () => {
  let img = pngOfSize(1280, 20000);
  const h = await harness((r) =>
    /screenshot/i.test(r.path)
      ? { body: { image: `data:image/png;base64,${img}` } }
      : undefined
  );
  try {
    let res = await call(h, "trome_screenshot", {
      instanceId: I,
      kind: "full",
    });
    assertEquals(res.isError, true);
    assertStringIncludes(res.content[0].text!, "1280x20000");
    assertStringIncludes(res.content[0].text!, "region");
    img = pngOfSize(1280, 800);
    res = await call(h, "trome_screenshot", { instanceId: I });
    assertEquals(res.content[0].type, "image");
    img = PNG_B64 + "A".repeat(6 * 1024 * 1024);
    res = await call(h, "trome_screenshot", { instanceId: I });
    assertEquals(res.isError, true);
    assertStringIncludes(res.content[0].text!, "MB");
  } finally {
    await h.close();
  }
});

Deno.test("route table parser finds the real OS API routes", async () => {
  const routes = await existingRoutes(OS_SERVER);
  for (
    const [m, p] of [
      ["GET", "/health"],
      ["POST", "/tabs/instances"],
      ["GET", "/tabs/instances/x/ax-tree"],
      ["POST", "/scraper/instances/x/evaluate"],
      ["GET", "/workspaces/"],
      ["POST", "/workspaces/w/switch"],
      ["GET", "/browser/downloads"],
    ]
  ) {
    assert(findRoute(routes, m, p), `${m} ${p}`);
  }
  assert(!findRoute(routes, "GET", "/scraper/instances/x/element"));
  // Round 9 is merged: every contract route must now exist for real.
  const missing = CONTRACT_ROUTES.filter((c) =>
    !findRoute(routes, c.method, c.pattern.replace(":id", "x"))
  ).map((c) => `${c.method} ${c.pattern}`);
  assertEquals(missing, [], "contract routes missing from the browser");
});
