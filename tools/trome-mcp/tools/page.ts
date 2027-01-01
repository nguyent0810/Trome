/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Reading and observing pages. Ported from floorp-mcp-server's
// floorp_get_text / floorp_get_page_info / floorp_query_elements /
// floorp_screenshot / floorp_wait / floorp_cookies / floorp_advanced
// (evaluate) (MPL-2.0), regrouped and with output limits.

import { z } from "zod";
import { isHiddenId } from "../client/os_client.ts";
import { error, image, json, text } from "../format/content.ts";
import {
  compact,
  defineTool,
  fingerprint,
  instanceId,
  maxChars,
  requireTarget,
  selector,
  type ToolDef,
} from "./shared.ts";

const read = defineTool({
  name: "trome_read",
  title: "Read page",
  description:
    `Read the page of an instance. Start with what:"text" (Markdown of the page with element fingerprints you can pass to click/type tools).
- text {mode: full|visible|scoped, selector for scoped}
- html {selector?}: raw HTML, use only when text is not enough.
- article: Readability main content. ax_tree: accessibility tree. title, url.
Output is cut at maxChars (default 20000) with a note.`,
  schema: {
    instanceId,
    what: z.enum(["text", "html", "article", "ax_tree", "title", "url"]),
    mode: z.enum(["full", "visible", "scoped"]).optional(),
    selector,
    fingerprints: z
      .boolean()
      .optional()
      .describe("Embed element fingerprints in text (default true)."),
    interestingOnly: z.boolean().optional().describe(
      "ax_tree: skip uninteresting nodes (default true).",
    ),
    maxChars,
  },
  annotations: { readOnlyHint: true },
  run: async (a, { client }) => {
    const p = (s: string) => client.instancePath(a.instanceId, s);
    switch (a.what) {
      case "text": {
        const res = await client.request<{ text?: string }>(
          "POST",
          p("/text"),
          {
            body: compact({
              mode: a.mode ?? (a.selector ? "scoped" : "full"),
              selector: a.selector,
              enableFingerprints: a.fingerprints ?? true,
              includeSelectorMap: false,
            }),
          },
        );
        return text(res?.text ?? "(no text)", a.maxChars);
      }
      case "html": {
        const res = await client.request<{ html?: string | null }>(
          "GET",
          p("/html"),
          {
            query: { selector: a.selector },
          },
        );
        return text(res?.html ?? "(no html)", a.maxChars);
      }
      case "article":
        return json(await client.request("GET", p("/article")), a.maxChars);
      case "ax_tree":
        return json(
          await client.request("GET", p("/ax-tree"), {
            query: {
              interestingOnly: a.interestingOnly === false
                ? "false"
                : undefined,
              root: a.selector,
            },
          }),
          a.maxChars,
        );
      case "title":
        return json(await client.request("GET", p("/title")));
      case "url":
        return json(await client.request("GET", p("/uri")));
    }
  },
});

const FIND_ROUTES = {
  elements: "/elements",
  element: "/element",
  text: "/elementText",
  text_content: "/elementTextContent",
  value: "/value",
  attribute: "/attribute",
  visible: "/isVisible",
  enabled: "/isEnabled",
  resolve_fingerprint: "/resolveFingerprint",
} as const;

const find = defineTool({
  name: "trome_find",
  title: "Find elements",
  description:
    'Query elements. query "elements" (outerHTML of all matches), "element" (first match), "by_text" {text} (element containing text), "text"/"text_content", "value" (input value), "attribute" {name}, "visible", "enabled", "resolve_fingerprint" {fingerprint} → CSS selector.',
  schema: {
    instanceId,
    query: z.enum([
      "elements",
      "element",
      "by_text",
      "text",
      "text_content",
      "value",
      "attribute",
      "visible",
      "enabled",
      "resolve_fingerprint",
    ]),
    selector,
    fingerprint,
    text: z.string().optional().describe("For by_text."),
    name: z.string().optional().describe("Attribute name for attribute."),
    maxChars,
  },
  annotations: { readOnlyHint: true },
  run: async (a, { client }) => {
    if (a.query === "by_text") {
      if (!a.text) throw new Error('query "by_text" needs text.');
      return json(
        await client.request(
          "GET",
          client.instancePath(a.instanceId, "/elementByText"),
          {
            query: { text: a.text },
          },
        ),
        a.maxChars,
      );
    }
    if (a.query === "attribute" && !a.name) {
      throw new Error('query "attribute" needs name.');
    }
    if (a.query === "resolve_fingerprint") {
      if (!a.fingerprint) {
        throw new Error('query "resolve_fingerprint" needs fingerprint.');
      }
    } else {
      requireTarget(a);
    }
    if (a.query === "element" && isHiddenId(a.instanceId)) {
      throw new Error(
        'query "element" is not available for hidden instances; use query "elements".',
      );
    }
    return json(
      await client.request(
        "GET",
        client.instancePath(a.instanceId, FIND_ROUTES[a.query]),
        {
          query: {
            selector: a.selector,
            fingerprint: a.fingerprint,
            name: a.name,
          },
        },
      ),
      a.maxChars,
    );
  },
});

const screenshot = defineTool({
  name: "trome_screenshot",
  title: "Screenshot",
  description:
    'Screenshot of an instance, returned as an image. kind "viewport" (default), "full" (whole page, can be large), "element" {selector|fingerprint}, "region" {rect}. Works while Claude\'s window is minimized. Prefer trome_read text for reading; use screenshots to check layout or visual state.',
  schema: {
    instanceId,
    kind: z.enum(["viewport", "full", "element", "region"]).optional(),
    selector,
    fingerprint,
    rect: z
      .object({
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
      })
      .optional(),
  },
  annotations: { readOnlyHint: true },
  run: async (a, { client }) => {
    const p = (s: string) => client.instancePath(a.instanceId, s);
    let res: { image?: string | null } | undefined;
    switch (a.kind ?? "viewport") {
      case "viewport":
        res = await client.request("GET", p("/screenshot"));
        break;
      case "full":
        res = await client.request("GET", p("/fullPageScreenshot"));
        break;
      case "element":
        requireTarget(a);
        res = await client.request("GET", p("/elementScreenshot"), {
          query: { selector: a.selector, fingerprint: a.fingerprint },
        });
        break;
      case "region":
        if (!a.rect) throw new Error('kind "region" needs rect.');
        res = await client.request("POST", p("/regionScreenshot"), {
          body: { rect: a.rect },
        });
        break;
    }
    return image(res?.image);
  },
});

const waitFor = defineTool({
  name: "trome_wait_for",
  title: "Wait for event",
  description:
    `Block until something happens (or timeout, max 120 s). MCP cannot push events, so wait actively instead of polling screenshots.
- load {instanceId}: page finished loading. url {instanceId, pattern}: URL matches (substring or /regex/).
- element {instanceId, selector, state: attached|visible|hidden|detached}.
- network_idle {instanceId}: no requests in flight. ready {instanceId}: document ready.
- download-complete {pattern?}: a download finished. dialog {instanceId}: alert/confirm appeared.
- unread-change: a sidebar app's unread count changed.
Returns {matched, event}.`,
  schema: {
    event: z.enum([
      "load",
      "url",
      "element",
      "network_idle",
      "ready",
      "download-complete",
      "dialog",
      "unread-change",
    ]),
    instanceId: instanceId.optional(),
    pattern: z.string().optional(),
    selector,
    fingerprint,
    state: z.enum(["attached", "visible", "hidden", "detached"]).optional(),
    timeoutMs: z.number().int().min(0).max(120_000).optional(),
  },
  annotations: { readOnlyHint: true },
  run: async (a, { client }) => {
    const timeoutMs = a.timeoutMs ?? 30_000;
    const httpTimeout = timeoutMs + 15_000;
    const needId = (): string => {
      if (!a.instanceId) {
        throw new Error(`event "${a.event}" needs instanceId.`);
      }
      return a.instanceId;
    };
    // Element waits up to 60 s use the long-standing /waitForElement route;
    // longer ones go to /browser/wait below.
    if (a.event === "element" && (timeoutMs <= 60_000 || a.fingerprint)) {
      requireTarget(a);
      const res = await client.request<{ found?: boolean }>(
        "POST",
        client.instancePath(needId(), "/waitForElement"),
        {
          body: compact({
            selector: a.selector,
            fingerprint: a.fingerprint,
            state: a.state ?? (a.selector ? "attached" : "visible"),
            timeout: Math.min(timeoutMs, 60_000),
          }),
          timeoutMs: httpTimeout,
        },
      );
      return json({ matched: !!res?.found });
    }
    if (a.event === "network_idle" || a.event === "ready") {
      const route = a.event === "ready"
        ? "/waitForReady"
        : "/waitForNetworkIdle";
      const res = await client.request<{ ok?: boolean }>(
        "POST",
        client.instancePath(needId(), route),
        {
          body: { timeout: Math.min(timeoutMs, 60_000) },
          timeoutMs: httpTimeout,
        },
      );
      return json({ matched: !!res?.ok });
    }
    if (a.event === "element" && !a.selector) {
      throw new Error('event "element" needs selector.');
    }
    if (a.event === "url" && !a.pattern) {
      throw new Error('event "url" needs pattern.');
    }
    return json(
      await client.request("GET", "/browser/wait", {
        query: {
          event: a.event,
          instanceId: a.instanceId,
          pattern: a.pattern,
          selector: a.selector,
          timeoutMs,
        },
        timeoutMs: httpTimeout,
      }),
    );
  },
});

const evaluate = defineTool({
  name: "trome_evaluate",
  title: "Run JS in page",
  description:
    "Run JavaScript in the page (page privileges, like the devtools console). The script is the body of an async function: use `return <value>` to get a result (JSON-serializable), `await` works. Example: `return document.title`. Use for reading state or actions no other tool covers. For typing prefer trome_type (trusted events).",
  schema: { instanceId, script: z.string().min(1), maxChars },
  run: async (a, { client }) => {
    const res = await client.request<
      {
        success?: boolean;
        result?: unknown;
        resultType?: string;
        error?: string;
      }
    >("POST", client.instancePath(a.instanceId, "/evaluate"), {
      body: { script: a.script },
    });
    if (res && res.success === false) {
      return error(`Script error: ${res.error ?? "unknown error"}`);
    }
    if (res?.resultType === "undefined") {
      return text("undefined (no value returned; use `return <value>`)");
    }
    return json(res?.result ?? null, a.maxChars);
  },
});

const cookies = defineTool({
  name: "trome_cookies",
  title: "Cookies",
  description:
    'Cookies of the instance\'s current site. action "get" lists them; "set" {cookie:{name,value,domain?,path?,secure?,httpOnly?,sameSite?,expirationDate?}}.',
  schema: {
    instanceId,
    action: z.enum(["get", "set"]),
    cookie: z
      .object({
        name: z.string(),
        value: z.string(),
        domain: z.string().optional(),
        path: z.string().optional(),
        secure: z.boolean().optional(),
        httpOnly: z.boolean().optional(),
        sameSite: z.enum(["Strict", "Lax", "None"]).optional(),
        expirationDate: z.number().optional().describe("Unix seconds."),
      })
      .optional(),
    maxChars,
  },
  run: async (a, { client }) => {
    if (a.action === "get") {
      return json(
        await client.request(
          "GET",
          client.instancePath(a.instanceId, "/cookies"),
        ),
        a.maxChars,
      );
    }
    if (!a.cookie) throw new Error('action "set" needs cookie.');
    return json(
      await client.request(
        "POST",
        client.instancePath(a.instanceId, "/cookie"),
        {
          body: compact(a.cookie),
        },
      ),
    );
  },
});

export const pageTools: ToolDef[] = [
  read,
  find,
  screenshot,
  waitFor,
  evaluate,
  cookies,
];
