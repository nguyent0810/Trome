// R9 E2E part 2: the "Claude điều khiển Trome" section on about:hub#/trome
// (light + dark captures, "Mở cửa sổ Claude" button, copied command text).
// The clipboard is never touched: TromeControl.copyText is swapped for a
// recorder while the button is clicked.
// Usage: deno run -A --no-lock --config tools/r9-e2e/deno.json tools/r9-e2e/trome-page.ts
import { MarionetteClient } from "../src/browser_connector.ts";

const OUT = Deno.env.get("E2E_OUT") ??
  "C:/Users/Admin/Downloads/temp/trome-shots/R9-E2E";
const mn = await MarionetteClient.connect();
await mn.setContext("chrome");
await mn.sendWithTimeout("WebDriver:SetTimeouts", { script: 60_000 }, 10_000);
// deno-lint-ignore no-explicit-any
async function chrome(body: string): Promise<any> {
  const r = await mn.sendWithTimeout("WebDriver:ExecuteScript", {
    script: `return (async function () {\n${body}\n}).apply(this, arguments);`,
    args: [],
  }, 70_000);
  return r?.value;
}
const save = (name: string, b64: string) =>
  Deno.writeFile(
    `${OUT}-${name}.png`,
    Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
  );

const PRE = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wins = [...Services.wm.getEnumerator("navigator:browser")];
  const user = wins.find((w) => !w.document.documentElement.hasAttribute("trome-claude-window"));
  const claude = wins.find((w) => w.document.documentElement.hasAttribute("trome-claude-window"));
  const tab = user.__e2eHubTab;
  const b = tab ? tab.linkedBrowser : null;
  async function shoot(br) {
    const wg = br.browsingContext.currentWindowGlobal;
    const bmp = await wg.drawSnapshot(null, 1, "white");
    const c = user.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    c.width = bmp.width; c.height = bmp.height;
    c.getContext("2d").drawImage(bmp, 0, 0);
    return c.toDataURL("image/png").split(",")[1];
  }
`;

const out: Record<string, unknown> = {};
out.open = await chrome(`${PRE}
  const t = user.gBrowser.addTab("about:hub#/trome", {
    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  user.gBrowser.selectedTab = t;
  user.__e2eHubTab = t;
  for (let i = 0; i < 100; i++) { await sleep(100); if (t.linkedBrowser.contentDocument?.getElementById("trome-group-claude")) break; }
  const d = t.linkedBrowser.contentDocument;
  return { remote: t.linkedBrowser.isRemoteBrowser, url: t.linkedBrowser.currentURI.spec,
    found: !!d?.getElementById("trome-group-claude"), claudeWindowBefore: !!claude };
`);
console.error("open", JSON.stringify(out.open));

const SECTION = `
  const d = b.contentDocument;
  const title = d.getElementById("trome-group-claude");
  const card = title.closest("[aria-labelledby=trome-group-claude]") || title.parentElement.parentElement;
  card.scrollIntoView({ block: "start" });
  d.defaultView.scrollBy(0, -12);
  await sleep(600);
`;
for (const [name, v] of [["light", 1], ["dark", 0]] as const) {
  const r = await chrome(`${PRE}
    Services.prefs.setIntPref("layout.css.prefers-color-scheme.content-override", ${v});
    await sleep(800);
    ${SECTION}
    const buttons = [...card.querySelectorAll("button")].map((x) => x.textContent.trim());
    return { shot: await shoot(b), buttons, dark: d.documentElement.classList.contains("dark"),
      code: card.querySelector("code")?.textContent, status: card.querySelector("[role=status]")?.textContent };
  `);
  await save(`trome-claude-section-${name}`, r.shot);
  delete r.shot;
  out[name] = r;
  console.error(name, JSON.stringify(r));
}

// Copy (recorded, clipboard untouched) + open window button.
out.actions = await chrome(`${PRE}
  ${SECTION}
  const { TromeControl } = ChromeUtils.importESModule("resource://noraneko/modules/os-server/trome/TromeControl.sys.mjs");
  const realCopy = TromeControl.copyText;
  const copied = [];
  TromeControl.copyText = (t) => { copied.push(t); };
  const btn = (re) => [...card.querySelectorAll("button")].find((x) => re.test(x.textContent));
  try {
    btn(/Claude Code/).click();
    await sleep(500);
    btn(/Claude Desktop/)?.click();
    await sleep(500);
  } finally {
    TromeControl.copyText = realCopy;
  }
  const openBtn = btn(/cửa sổ Claude|Claude window/i);
  const had = wins.filter((w) => w.document.documentElement.hasAttribute("trome-claude-window")).length;
  // The E2E run left it restored: minimize it so the button has work to do.
  if (claude && claude.windowState !== 2) { claude.minimize(); await sleep(800); }
  const stateBefore = claude ? claude.windowState : null;
  openBtn?.click();
  let cw = null;
  for (let i = 0; i < 60; i++) {
    await sleep(100);
    cw = [...Services.wm.getEnumerator("navigator:browser")].find((w) => w.document.documentElement.hasAttribute("trome-claude-window"));
    if (cw && cw.windowState !== 2) break;
  }
  await sleep(600);
  const notice = [...card.querySelectorAll("[role=status],[aria-live]")].map((x) => x.textContent.trim());
  return { copied, openButton: openBtn ? openBtn.textContent.trim() : null, claudeWindowsBefore: had, stateBefore,
    claudeAfter: cw ? { state: cw.windowState, title: cw.document.title } : null, notice,
    port: Services.prefs.getIntPref("floorp.os.server.port", 0) };
`);
console.error("actions", JSON.stringify(out.actions));
await chrome(`${PRE}
  Services.prefs.clearUserPref("layout.css.prefers-color-scheme.content-override");`);
await Deno.writeTextFile(`${OUT}-trome-page.json`, JSON.stringify(out, null, 2));
await mn.close();
