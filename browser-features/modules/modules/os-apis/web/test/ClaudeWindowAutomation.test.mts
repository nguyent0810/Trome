// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

/**
 * Round 9 end to end, in the running browser: the Claude window opens
 * minimized without taking the OS foreground, and automation inside it
 * (trusted typing and keys, path-backed upload of a 1 GB file, drop, keep
 * alive, long-poll waits) works while it stays minimized.
 *
 * Marionette turns on focusmanager.testmode, which fakes focus; the test
 * switches it back to the production value while it runs.
 */

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../../../chrome/test/utils/test_harness.ts";

type Instance = string;

interface TabManager {
  createInstance(
    url: string,
    options?: Record<string, unknown>,
  ): Promise<string>;
  attachToBrowser(
    browser: XULBrowserElement,
    options?: { overlay?: boolean; keepAlive?: boolean },
  ): Promise<string>;
  getBrowser(id: string): XULBrowserElement | null;
  closeTab(id: string): Promise<void>;
  destroyInstance(id: string): Promise<void>;
  evaluate(
    id: string,
    script: string,
  ): Promise<{ success: boolean; result?: unknown; error?: string } | null>;
  typeText(
    id: string,
    selector: string | undefined,
    text: string,
    options?: { mode?: string; delayMs?: number; clear?: boolean },
  ): Promise<{ ok: boolean; stage: string; mode: string; value?: unknown }>;
  pressKeys(
    id: string,
    keys: string,
    options?: { selector?: string },
  ): Promise<{ ok: boolean; stage: string }>;
  uploadFiles(
    id: string,
    selector: string | undefined,
    paths: string[],
  ): Promise<{ ok: boolean; stage: string; files: { size: number }[] }>;
  uploadFile(
    id: string,
    selector: string,
    path: string,
  ): Promise<boolean | null>;
  dropFiles(
    id: string,
    selector: string | undefined,
    paths: string[],
  ): Promise<{ ok: boolean; stage: string; accepted?: boolean }>;
  setKeepAlive(id: string, enabled: boolean): boolean;
  isKeepAlive(id: string): boolean;
  navigate(id: string, url: string): Promise<void>;
  listTabs(): Promise<Array<{ instanceId?: string; claudeWindow: boolean }>>;
  waitForElement(
    id: string,
    selector: string,
    timeout: number,
  ): Promise<boolean | null>;
  acceptAlert(id: string): Promise<boolean | null>;
  focusInstance(id: string): void;
  focusElement(id: string, selector: string): Promise<boolean | null>;
}

interface ClaudeWindowApi {
  ensure(options?: { show?: boolean }): Promise<{
    windowId: string;
    created: boolean;
    state: string;
  }>;
  find():
    | (Window & {
      gBrowser: { tabs: Array<Element & { undiscardable?: boolean }> };
    })
    | null;
  list(): Array<{ windowId: string; isClaude: boolean; state: string }>;
  minimize(win: Window): void;
  show(win: Window): void;
  beforeUserWindowCloses(closing: Window): void;
  dropRestoredClaudeWindows(): void;
}

const tabs = () =>
  (ChromeUtils.importESModule(
    "resource://noraneko/modules/os-apis/web/TabManagerServices.sys.mjs",
  ) as { TabManagerServices: TabManager }).TabManagerServices;

const claude = () =>
  ChromeUtils.importESModule(
    "resource://noraneko/modules/os-apis/web/ClaudeWindow.sys.mjs",
  ) as {
    ClaudeWindow: ClaudeWindowApi;
    foregroundWindowAddress(): string;
    CLAUDE_TITLE_PREFIX: string;
    SESSION_TAG: string;
    isClaudeWindow(win: Window): boolean;
  };

const tracker = () =>
  (ChromeUtils.importESModule(
    "resource:///modules/BrowserWindowTracker.sys.mjs",
  ) as {
    BrowserWindowTracker: {
      getTopWindow(options?: object): Window | null;
      orderedWindows: Window[];
      openWindow(options?: object): Window;
    };
  }).BrowserWindowTracker;

const sessionStore = () =>
  (ChromeUtils.importESModule(
    "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs",
  ) as {
    SessionStore: {
      setCustomWindowValue(win: Window, key: string, value: string): void;
      getCustomWindowValue(win: Window, key: string): string;
    };
  }).SessionStore;

function loadedWindow(win: Window): Promise<void> {
  return new Promise((resolve) => {
    const obs = (subject: unknown) => {
      if (subject === win) {
        Services.obs.removeObserver(obs, "browser-delayed-startup-finished");
        resolve();
      }
    };
    Services.obs.addObserver(obs, "browser-delayed-startup-finished");
  });
}

function closedWindow(win: Window): Promise<void> {
  return new Promise((resolve) => {
    if (win.closed) return resolve();
    const obs = (subject: unknown) => {
      if (subject === win) {
        Services.obs.removeObserver(obs, "domwindowclosed");
        resolve();
      }
    };
    Services.obs.addObserver(obs, "domwindowclosed");
  });
}

const waitModule = () =>
  ChromeUtils.importESModule(
    "resource://noraneko/modules/os-server/browser/wait.sys.mjs",
  ) as {
    waitForBrowserEvent(
      req: Record<string, unknown>,
      deps: unknown,
    ): Promise<{ matched: boolean; event?: Record<string, unknown> }>;
    UNREAD_CHANGED_TOPIC: string;
  };

const GB = 1024 * 1024 * 1024;

const PAGE = `<!doctype html><meta charset="utf-8"><title>r9 probe</title>
<form id="f"><input id="txt"><input id="ctl"></form>
<div id="ce" contenteditable="true" style="min-height:20px"></div>
<input id="file" type="file" multiple>
<div id="zone" style="width:200px;height:100px">drop here</div>
<script>
window.__log = [];
for (const t of ["keydown", "keypress", "beforeinput", "input", "keyup"]) {
  document.addEventListener(t, (e) => {
    __log.push({ t, trusted: e.isTrusted, id: e.target.id || "",
      key: e.key || e.inputType || "" });
  }, true);
}
// Like React: state follows trusted input events only, value follows state.
let state = "";
const ctl = document.getElementById("ctl");
ctl.addEventListener("input", (e) => { state = ctl.value; ctl.value = state; });
window.__state = () => state;
const zone = document.getElementById("zone");
zone.addEventListener("dragover", (e) => e.preventDefault());
zone.addEventListener("drop", (e) => {
  e.preventDefault();
  window.__dropped = [...e.dataTransfer.files].map((f) =>
    ({ name: f.name, size: f.size }));
  window.__droppedFiles = [...e.dataTransfer.files];
});
document.getElementById("file").addEventListener("change", (e) => {
  window.__changed = [...e.target.files].map((f) =>
    ({ name: f.name, size: f.size }));
});
</script>`;

const state = {
  dir: "",
  pageUrl: "",
  bigFile: "",
  smallFile: "",
  foregroundBefore: "0",
  id: "" as Instance,
  prefs: [] as Array<[string, boolean | null]>,
};

async function until(
  check: () => boolean | Promise<boolean>,
  label: string,
  ms = 10_000,
): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out: ${label}`);
}

async function page(script: string): Promise<unknown> {
  const r = await tabs().evaluate(state.id, script);
  assert(r?.success, `evaluate failed: ${r?.error}`);
  return r!.result;
}

function setPref(name: string, value: boolean): void {
  const had = Services.prefs.prefHasUserValue(name)
    ? Services.prefs.getBoolPref(name)
    : null;
  state.prefs.push([name, had]);
  Services.prefs.setBoolPref(name, value);
}

/** A `size`-byte file made by seeking, so nothing is written but one byte. */
function makeFile(path: string, size: number): void {
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  const out = Cc["@mozilla.org/network/file-output-stream;1"].createInstance(
    Ci.nsIFileOutputStream,
  );
  out.init(file, 0x02 | 0x08 | 0x20, 0o644, 0);
  (out as unknown as nsISeekableStream).QueryInterface!(Ci.nsISeekableStream);
  (out as unknown as {
    seek(whence: number, offset: number): void;
  }).seek(0, size - 1);
  out.write("\0", 1);
  out.close();
}

async function setup(): Promise<void> {
  // Production focus handling (Marionette fakes it).
  setPref("focusmanager.testmode", false);
  state.dir = PathUtils.join(PathUtils.tempDir, `trome-r9-${Date.now()}`);
  await IOUtils.makeDirectory(state.dir);
  const pagePath = PathUtils.join(state.dir, "probe.html");
  await IOUtils.writeUTF8(pagePath, PAGE);
  state.pageUrl = PathUtils.toFileURI(pagePath);
  state.bigFile = PathUtils.join(state.dir, "big-video.mp4");
  makeFile(state.bigFile, GB);
  state.smallFile = PathUtils.join(state.dir, "note.txt");
  await IOUtils.writeUTF8(state.smallFile, "hello");
}

async function testClaudeWindowOpensMinimizedWithoutForeground(): Promise<
  void
> {
  const mod = claude();
  state.foregroundBefore = mod.foregroundWindowAddress();
  // A brief steal shows up as deactivate/activate on the user's window even
  // when the foreground is handed back.
  const userWin = (Services.focus.activeWindow as Window | null) ??
    Services.wm.getMostRecentWindow("navigator:browser") as Window;
  const events: string[] = [];
  const record = (e: Event) => events.push(e.type);
  userWin.addEventListener("activate", record);
  userWin.addEventListener("deactivate", record);
  let opened;
  try {
    opened = await mod.ClaudeWindow.ensure();
    await new Promise((r) => setTimeout(r, 500));
  } finally {
    userWin.removeEventListener("activate", record);
    userWin.removeEventListener("deactivate", record);
  }
  assertEquals(events.join(","), "", "user window never lost activation");
  const win = mod.ClaudeWindow.find();
  assert(win, "Claude window exists");
  // Services.wm.getMostRecentWindow() can still return it until the user
  // next activates a window: a new window registers with the same
  // timestamp as the active one, and the call that would bump the user's
  // window (updateWindowTimeStamp) is not scriptable. Link opening uses
  // BrowserWindowTracker, checked here.
  assert(
    tracker().getTopWindow() !== win,
    "BrowserWindowTracker.getTopWindow is not the Claude window",
  );
  assert(
    tracker().orderedWindows[0] !== win,
    "the Claude window is not first in window order",
  );
  assertEquals(opened.state, "minimized", "opened minimized");
  assertEquals(
    win!.document.documentElement.hasAttribute("trome-claude-window"),
    true,
    "marked with the attribute",
  );
  assert(
    win!.document.title.startsWith(mod.CLAUDE_TITLE_PREFIX),
    `title prefixed: ${win!.document.title}`,
  );
  assertEquals(
    mod.foregroundWindowAddress(),
    state.foregroundBefore,
    "the OS foreground window did not change",
  );
  assert(
    win!.gBrowser.tabs.every((t) => t.undiscardable === true),
    "tabs in the Claude window never sleep",
  );
  const again = await mod.ClaudeWindow.ensure();
  assertEquals(again.created, false, "second call reuses the window");
  assertEquals(again.windowId, opened.windowId, "same window");
  const listed = mod.ClaudeWindow.list().filter((w) => w.isClaude);
  assertEquals(listed.length, 1, "one Claude window listed");
}

async function testInstanceInClaudeWindowIsKeptAlive(): Promise<void> {
  const svc = tabs();
  state.id = await svc.createInstance(state.pageUrl, { windowId: "claude" });
  const win = claude().ClaudeWindow.find()!;
  const browser = svc.getBrowser(state.id)!;
  const owner = (browser as unknown as { documentGlobal?: Window })
    .documentGlobal ?? browser.ownerDocument?.defaultView;
  assertEquals(owner === win, true, "tab opened in Claude window");
  assertEquals(svc.isKeepAlive(state.id), true, "keep-alive on by default");
  assertEquals(
    await page("return document.visibilityState"),
    "visible",
    "page visible although the window is minimized",
  );
  assertEquals(
    claude().ClaudeWindow.list().find((w) => w.isClaude)?.state,
    "minimized",
    "window still minimized",
  );
  const listed = await svc.listTabs();
  assertEquals(
    listed.find((t) => t.instanceId === state.id)?.claudeWindow,
    true,
    "listTabs marks the Claude window",
  );
  assertEquals(
    await page(
      "return !!document.getElementById('nr-webscraper-control-overlay')",
    ),
    false,
    "no control overlay by default",
  );
}

async function testTrustedTypingWhileMinimized(): Promise<void> {
  const svc = tabs();
  const typed = await svc.typeText(state.id, "#txt", "Xin chào ế");
  assertEquals(typed.ok, true, `typing ok (${typed.stage})`);
  assertEquals(typed.mode, "trusted", "trusted mode by default");
  assertEquals(await page("return txt.value"), "Xin chào ế", "input value");
  const untrusted = await page(
    "return __log.filter((e) => e.id === 'txt' && !e.trusted).length",
  );
  assertEquals(untrusted, 0, "every key and input event is trusted");
  const inputs = await page(
    "return __log.filter((e) => e.id === 'txt' && e.t === 'input').length",
  );
  assertEquals(inputs, 10, "one input event per character");

  await svc.typeText(state.id, "#ctl", "react");
  assertEquals(await page("return __state()"), "react", "controlled state");

  await svc.typeText(state.id, "#ce", "đoạn văn");
  assertEquals(
    await page("return document.getElementById('ce').textContent"),
    "đoạn văn",
    "contenteditable filled",
  );

  const cleared = await svc.typeText(state.id, "#txt", "mới", { clear: true });
  assertEquals(cleared.value, "mới", "clear replaces the text");
  assertEquals(
    claude().foregroundWindowAddress(),
    state.foregroundBefore,
    "typing took no foreground",
  );
}

async function testTrustedKeyCombos(): Promise<void> {
  const svc = tabs();
  await svc.typeText(state.id, "#txt", "abc", { clear: true });
  const pressed = await svc.pressKeys(state.id, "Control+A Backspace", {
    selector: "#txt",
  });
  assertEquals(pressed.ok, true, `press ok (${pressed.stage})`);
  assertEquals(await page("return txt.value"), "", "Ctrl+A then Backspace");
  await page("__log.length = 0; return true");
  await svc.pressKeys(state.id, "Shift+Tab");
  const tab = await page(
    "return __log.find((e) => e.t === 'keydown' && e.key === 'Tab')",
  ) as { trusted: boolean } | undefined;
  assertEquals(tab?.trusted, true, "Shift+Tab keydown is trusted");
  const bad = await svc.pressKeys(state.id, "Control+Banana");
  assertEquals(bad.stage, "bad-keys", "unknown key refused");
}

async function testUploadOneGigabyteByPath(): Promise<void> {
  const svc = tabs();
  const started = Date.now();
  const result = await svc.uploadFiles(state.id, "#file", [
    state.bigFile,
    state.smallFile,
  ]);
  const ms = Date.now() - started;
  assertEquals(result.ok, true, `upload ok (${result.stage})`);
  assertEquals(result.files[0].size, GB, "1 GB file attached");
  assert(ms < 5000, `attached in ${ms} ms`);
  const changed = await page("return window.__changed") as Array<
    { name: string; size: number }
  >;
  assertEquals(changed?.length, 2, "page saw both files in change");
  assertEquals(changed[0].name, "big-video.mp4", "file name");
  assertEquals(changed[0].size, GB, "page sees 1 GB");
  // Old route, same API, now path-backed.
  assertEquals(
    await svc.uploadFile(state.id, "#file", state.bigFile),
    true,
    "uploadFile keeps its API",
  );
  const missing = await svc.uploadFiles(state.id, "#file", [
    PathUtils.join(state.dir, "nope.mp4"),
  ]);
  assertEquals(missing.stage, "bad-paths", "missing file refused");
}

async function testDropFiles(): Promise<void> {
  const svc = tabs();
  const dropped = await svc.dropFiles(state.id, "#zone", [state.bigFile]);
  assertEquals(dropped.ok, true, `drop ok (${dropped.stage})`);
  assertEquals(dropped.accepted, true, "zone accepted the drag");
  const seen = await page("return window.__dropped") as Array<
    { name: string; size: number }
  >;
  assertEquals(seen?.[0]?.size, GB, "drop handler got the real 1 GB file");
  // Uploaders keep the File and read it later (chunked upload): it must
  // still be usable after the drop call returned.
  const later = await page(
    "const f = window.__droppedFiles[0]; " +
      "return { size: f.size, head: (await f.slice(0, 4).arrayBuffer()).byteLength };",
  ) as { size: number; head: number } | null;
  assertEquals(later?.size, GB, "the dropped File is still alive afterwards");
  assertEquals(later?.head, 4, "and its bytes can be read");
}

async function testKeepAliveToggle(): Promise<void> {
  const svc = tabs();
  assertEquals(svc.setKeepAlive(state.id, false), false, "turned off");
  await until(
    async () => await page("return document.visibilityState") === "hidden",
    "page hidden without keep-alive while minimized",
  );
  assertEquals(svc.setKeepAlive(state.id, true), true, "turned on");
  await until(
    async () => await page("return document.visibilityState") === "visible",
    "page visible again",
  );
  // Restore and minimize again: tabbrowser resets the docshell, keep-alive
  // puts it back.
  const mod = claude();
  const win = mod.ClaudeWindow.find()!;
  mod.ClaudeWindow.show(win);
  await until(
    () =>
      mod.ClaudeWindow.list().find((w) => w.isClaude)?.state !== "minimized",
    "window shown",
  );
  mod.ClaudeWindow.minimize(win);
  await until(
    () =>
      mod.ClaudeWindow.list().find((w) => w.isClaude)?.state === "minimized",
    "window minimized again",
  );
  await new Promise((r) => setTimeout(r, 600));
  assertEquals(
    await page("return document.visibilityState"),
    "visible",
    "still visible after sizemode changes",
  );
}

async function testWaits(): Promise<void> {
  const svc = tabs();
  const { waitForBrowserEvent, UNREAD_CHANGED_TOPIC } = waitModule();

  const element = waitForBrowserEvent(
    {
      event: "element",
      instanceId: state.id,
      selector: "#late",
      timeoutMs: 5000,
    },
    svc,
  );
  await page(
    "setTimeout(() => document.body.append(Object.assign(document.createElement('p'), { id: 'late' })), 300); return true",
  );
  assertEquals((await element).matched, true, "element appeared");

  const url = waitForBrowserEvent(
    { event: "url", instanceId: state.id, pattern: "*#step2", timeoutMs: 5000 },
    svc,
  );
  await page("location.hash = 'step2'; return true");
  assertEquals((await url).matched, true, "url pattern matched");

  const unread = waitForBrowserEvent(
    { event: "unread-change", timeoutMs: 5000 },
    svc,
  );
  Services.obs.notifyObservers(
    null as unknown as nsISupports,
    UNREAD_CHANGED_TOPIC,
    JSON.stringify({ appId: "zalo", unreadCount: 3 }),
  );
  const got = await unread;
  assertEquals(got.matched, true, "unread change seen");
  assertEquals(
    (got.event?.data as { unreadCount?: number })?.unreadCount,
    3,
    "unread data passed through",
  );

  const started = Date.now();
  const none = await waitForBrowserEvent(
    { event: "dialog", instanceId: state.id, timeoutMs: 200 },
    svc,
  );
  assertEquals(none.matched, false, "timeout without a dialog");
  assert(Date.now() - started < 2000, "timeout honoured");

  const load = waitForBrowserEvent(
    { event: "load", instanceId: state.id, timeoutMs: 10000 },
    svc,
  );
  await page("location.reload(); return true");
  assertEquals((await load).matched, true, "next load finished");
}

async function testAttachToBrowser(): Promise<void> {
  const svc = tabs();
  const win = claude().ClaudeWindow.find()!;
  const browser = svc.getBrowser(state.id)!;
  // A second instance on the same browser is the same instance.
  const again = await svc.attachToBrowser(browser);
  assertEquals(again, state.id, "attachToBrowser reuses the instance");
  // A browser that is not a tab (as in a web panel).
  const doc = win.document;
  const loose = doc.createXULElement("browser") as XULBrowserElement;
  loose.setAttribute("type", "content");
  loose.setAttribute("remote", "true");
  loose.setAttribute("maychangeremoteness", "true");
  doc.documentElement.appendChild(loose);
  const destroyed: string[] = [];
  const onDestroyed = (_s: unknown, _t: string, data: string) =>
    destroyed.push(data);
  Services.obs.addObserver(onDestroyed, "trome-os-instance-destroyed");
  try {
    const id = await svc.attachToBrowser(loose, { overlay: false });
    assert(typeof id === "string" && id.length > 0, "instance id returned");
    assertEquals(svc.getBrowser(id), loose, "bound to that browser");
    await svc.destroyInstance(id);
    assertEquals(destroyed.join(), id, "destroy fires the topic");
    // Removing the panel's browser ends its instance too.
    const id2 = await svc.attachToBrowser(loose, { overlay: false });
    loose.remove();
    await until(() => destroyed.includes(id2), "removal fires the topic");
    assertEquals(svc.getBrowser(id2), null, "instance gone with its browser");
  } finally {
    Services.obs.removeObserver(onDestroyed, "trome-os-instance-destroyed");
    loose.remove();
  }
}

async function testDialogWait(): Promise<void> {
  const svc = tabs();
  const { waitForBrowserEvent } = waitModule();
  const pending = waitForBrowserEvent(
    { event: "dialog", instanceId: state.id, timeoutMs: 10000 },
    svc,
  );
  await page("setTimeout(() => alert('r9 hello'), 100); return true");
  const got = await pending;
  assertEquals(got.matched, true, "a real alert() is seen");
  assertEquals(got.event?.text, "r9 hello", "alert text");
  // Already open: matched at once.
  const again = await waitForBrowserEvent(
    { event: "dialog", instanceId: state.id, timeoutMs: 1000 },
    svc,
  );
  assertEquals(again.event?.alreadyOpen, true, "open alert matches at once");
  assertEquals(await svc.acceptAlert(state.id), true, "alert accepted");
  await until(
    async () =>
      (await waitForBrowserEvent(
        { event: "dialog", instanceId: state.id, timeoutMs: 0 },
        svc,
      )).matched === false,
    "alert gone",
  );
}

async function testWaitSeesNewWindows(): Promise<void> {
  const { waitForBrowserEvent } = waitModule();
  const marker = `r9late${Date.now()}`;
  const pending = waitForBrowserEvent(
    { event: "url", pattern: marker, timeoutMs: 15000 },
    tabs(),
  );
  const args = Cc["@mozilla.org/supports-string;1"].createInstance(
    Ci.nsISupportsString,
  );
  args.data = `${state.pageUrl}#${marker}`;
  const win = tracker().openWindow({ args });
  const loaded = loadedWindow(win);
  try {
    const got = await pending;
    assertEquals(got.matched, true, "tab in a window opened later matched");
  } finally {
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 10000))]);
    const closed = closedWindow(win);
    win.close();
    await closed;
  }
}

async function testOpenFailureSettles(): Promise<void> {
  const mod = claude();
  mod.ClaudeWindow.find()?.close();
  await until(() => !mod.ClaudeWindow.find(), "Claude window closed");
  // Close the next window as soon as it opens.
  const killer = (subject: unknown) => {
    Services.obs.removeObserver(killer, "domwindowopened");
    setTimeout(() => (subject as Window).close(), 0);
  };
  Services.obs.addObserver(killer, "domwindowopened");
  let error = "";
  try {
    await mod.ClaudeWindow.ensure();
  } catch (e) {
    error = String(e);
  }
  assert(/closed while opening/.test(error), `open failed cleanly: ${error}`);
  // Not stuck: the next call opens a window.
  const next = await mod.ClaudeWindow.ensure();
  assertEquals(next.created, true, "a later call opens a new window");
}

async function testParallelCreatesGetDistinctTabs(): Promise<void> {
  const mod = claude();
  mod.ClaudeWindow.find()?.close();
  await until(() => !mod.ClaudeWindow.find(), "Claude window closed");
  const svc = tabs();
  const [a, b] = await Promise.all([
    svc.createInstance(`${state.pageUrl}#a`, { windowId: "claude" }),
    svc.createInstance(`${state.pageUrl}#b`, { windowId: "claude" }),
  ]);
  const ba = svc.getBrowser(a)!;
  const bb = svc.getBrowser(b)!;
  assert(ba !== bb, "two creates got two tabs");
  assert(
    ba.currentURI.spec.endsWith("#a"),
    `first loaded ${ba.currentURI.spec}`,
  );
  assert(
    bb.currentURI.spec.endsWith("#b"),
    `second loaded ${bb.currentURI.spec}`,
  );
  await svc.closeTab(a);
  await svc.closeTab(b);
}

async function testSessionAndLastWindow(): Promise<void> {
  const mod = claude();
  await mod.ClaudeWindow.ensure();
  const claudeWin = mod.ClaudeWindow.find()!;
  const store = sessionStore();
  assertEquals(
    store.getCustomWindowValue(claudeWin, mod.SESSION_TAG),
    "1",
    "Claude window tagged for the session",
  );
  // A window restored from a Claude window of the last session: tagged,
  // unmarked. The user has a window, so it is closed; the live Claude
  // window is kept.
  const restored = tracker().openWindow();
  await loadedWindow(restored);
  store.setCustomWindowValue(restored, mod.SESSION_TAG, "1");
  const gone = closedWindow(restored);
  mod.ClaudeWindow.dropRestoredClaudeWindows();
  await gone;
  assert(!claudeWin.closed, "the live Claude window stays");
  // A user window closes while another one stays: nothing happens.
  const extra = tracker().openWindow();
  await loadedWindow(extra);
  mod.ClaudeWindow.beforeUserWindowCloses(extra);
  await new Promise((r) => setTimeout(r, 300));
  assert(!claudeWin.closed, "Claude window stays while the user has windows");
  const extraGone = closedWindow(extra);
  extra.close();
  await extraGone;
  // The user's last window closes: the Claude window goes first.
  const userWindows = [...Services.wm.getEnumerator("navigator:browser")]
    .map((w) => w as unknown as Window)
    .filter((w) => !w.closed && !mod.isClaudeWindow(w));
  if (userWindows.length === 1) {
    const closing = closedWindow(claudeWin);
    mod.ClaudeWindow.beforeUserWindowCloses(userWindows[0]);
    await closing;
    assert(claudeWin.closed, "Claude window closed with the last user window");
  } else {
    console.warn(
      `[r9 test] ${userWindows.length} user windows open; last-window case skipped`,
    );
  }
}

async function testLegacyCallersStillFocus(): Promise<void> {
  const svc = tabs();
  const calls: string[] = [];
  const original = svc.focusInstance;
  svc.focusInstance = (id: string) => {
    calls.push(id);
  };
  let legacy = "";
  try {
    legacy = await svc.createInstance(state.pageUrl, {
      inBackground: true,
      waitForLoad: true,
    });
    await svc.focusElement(legacy, "#txt");
    await svc.focusElement(state.id, "#txt");
  } finally {
    svc.focusInstance = original;
    if (legacy) await svc.closeTab(legacy);
  }
  assertEquals(calls.join(), legacy, "only the legacy instance focuses");
}

function testForegroundUnchangedAtEnd(): void {
  assertEquals(
    claude().foregroundWindowAddress(),
    state.foregroundBefore,
    "nothing in the run took the OS foreground",
  );
}

async function teardown(): Promise<void> {
  try {
    if (state.id) await tabs().closeTab(state.id).catch(() => {});
    claude().ClaudeWindow.find()?.close();
  } finally {
    for (const [name, had] of state.prefs.reverse()) {
      if (had === null) Services.prefs.clearUserPref(name);
      else Services.prefs.setBoolPref(name, had);
    }
    if (state.dir) await IOUtils.remove(state.dir, { recursive: true });
    await forgetProbeHistory();
  }
}

/**
 * The probe pages' visits would stay in the shared test profile's history
 * and break tests that expect only web URLs there (history switcher).
 */
async function forgetProbeHistory(): Promise<void> {
  if (!state.dir) return;
  const { PlacesUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PlacesUtils.sys.mjs",
  );
  // Every run's folder (trome-r9-<time>), also ones an aborted run left.
  const prefix = PathUtils.toFileURI(
    PathUtils.join(PathUtils.tempDir, "trome-r9-"),
  );
  const db = await PlacesUtils.promiseDBConnection();
  const rows = await db.executeCached(
    "SELECT url FROM moz_places WHERE url BETWEEN :lo AND :hi",
    { lo: prefix, hi: prefix + "\uFFFF" },
  );
  const urls = rows.map((row: { getResultByName(n: string): string }) =>
    row.getResultByName("url")
  );
  if (urls.length) await PlacesUtils.history.remove(urls);
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "Claude window opens minimized without foreground",
      fn: testClaudeWindowOpensMinimizedWithoutForeground,
    },
    {
      name: "instance in Claude window is kept alive",
      fn: testInstanceInClaudeWindowIsKeptAlive,
    },
    {
      name: "trusted typing while minimized",
      fn: testTrustedTypingWhileMinimized,
    },
    { name: "trusted key combos", fn: testTrustedKeyCombos },
    { name: "upload 1 GB by path", fn: testUploadOneGigabyteByPath },
    { name: "drop files", fn: testDropFiles },
    { name: "keep-alive toggle", fn: testKeepAliveToggle },
    { name: "waits", fn: testWaits },
    { name: "attachToBrowser", fn: testAttachToBrowser },
    { name: "dialog wait with a real alert", fn: testDialogWait },
    { name: "wait sees windows opened later", fn: testWaitSeesNewWindows },
    { name: "foreground unchanged at end", fn: testForegroundUnchangedAtEnd },
    { name: "legacy callers still focus", fn: testLegacyCallersStillFocus },
    { name: "open failure settles", fn: testOpenFailureSettles },
    {
      name: "parallel creates get distinct tabs",
      fn: testParallelCreatesGetDistinctTabs,
    },
    { name: "session tag and last window", fn: testSessionAndLastWindow },
  ];
  await setup();
  try {
    await runTests("ClaudeWindowAutomation.test.mts", tests);
  } finally {
    await teardown();
  }
}
