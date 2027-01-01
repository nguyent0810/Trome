/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Give the page files the parent created from paths on disk.
 *
 * The parent makes each File with File.createFromFileName, so what crosses
 * IPC is a blob reference, not the bytes: a 1 GB video attaches in a few
 * milliseconds. Paths never come from content. Runs in NRWebScraperChild.
 */

import { deepQuerySelector, deepQuerySelectorAll } from "./utils.ts";
import type { FileInputResult, UploadedFileInfo } from "./types.ts";

type FileInputElement = HTMLInputElement & {
  mozSetFileArray?(files: File[]): void;
};

function describe(
  files: ArrayLike<File> | null | undefined,
): UploadedFileInfo[] {
  return Array.from(files ?? []).map((f) => ({
    name: f.name,
    size: f.size,
    type: f.type,
  }));
}

function isFileInput(el: Element | null): el is FileInputElement {
  return !!el && el.localName === "input" &&
    (el as HTMLInputElement).type === "file";
}

/**
 * The file input to fill: the selector's element, a file input inside it
 * (sites often point at a styled wrapper), or the page's first file input.
 */
function findFileInput(
  doc: Document,
  selector: string | undefined,
): FileInputElement | null {
  if (!selector) {
    const first = deepQuerySelectorAll(doc, "input[type=file]")[0] ?? null;
    return isFileInput(first) ? first : null;
  }
  const el = deepQuerySelector(doc, selector);
  if (isFileInput(el)) return el;
  if (!el) return null;
  const inner = deepQuerySelector(el, "input[type=file]");
  return isFileInput(inner) ? inner : null;
}

/** Content-realm object for an event init or similar dictionary. */
function toContent<T extends object>(win: Window, obj: T): T {
  return Cu.cloneInto(obj, win, { wrapReflectors: true }) as T;
}

/** Attach `files` to a file input and fire input + change as a picker does. */
export function setFiles(
  win: Window,
  doc: Document,
  selector: string | undefined,
  files: File[],
): FileInputResult {
  const input = findFileInput(doc, selector);
  if (!input) return { ok: false, stage: "no-file-input", files: [] };
  if (typeof input.mozSetFileArray !== "function") {
    return { ok: false, stage: "no-mozSetFileArray", files: [] };
  }
  try {
    input.mozSetFileArray(files);
    const EventCtor = (win as unknown as { Event: typeof Event }).Event;
    const init = toContent(win, { bubbles: true, composed: true });
    input.dispatchEvent(new EventCtor("input", init));
    input.dispatchEvent(new EventCtor("change", init));
    const attached = describe(input.files);
    return {
      ok: attached.length === files.length,
      stage: "done",
      files: attached,
    };
  } catch (e) {
    return { ok: false, stage: "threw", error: String(e), files: [] };
  }
}

/**
 * Runs in a sandbox with the page's principal. DataTransfer items remember
 * who added them, and a page only sees files added with its own principal:
 * added from this (system) actor, `dataTransfer.files` is empty in the
 * page's drop handler. A sandbox also avoids the page's CSP.
 * The sandbox is never nuked: the File objects the page gets from
 * `dataTransfer.files` belong to it, and uploaders keep them to read later
 * (XHR/fetch, chunked upload). Nuking turned them into dead objects.
 */
const DROP_SOURCE = `(function (target, files, x, y) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  dt.effectAllowed = "all";
  dt.dropEffect = "copy";
  let accepted = false;
  for (const type of ["dragenter", "dragover", "drop"]) {
    const ev = new DragEvent(type, {
      bubbles: true, cancelable: true, composed: true,
      dataTransfer: dt, clientX: x, clientY: y,
    });
    const notCancelled = target.dispatchEvent(ev);
    if (type === "dragover") accepted = !notCancelled;
  }
  return JSON.stringify({
    accepted,
    files: Array.from(dt.files, (f) => ({ name: f.name, size: f.size, type: f.type })),
  });
})`;

/**
 * Drop `files` on an element (a drop zone such as TikTok's): dragenter,
 * dragover, then drop, with a DataTransfer holding the real File objects.
 */
export function dropFiles(
  win: Window,
  doc: Document,
  selector: string | undefined,
  files: File[],
): FileInputResult {
  const target = selector
    ? deepQuerySelector(doc, selector) as HTMLElement | null
    : doc.body;
  if (!target) return { ok: false, stage: "no-element", files: [] };
  try {
    const rect = target.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const sandbox = Cu.Sandbox(doc.nodePrincipal, {
      sandboxPrototype: win,
      wantXrays: false,
      sandboxName: "Trome drop-files",
    });
    const run = Cu.evalInSandbox(DROP_SOURCE, sandbox) as (
      target: Element,
      files: File[],
      x: number,
      y: number,
    ) => string;
    const out = JSON.parse(
      run(
        target,
        Cu.cloneInto(files, sandbox, { wrapReflectors: true }) as File[],
        x,
        y,
      ),
    ) as { accepted: boolean; files: UploadedFileInfo[] };
    return {
      ok: out.files.length === files.length,
      stage: "done",
      accepted: out.accepted,
      files: out.files,
    };
  } catch (e) {
    return { ok: false, stage: "threw", error: String(e), files: [] };
  }
}
