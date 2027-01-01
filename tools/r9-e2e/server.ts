// R9 E2E: local uploader mock + upload sink on 127.0.0.1 (no external hosts).
// Usage: deno run --allow-net=127.0.0.1 --allow-read tools/r9-e2e/server.ts [port]
const dir = new URL(".", import.meta.url);
const port = Number(Deno.args[0] ?? 8790);
const page = (name: string) => Deno.readTextFile(new URL(name, dir));

const uploads: Array<Record<string, unknown>> = [];
let pageLog: unknown = null;

const html = (body: string) =>
  new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });

Deno.serve({ hostname: "127.0.0.1", port }, async (req) => {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname === "/upload") {
    const t0 = performance.now();
    let bytes = 0;
    if (req.body) {
      for await (const chunk of req.body) bytes += chunk.byteLength;
    }
    const ms = Math.round(performance.now() - t0);
    const rec = {
      name: url.searchParams.get("name"),
      via: url.searchParams.get("via"),
      bytes,
      serverMs: ms,
      mbPerSec: ms ? Math.round(bytes / 1048576 / (ms / 1000)) : null,
      at: new Date().toISOString(),
    };
    uploads.push(rec);
    console.log("upload", JSON.stringify(rec));
    return Response.json(rec);
  }
  if (req.method === "POST" && url.pathname === "/log") {
    pageLog = await req.json();
    return Response.json({ ok: true });
  }
  if (url.pathname === "/log") return Response.json({ pageLog, uploads });
  if (url.pathname === "/" || url.pathname === "/uploader.html") {
    return html(await page("uploader.html"));
  }
  if (url.pathname === "/panel.html") return html(await page("panel.html"));
  if (url.pathname === "/posted") return html(await page("posted.html"));
  return new Response("not found", { status: 404 });
});
