import { writeFile } from "node:fs/promises";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createTools } from "../src/tools.ts";

const deadline = Date.now() + 20_000;
const principal = { tenantId: crypto.randomUUID(), objectId: crypto.randomUUID(), expiresAt: deadline };
const server = createTools(principal, () => {
  throw new Error("Tool discovery must not access a device.");
}, deadline, new AbortController().signal);
const client = new Client({ name: "browseriq-tool-export", version: "0.1.0" });
const [local, remote] = InMemoryTransport.createLinkedPair();

try {
  await server.connect(remote);
  await client.connect(local);
  const { tools, nextCursor } = await client.listTools();
  const expected = new Set(["search_bookmarks", "list_bookmarks", "get_bookmark"]);
  if (nextCursor || tools.some(tool => !expected.delete(tool.name) || !tool.annotations?.readOnlyHint) || expected.size) {
    throw new Error("Expected exactly the three read-only BrowserIQ tools.");
  }
  const file = new URL("../../copilot-plugin/appPackage/toolDescription.json", import.meta.url);
  await writeFile(file, JSON.stringify({ tools }, null, 2) + "\n");
} finally {
  await client.close();
  await server.close();
}
