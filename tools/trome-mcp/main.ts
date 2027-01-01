/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

// Trome MCP server (stdio). Run: deno run -A main.ts
// stdout carries the MCP protocol; logs go to stderr only.

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createTromeServer, VERSION } from "./server.ts";

if (import.meta.main) {
  const server = createTromeServer();
  await server.connect(new StdioServerTransport());
  console.error(`[trome-mcp] ${VERSION} ready on stdio`);
}
