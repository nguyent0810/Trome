/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// The real entry point over stdio, as Claude Code / Desktop start it.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { ALL_TOOLS } from "../server.ts";
import { startFake } from "./helpers.ts";

Deno.test({
  name: "main.ts over stdio: list tools, call them against a fake Trome",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const fake = startFake();
    const main = new URL("../main.ts", import.meta.url);
    const transport = new StdioClientTransport({
      command: Deno.execPath(),
      // Started from another folder on purpose: the config must be found next to main.ts.
      args: ["run", "-A", main.pathname.replace(/^\/([A-Za-z]:)/, "$1")],
      cwd: Deno.env.get("TEMP") ?? Deno.env.get("TMPDIR") ?? "/",
      env: {
        ...Deno.env.toObject(),
        TROME_OS_PORT: String(fake.port),
        TROME_OS_TOKEN: "stdio-token",
      },
      stderr: "pipe",
    });
    const client = new Client({ name: "stdio-test", version: "0" });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      assertEquals(tools.length, ALL_TOOLS.length);
      const res = await client.callTool({
        name: "trome_tabs",
        arguments: { action: "open", url: "https://example.test/" },
      }) as {
        content: Array<{ text: string }>;
      };
      assertStringIncludes(res.content[0].text, "tab-1");
      const req = fake.requests.find((r) => r.path === "/tabs/instances")!;
      assertEquals(req.auth, "Bearer stdio-token");
      assertEquals((req.body as { windowId: string }).windowId, "claude");
      const shot = await client.callTool({
        name: "trome_screenshot",
        arguments: { instanceId: "tab-1" },
      }) as {
        content: Array<{ type: string }>;
      };
      assertEquals(shot.content[0].type, "image");
      assert(client.getInstructions()?.includes("minimized"));
    } finally {
      await client.close();
      await fake.close();
    }
  },
});
