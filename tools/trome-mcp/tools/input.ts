/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Acting on pages. Ported from floorp-mcp-server's floorp_click /
// floorp_hover / floorp_type / floorp_fill_form / floorp_form_action /
// floorp_drag_and_drop / floorp_handle_dialog / floorp_advanced (MPL-2.0),
// moved to Trome's trusted typing (/type, /press) and upload-by-path routes.

import { z } from "zod";
import { json, text } from "../format/content.ts";
import {
  compact,
  defineTool,
  fingerprint,
  focus,
  instanceId,
  requireTarget,
  selector,
  type ToolDef,
} from "./shared.ts";

const click = defineTool({
  name: "trome_click",
  title: "Click",
  description:
    'Click an element (by fingerprint from trome_read text, or selector). action "left" (default), "right", "middle", "double", "hover", "focus_element". Works in the minimized Claude window without taking focus.',
  schema: {
    instanceId,
    selector,
    fingerprint,
    action: z.enum([
      "left",
      "right",
      "middle",
      "double",
      "hover",
      "focus_element",
    ]).optional(),
    force: z.boolean().optional().describe("Click even if covered/not stable."),
    timeoutMs: z.number().int().min(0).max(60_000).optional(),
    focus,
  },
  run: async (a, { client }) => {
    requireTarget(a);
    const p = (s: string) => client.instancePath(a.instanceId, s);
    const target = compact({
      selector: a.selector,
      fingerprint: a.fingerprint,
      focus: a.focus,
    });
    const action = a.action ?? "left";
    if (action === "hover" || action === "focus_element") {
      const route = action === "hover" ? "/hover" : "/focus";
      return json(await client.request("POST", p(route), { body: target }));
    }
    const button = action === "double" ? "left" : action;
    return json(
      await client.request("POST", p("/click"), {
        body: compact({
          ...target,
          button,
          clickCount: action === "double" ? 2 : undefined,
          force: a.force,
          timeout: a.timeoutMs,
        }),
      }),
    );
  },
});

const type = defineTool({
  name: "trome_type",
  title: "Type text",
  description:
    'Type text into an element with real keyboard events (mode "trusted", default: isTrusted=true, works with React inputs, contenteditable editors, IME-safe). Use clear:true to replace existing content. mode "dom" = legacy synthetic input. delayMs = fixed delay per character for slow editors. Omit selector/fingerprint to type into the focused element.',
  schema: {
    instanceId,
    text: z.string(),
    selector,
    fingerprint,
    mode: z.enum(["trusted", "dom"]).optional(),
    delayMs: z.number().int().min(0).max(1000).optional(),
    clear: z.boolean().optional(),
    focus,
  },
  run: async (a, { client }) =>
    json(
      await client.request("POST", client.instancePath(a.instanceId, "/type"), {
        body: compact({
          selector: a.selector,
          fingerprint: a.fingerprint,
          text: a.text,
          mode: a.mode,
          delayMs: a.delayMs,
          clear: a.clear,
          focus: a.focus,
        }),
        timeoutMs: 90_000 + (a.delayMs ?? 0) * a.text.length,
      }),
    ),
});

const press = defineTool({
  name: "trome_press",
  title: "Press keys",
  description:
    'Press a key or combination with trusted events in the focused element: "Enter", "Tab", "Escape", "Control+A", "Shift+Tab", "Control+Enter", "ArrowDown". Focus an element first with trome_click.',
  schema: { instanceId, keys: z.string().min(1), focus },
  run: async (a, { client }) =>
    json(
      await client.request(
        "POST",
        client.instancePath(a.instanceId, "/press"),
        {
          body: compact({ keys: a.keys, focus: a.focus }),
        },
      ),
    ),
});

const fillForm = defineTool({
  name: "trome_fill_form",
  title: "Fill form",
  description:
    "Fill several inputs at once: fields maps CSS selector (or fingerprint) → value. Set typingMode for per-key typing. Optional submit {selector|fingerprint} submits the form afterwards. For rich editors use trome_type instead.",
  schema: {
    instanceId,
    fields: z.record(z.string(), z.string()),
    typingMode: z.boolean().optional(),
    typingDelayMs: z.number().int().min(0).max(1000).optional(),
    submit: z.object({ selector, fingerprint }).optional(),
    focus,
  },
  run: async (a, { client }) => {
    const p = (s: string) => client.instancePath(a.instanceId, s);
    const filled = await client.request("POST", p("/fillForm"), {
      body: compact({
        formData: a.fields,
        typingMode: a.typingMode,
        typingDelayMs: a.typingDelayMs,
        focus: a.focus,
      }),
    });
    if (!a.submit) return json(filled);
    requireTarget(a.submit, "submit element");
    const submitted = await client.request("POST", p("/submit"), {
      body: compact({ ...a.submit, focus: a.focus }),
    });
    return json({ filled, submitted });
  },
});

const select = defineTool({
  name: "trome_select",
  title: "Select option",
  description: "Choose an option of a <select> by its value.",
  schema: { instanceId, selector, fingerprint, value: z.string(), focus },
  run: async (a, { client }) => {
    requireTarget(a);
    return json(
      await client.request(
        "POST",
        client.instancePath(a.instanceId, "/selectOption"),
        {
          body: compact({
            selector: a.selector,
            fingerprint: a.fingerprint,
            value: a.value,
            focus: a.focus,
          }),
        },
      ),
    );
  },
});

const check = defineTool({
  name: "trome_check",
  title: "Set checkbox",
  description: "Check or uncheck a checkbox / radio.",
  schema: { instanceId, selector, fingerprint, checked: z.boolean(), focus },
  run: async (a, { client }) => {
    requireTarget(a);
    return json(
      await client.request(
        "POST",
        client.instancePath(a.instanceId, "/setChecked"),
        {
          body: compact({
            selector: a.selector,
            fingerprint: a.fingerprint,
            checked: a.checked,
            focus: a.focus,
          }),
        },
      ),
    );
  },
});

const scroll = defineTool({
  name: "trome_scroll",
  title: "Scroll",
  description:
    'Scroll an element into view {selector|fingerprint}, or scroll the page: to "top" | "bottom", or by {dx, dy} pixels. Useful for lazy-loaded feeds.',
  schema: {
    instanceId,
    selector,
    fingerprint,
    to: z.enum(["top", "bottom"]).optional(),
    dx: z.number().optional(),
    dy: z.number().optional(),
  },
  run: async (a, { client }) => {
    const p = (s: string) => client.instancePath(a.instanceId, s);
    if (a.selector || a.fingerprint) {
      return json(
        await client.request("POST", p("/scrollTo"), {
          body: compact({ selector: a.selector, fingerprint: a.fingerprint }),
        }),
      );
    }
    const script = a.to === "top"
      ? "window.scrollTo(0, 0); return [scrollX, scrollY];"
      : a.to === "bottom"
      ? "window.scrollTo(0, document.documentElement.scrollHeight); return [scrollX, scrollY];"
      : `window.scrollBy(${Number(a.dx ?? 0)}, ${
        Number(a.dy ?? 0)
      }); return [scrollX, scrollY];`;
    return json(
      await client.request("POST", p("/evaluate"), { body: { script } }),
    );
  },
});

const drag = defineTool({
  name: "trome_drag",
  title: "Drag and drop",
  description:
    'Drag one element onto another (HTML5 drag events). To drop local files onto a drop zone use trome_upload method:"drop".',
  schema: {
    instanceId,
    sourceSelector: z.string().optional(),
    sourceFingerprint: z.string().optional(),
    targetSelector: z.string().optional(),
    targetFingerprint: z.string().optional(),
    focus,
  },
  run: async (a, { client }) => {
    requireTarget({
      selector: a.sourceSelector,
      fingerprint: a.sourceFingerprint,
    }, "source");
    requireTarget({
      selector: a.targetSelector,
      fingerprint: a.targetFingerprint,
    }, "target");
    return json(
      await client.request(
        "POST",
        client.instancePath(a.instanceId, "/dragAndDrop"),
        {
          body: compact({
            sourceSelector: a.sourceSelector,
            sourceFingerprint: a.sourceFingerprint,
            targetSelector: a.targetSelector,
            targetFingerprint: a.targetFingerprint,
            focus: a.focus,
          }),
        },
      ),
    );
  },
});

/** Absolute, existing file paths; throws a readable error otherwise. */
export async function resolveLocalFiles(paths: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of paths) {
    let real: string;
    try {
      real = await Deno.realPath(p);
    } catch {
      throw new Error(`File not found: ${p}`);
    }
    const info = await Deno.stat(real);
    if (!info.isFile) throw new Error(`Not a file: ${p}`);
    out.push(real);
  }
  return out;
}

const upload = defineTool({
  name: "trome_upload",
  title: "Upload files",
  description:
    'Give local files to a page by absolute path, no size limit (videos of several GB are fine; bytes never pass through Claude). method "input" (default): attach to an <input type=file> {selector|fingerprint} — on sites where the input is hidden, target it anyway (e.g. input[type=file]). method "drop": drop the files onto a drop zone element, like dragging from Explorer (TikTok/YouTube Studio uploaders). Then wait for the site\'s progress with trome_wait_for or trome_read.',
  schema: {
    instanceId,
    paths: z.array(z.string().min(1)).min(1),
    method: z.enum(["input", "drop"]).optional(),
    selector,
    fingerprint,
    focus,
  },
  run: async (a, { client }) => {
    const paths = await resolveLocalFiles(a.paths);
    const route = a.method === "drop" ? "/drop-files" : "/upload-path";
    if (a.method === "drop") requireTarget(a, "drop zone");
    return json(
      await client.request("POST", client.instancePath(a.instanceId, route), {
        body: compact({
          selector: a.selector,
          fingerprint: a.fingerprint,
          paths,
          focus: a.focus,
        }),
        timeoutMs: 180_000,
      }),
    );
  },
});

const dialog = defineTool({
  name: "trome_dialog",
  title: "Alert / confirm dialog",
  description:
    'Answer the page\'s alert/confirm/prompt: action "accept" or "dismiss".',
  schema: { instanceId, action: z.enum(["accept", "dismiss"]) },
  run: async (a, { client }) =>
    json(
      await client.request(
        "POST",
        client.instancePath(
          a.instanceId,
          a.action === "accept" ? "/acceptAlert" : "/dismissAlert",
        ),
      ),
    ),
});

const dom = defineTool({
  name: "trome_dom",
  title: "Low-level DOM actions",
  description:
    'Low-level DOM edits, rarely needed: action "set_inner_html" {html}, "set_text_content" {text}, "dispatch_event" {eventType, options}, "dispatch_text_input" {text} (synthetic InputEvent), "clear_input", "submit", "clear_effects" (remove Trome highlight effects).',
  schema: {
    instanceId,
    action: z.enum([
      "set_inner_html",
      "set_text_content",
      "dispatch_event",
      "dispatch_text_input",
      "clear_input",
      "submit",
      "clear_effects",
    ]),
    selector,
    fingerprint,
    html: z.string().optional(),
    text: z.string().optional(),
    eventType: z.string().optional(),
    options: z.record(z.string(), z.unknown()).optional(),
    focus,
  },
  run: async (a, { client }) => {
    const p = (s: string) => client.instancePath(a.instanceId, s);
    const target = compact({
      selector: a.selector,
      fingerprint: a.fingerprint,
      focus: a.focus,
    });
    switch (a.action) {
      case "clear_effects":
        return json(await client.request("POST", p("/clearEffects")));
      case "set_inner_html":
        requireTarget(a);
        return json(
          await client.request("POST", p("/setInnerHTML"), {
            body: { ...target, html: a.html ?? "" },
          }),
        );
      case "set_text_content":
        requireTarget(a);
        return json(
          await client.request("POST", p("/setTextContent"), {
            body: { ...target, text: a.text ?? "" },
          }),
        );
      case "dispatch_event":
        requireTarget(a);
        if (!a.eventType) throw new Error("dispatch_event needs eventType.");
        return json(
          await client.request("POST", p("/dispatchEvent"), {
            body: compact({
              ...target,
              eventType: a.eventType,
              options: a.options,
            }),
          }),
        );
      case "dispatch_text_input":
        requireTarget(a);
        if (a.text === undefined) {
          throw new Error("dispatch_text_input needs text.");
        }
        return json(
          await client.request("POST", p("/dispatchTextInput"), {
            body: { ...target, text: a.text },
          }),
        );
      case "clear_input":
        requireTarget(a);
        return json(
          await client.request("POST", p("/clearInput"), { body: target }),
        );
      case "submit":
        requireTarget(a);
        return json(
          await client.request("POST", p("/submit"), { body: target }),
        );
    }
    return text("unknown action");
  },
});

export const inputTools: ToolDef[] = [
  click,
  type,
  press,
  fillForm,
  select,
  check,
  scroll,
  drag,
  upload,
  dialog,
  dom,
];
