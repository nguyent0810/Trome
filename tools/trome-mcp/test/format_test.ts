/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { assertEquals, assertStringIncludes } from "@std/assert";
import { image, json, toImage, truncate } from "../format/content.ts";
import { PNG_B64 } from "./helpers.ts";

Deno.test("truncate: short text untouched, long text cut with a note", () => {
  assertEquals(truncate("abc", 10), "abc");
  const out = truncate("a".repeat(50), 10);
  assertEquals(out.slice(0, 10), "a".repeat(10));
  assertStringIncludes(out, "[truncated: 40 more characters of 50");
  assertEquals(truncate("a".repeat(50), 0).length, 50);
});

Deno.test("json: compact and truncated", () => {
  const r = json({ a: 1, b: [1, 2] });
  assertEquals(r.content[0], { type: "text", text: '{"a":1,"b":[1,2]}' });
  const big = json({ s: "z".repeat(100) }, 20);
  assertStringIncludes((big.content[0] as { text: string }).text, "truncated");
});

Deno.test("toImage: data URL and bare base64", () => {
  assertEquals(toImage(`data:image/jpeg;base64,/9j/AAA`), {
    type: "image",
    data: "/9j/AAA",
    mimeType: "image/jpeg",
  });
  assertEquals(toImage(PNG_B64).mimeType, "image/png");
  assertEquals(toImage("/9j/4AAQ").mimeType, "image/jpeg");
  assertEquals(toImage("UklGRxxx").mimeType, "image/webp");
});

Deno.test("image: missing data is an error result", () => {
  assertEquals(image(null).isError, true);
  assertEquals(image(PNG_B64).content[0].type, "image");
});
