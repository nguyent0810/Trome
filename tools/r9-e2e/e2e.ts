// R9 E2E: drive the dev Trome only through the real trome-mcp server (stdio
// child, MCP SDK client), and observe from outside: Win32 foreground/iconic
// state (FFI) before/after every step, and the user window's
// activate/deactivate events (Marionette, chrome context, read-only).
//
// Usage (from the worktree root, dev browser running, local server up):
//   deno run -A --no-lock --config tools/r9-e2e/deno.json tools/r9-e2e/e2e.ts
// Env: E2E_SERVER (http://127.0.0.1:8790), E2E_BIG, E2E_DROP (file paths),
//      E2E_OUT (output prefix, e.g. C:/.../trome-shots/R9-E2E)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { MarionetteClient } from "../src/browser_connector.ts";

const SERVER = Deno.env.get("E2E_SERVER") ?? "http://127.0.0.1:8790";
const BIG = Deno.env.get("E2E_BIG")!;
const DROP = Deno.env.get("E2E_DROP")!;
const OUT = Deno.env.get("E2E_OUT") ??
  "C:/Users/Admin/Downloads/temp/trome-shots/R9-E2E";
const PANEL_ID = "r9-e2e-panel";
const MAIN = new URL("../trome-mcp/main.ts", import.meta.url).pathname
  .replace(/^\/([A-Za-z]:)/, "$1");

const log = (...m: unknown[]) => console.error("[e2e]", ...m);

// ---------------------------------------------------------------- Win32 ----
const u32 = Deno.dlopen("user32.dll", {
  GetForegroundWindow: { parameters: [], result: "pointer" },
  IsIconic: { parameters: ["pointer"], result: "i32" },
  IsWindowVisible: { parameters: ["pointer"], result: "i32" },
  GetWindowTextW: { parameters: ["pointer", "buffer", "i32"], result: "i32" },
  GetClassNameW: { parameters: ["pointer", "buffer", "i32"], result: "i32" },
  GetWindowThreadProcessId: {
    parameters: ["pointer", "buffer"],
    result: "u32",
  },
  EnumWindows: { parameters: ["function", "isize"], result: "i32" },
});
const S = u32.symbols;
const hv = (p: Deno.PointerValue) => String(Deno.UnsafePointer.value(p));
function wstr(
  fn: (h: Deno.PointerValue, b: Uint8Array, n: number) => number,
  h: Deno.PointerValue,
): string {
  const buf = new Uint8Array(512);
  const n = fn(h, buf, 256);
  return new TextDecoder("utf-16le").decode(buf.subarray(0, n * 2));
}
function pidOf(h: Deno.PointerValue): number {
  const b = new Uint32Array(1);
  S.GetWindowThreadProcessId(h, new Uint8Array(b.buffer));
  return b[0];
}
interface Win {
  hwnd: string;
  title: string;
  iconic: boolean;
  visible: boolean;
}
function browserWindows(pid: number): Win[] {
  const out: Win[] = [];
  const cb = new Deno.UnsafeCallback(
    { parameters: ["pointer", "isize"], result: "i32" } as const,
    (h) => {
      if (pidOf(h) === pid && wstr(S.GetClassNameW, h) === "MozillaWindowClass") {
        const visible = !!S.IsWindowVisible(h), iconic = !!S.IsIconic(h);
        if (visible || iconic) {
          out.push({
            hwnd: hv(h),
            title: wstr(S.GetWindowTextW, h),
            iconic,
            visible,
          });
        }
      }
      return 1;
    },
  );
  S.EnumWindows(cb.pointer, 0n);
  cb.close();
  return out;
}
function foreground() {
  const h = S.GetForegroundWindow();
  return {
    hwnd: hv(h),
    title: wstr(S.GetWindowTextW, h).slice(0, 60),
    pid: h ? pidOf(h) : 0,
  };
}

// ----------------------------------------------------------- Marionette ----
const mn = await MarionetteClient.connect();
await mn.setContext("chrome");
await mn.sendWithTimeout("WebDriver:SetTimeouts", { script: 120_000 }, 10_000);
// deno-lint-ignore no-explicit-any
async function chrome(body: string, args: unknown[] = []): Promise<any> {
  const r = await mn.sendWithTimeout("WebDriver:ExecuteScript", {
    script: `return (async function () {\n${body}\n}).apply(this, arguments);`,
    args,
  }, 130_000);
  return r?.value;
}
const FIND = `
  const wins = [...Services.wm.getEnumerator("navigator:browser")];
  const user = wins.find((w) => w.__e2eUser);
  const claude = wins.find((w) => w.document.documentElement.hasAttribute("trome-claude-window"));
  const hwnd = (w) => String(BigInt(w.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIBaseWindow).nativeHandle));
`;

const setup = await chrome(`
  const wins = [...Services.wm.getEnumerator("navigator:browser")];
  const user = Services.wm.getMostRecentWindow("navigator:browser");
  user.__e2eUser = true;
  user.__e2eAct = [];
  for (const t of ["activate", "deactivate"]) {
    user.addEventListener(t, () => user.__e2eAct.push([t, Date.now()]));
  }
  const P = Services.prefs;
  const get = (n) => { const t = P.getPrefType(n); return t === P.PREF_BOOL ? P.getBoolPref(n) : t === P.PREF_INT ? P.getIntPref(n) : t === P.PREF_STRING ? P.getStringPref(n) : null; };
  // A local web panel for trome_apps (restored at the end).
  const saved = P.getStringPref("floorp.panelSidebar.data", "");
  user.__e2eSavedPanels = saved;
  P.setStringPref("floorp.panelSidebar.data", JSON.stringify({ data: [{
    id: ${JSON.stringify(PANEL_ID)}, type: "web", url: ${JSON.stringify(SERVER + "/panel.html")},
    width: 420, userAgent: false }] }));
  return {
    pid: Services.appinfo.processID,
    windows: wins.length,
    userHwnd: String(BigInt(user.docShell.treeOwner.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIBaseWindow).nativeHandle)),
    userActiveNow: Services.focus.activeWindow === user,
    token: get("floorp.os.server.token"),
    port: get("floorp.os.server.port"),
    prefs: Object.fromEntries(["floorp.os.enabled", "floorp.mcp.enabled", "focusmanager.testmode",
      "widget.windows.window_occlusion_tracking.enabled", "dom.ipc.processPriorityManager.enabled",
      "trome.mcp.chromeEval.enabled", "trome.mcp.overlay.enabled"].map((n) => [n, get(n)])),
  };
`);
const token = setup.token as string;
setup.token = token ? "(set)" : "(missing)";
log("setup", JSON.stringify(setup));

async function chromeSnap() {
  return await chrome(`${FIND}
    return {
      userActivations: user.__e2eAct.length,
      userActiveNow: Services.focus.activeWindow === user,
      activeIsClaude: !!claude && Services.focus.activeWindow === claude,
      claudeState: claude ? claude.windowState : null,
      claudeHwnd: claude ? hwnd(claude) : null,
      claudeTabs: claude ? claude.gBrowser.browsers.map((b) => ({
        url: b.currentURI.spec, docShellIsActive: b.docShellIsActive,
        priorityHint: (() => { try { return b.frameLoader.remoteTab.priorityHint; } catch { return null; } })() })) : null,
    };`);
}

// ------------------------------------------------------------------ MCP ----
const transport = new StdioClientTransport({
  command: Deno.execPath(),
  args: ["run", "-A", MAIN],
  env: {
    ...Deno.env.toObject(),
    TROME_OS_PORT: String(setup.port),
    TROME_OS_TOKEN: token,
  },
  stderr: "pipe",
});
const mcp = new Client({ name: "r9-e2e", version: "0" });
await mcp.connect(transport);
const { tools } = await mcp.listTools();
log(`MCP server up: ${tools.length} tools`);

interface StepRec {
  step: string;
  tool: string;
  ok: boolean;
  ms: number;
  fgBefore: string;
  fgAfter: string;
  fgUnchanged: boolean;
  fgIsUserBefore: boolean;
  fgIsUserAfter: boolean;
  claudeIconicAfter: boolean | null;
  claudeStateAfter: number | null;
  userActivationsDelta: number;
  result?: string;
  image?: { mimeType: string; bytes: number };
  error?: string;
}
const steps: StepRec[] = [];
let claudeHwnd: string | null = null;
type Content = { type: string; text?: string; data?: string; mimeType?: string };

async function call(
  step: string,
  tool: string,
  args: Record<string, unknown>,
  // deno-lint-ignore no-explicit-any
): Promise<any> {
  const c0 = await chromeSnap();
  const f0 = foreground();
  const t0 = performance.now();
  let res: { content: Content[]; isError?: boolean } | undefined;
  let error: string | undefined;
  try {
    res = await mcp.callTool({ name: tool, arguments: args }, undefined, {
      timeout: 300_000,
    }) as { content: Content[]; isError?: boolean };
  } catch (e) {
    error = String(e);
  }
  const ms = Math.round(performance.now() - t0);
  const f1 = foreground();
  const c1 = await chromeSnap();
  claudeHwnd = c1.claudeHwnd ?? claudeHwnd;
  const cw = claudeHwnd
    ? browserWindows(setup.pid).find((w) => w.hwnd === claudeHwnd)
    : undefined;
  const text = res?.content.find((c) => c.type === "text")?.text;
  const img = res?.content.find((c) => c.type === "image");
  const rec: StepRec = {
    step,
    tool,
    ok: !error && !res?.isError,
    ms,
    fgBefore: `${f0.hwnd} ${f0.title}`,
    fgAfter: `${f1.hwnd} ${f1.title}`,
    fgUnchanged: f0.hwnd === f1.hwnd,
    fgIsUserBefore: f0.hwnd === setup.userHwnd,
    fgIsUserAfter: f1.hwnd === setup.userHwnd,
    claudeIconicAfter: cw ? cw.iconic : null,
    claudeStateAfter: c1.claudeState,
    userActivationsDelta: c1.userActivations - c0.userActivations,
    result: text?.slice(0, 700),
    image: img ? { mimeType: img.mimeType!, bytes: img.data!.length } : undefined,
    error: error ?? (res?.isError ? text : undefined),
  };
  steps.push(rec);
  log(
    `${rec.ok ? "ok  " : "FAIL"} ${step} (${tool}) ${ms}ms fgSame=${rec.fgUnchanged} claudeIconic=${rec.claudeIconicAfter} act+${rec.userActivationsDelta}`,
    rec.error ?? "",
  );
  if (img) return { image: img };
  try {
    return text ? JSON.parse(text) : res;
  } catch {
    return text;
  }
}

const saveImage = async (name: string, b64: string) => {
  await Deno.writeFile(
    `${OUT}-${name}.png`,
    Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
  );
};

// ---------------------------------------------------------------- steps ----
const summary: Record<string, unknown> = {};
try {
  summary.initial = { fg: foreground(), chrome: await chromeSnap() };
  summary.status = await call("status", "trome_status", {});
  summary.claude = await call("open Claude window", "trome_windows", {
    action: "open_claude",
  });
  summary.windows = await call("list windows", "trome_windows", {
    action: "list",
  });
  const opened = await call("open uploader in Claude window", "trome_tabs", {
    action: "open",
    url: `${SERVER}/uploader.html`,
  });
  const id = opened.instanceId as string;
  await call("read page text", "trome_read", {
    instanceId: id,
    what: "text",
    maxChars: 4000,
  });
  await call("find title input", "trome_find", {
    instanceId: id,
    query: "element",
    selector: "#title",
  });
  await call("find by text Đăng", "trome_find", {
    instanceId: id,
    query: "by_text",
    text: "Đăng",
  });
  await call("type title (trusted)", "trome_type", {
    instanceId: id,
    selector: "#title",
    text: "Video thử nghiệm Trome: đăng tự động",
  });
  await call("press Control+A in title", "trome_press", {
    instanceId: id,
    keys: "Control+A",
  });
  await call("press End in title", "trome_press", {
    instanceId: id,
    keys: "End",
  });
  await call("type caption (trusted, contenteditable)", "trome_type", {
    instanceId: id,
    selector: "#caption",
    text: "Mô tả có dấu: xin chào các bạn #trome #thử",
  });
  await call("press Enter in caption", "trome_press", {
    instanceId: id,
    keys: "Enter",
  });
  summary.uploadInput = await call("upload 500 MB by path", "trome_upload", {
    instanceId: id,
    method: "input",
    selector: "#file",
    paths: [BIG],
  });
  await call(
    "wait upload (input) done via /browser/wait",
    "trome_wait_for",
    {
      event: "element",
      instanceId: id,
      selector: "#status-input[data-done]",
      timeoutMs: 100_000,
    },
  );
  summary.uploadDrop = await call("drop file on drop zone", "trome_upload", {
    instanceId: id,
    method: "drop",
    selector: "#drop",
    paths: [DROP],
  });
  await call("wait upload (drop) done", "trome_wait_for", {
    event: "element",
    instanceId: id,
    selector: "#status-drop[data-done]",
    timeoutMs: 60_000,
  });
  await call("wait Đăng enabled", "trome_wait_for", {
    event: "element",
    instanceId: id,
    selector: "#post:not([disabled])",
    timeoutMs: 30_000,
  });
  const shot = await call("screenshot (minimized)", "trome_screenshot", {
    instanceId: id,
  });
  if (shot?.image?.data) await saveImage("claude-page-while-minimized", shot.image.data);
  summary.page = await call("evaluate page summary", "trome_evaluate", {
    instanceId: id,
    script: "const s = window.__e2e.summary(); delete s.log; return s;",
  });
  summary.pageLog = await call("evaluate page log", "trome_evaluate", {
    instanceId: id,
    script: "return window.__e2e.log;",
    maxChars: 100_000,
  });
  await call("click Đăng", "trome_click", { instanceId: id, selector: "#post" });
  await call("wait url /posted", "trome_wait_for", {
    event: "url",
    instanceId: id,
    pattern: "/posted",
    timeoutMs: 30_000,
  });
  await call("wait posted page ready", "trome_wait_for", {
    event: "element",
    instanceId: id,
    selector: "body[data-ready]",
    timeoutMs: 20_000,
  });
  summary.posted = await call("read posted page", "trome_read", {
    instanceId: id,
    what: "text",
    maxChars: 3000,
  });
  summary.raw = await call("raw GET /windows", "trome_raw_request", {
    method: "GET",
    path: "/windows",
  });
  summary.apps = await call("apps list", "trome_apps", { action: "list" });
  const att = await call("apps attach local panel", "trome_apps", {
    action: "attach",
    id: PANEL_ID,
  });
  const pid = att?.instanceId as string | undefined;
  if (pid) {
    await call("wait panel input", "trome_wait_for", {
      event: "element",
      instanceId: pid,
      selector: "#msg",
      timeoutMs: 20_000,
    });
    await call("type into panel (trusted)", "trome_type", {
      instanceId: pid,
      selector: "#msg",
      text: "Xin chào từ Claude",
    });
    summary.panel = await call("evaluate panel state", "trome_evaluate", {
      instanceId: pid,
      script: "return window.__panel();",
    });
  }
  summary.beforeShow = await chromeSnap();
  summary.show = await call("show Claude window (end)", "trome_windows", {
    action: "show",
  });
  await new Promise((r) => setTimeout(r, 1500));
  summary.afterShow = { fg: foreground(), chrome: await chromeSnap() };
  // Window captures (chrome + content) of both windows, drawn by Gecko.
  const caps = await chrome(`${FIND}
    async function cap(w) {
      const W = w.innerWidth, H = w.innerHeight;
      const bmp = await w.browsingContext.currentWindowGlobal.drawSnapshot(new w.DOMRect(0, 0, W, H), 1, "white");
      const c = w.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
      c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      return c.toDataURL("image/png").split(",")[1];
    }
    return { user: await cap(user), claude: claude ? await cap(claude) : null, claudeTitle: claude ? claude.document.title : null };`);
  await saveImage("user-window-end", caps.user);
  if (caps.claude) await saveImage("claude-window-restored-end", caps.claude);
  summary.claudeTitle = caps.claudeTitle;
  summary.userActivationLog = await chrome(`${FIND} return user.__e2eAct;`);
  // Raw throughput baseline of the same file, no browser involved.
  const f = await Deno.open(BIG);
  const t0 = performance.now();
  const r = await fetch(`${SERVER}/upload?via=baseline&name=direct`, {
    method: "POST",
    body: f.readable,
  });
  summary.baseline = { ...(await r.json()), clientMs: Math.round(performance.now() - t0) };
  summary.server = await (await fetch(`${SERVER}/log`)).json().then((j) => j.uploads);
} finally {
  try {
    await chrome(`${FIND}
      const s = user.__e2eSavedPanels;
      if (s) Services.prefs.setStringPref("floorp.panelSidebar.data", s);
      else Services.prefs.clearUserPref("floorp.panelSidebar.data");`);
  } catch (e) {
    log("restore panels failed", e);
  }
  await mcp.close();
  await mn.close?.();
}

const result = {
  date: new Date().toISOString(),
  setup,
  tools: tools.length,
  steps,
  summary,
  totals: {
    steps: steps.length,
    ok: steps.filter((s) => s.ok).length,
    fgChanged: steps.filter((s) => !s.fgUnchanged).map((s) => s.step),
    claudeNotIconic: steps.filter((s) => s.claudeIconicAfter === false && !s.step.startsWith("show")).map((s) => s.step),
    userActivationSteps: steps.filter((s) => s.userActivationsDelta !== 0).map((s) => s.step),
  },
};
await Deno.writeTextFile(`${OUT}-log.json`, JSON.stringify(result, null, 2));
log("totals", JSON.stringify(result.totals));
Deno.exit(0);
