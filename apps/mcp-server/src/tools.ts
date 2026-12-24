import { randomUUID } from "node:crypto";
import { McpServer, type ServerContext, type ToolErrorResult } from "@modelcontextprotocol/server";
import { getInput, listInput, outputSchema, replySchema, searchInput } from "@browseriq/security/preview";
import { DEFAULT_LIMIT, type BookmarkRequest } from "@browseriq/shared";
import type { Principal } from "./auth.ts";
import type { ResolveDevice } from "./device.ts";

const annotations = {
  readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
};

function failure(text: string): ToolErrorResult {
  return { isError: true, content: [{ type: "text", text }] };
}

const offline = "BrowserIQ can't access bookmarks until Edge is connected.";
const timeout = "The bookmark request expired. Please try again.";
const invalid = "BrowserIQ couldn't verify the device response.";

export function createTools(principal: Principal, resolve: ResolveDevice, deadline: number, client: AbortSignal) {
  const server = new McpServer({ name: "browseriq", version: "0.1.0" }, {
    logger: {}, maxToolInputElements: 8,
  });

  async function call(operation: BookmarkRequest, ctx: ServerContext) {
    try {
      const device = resolve(principal, operation.tool === "get_bookmark" ? operation.id : undefined);
      if (!device || device.tenantId !== principal.tenantId || device.objectId !== principal.objectId ||
          device.disconnected.aborted) return failure(offline);
      const expiresAt = Math.min(deadline, principal.expiresAt, device.expiresAt);
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) return failure(timeout);
      const signal = AbortSignal.any([
        client, ctx.mcpReq.signal, device.disconnected, AbortSignal.timeout(remaining),
      ]);
      signal.throwIfAborted();
      const requestId = randomUUID();
      // Bound the wait even if a device adapter does not honor cancellation.
      const cancelled = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      const reply = await Promise.race([
        device.request({ requestId, operation, expiresAt }, signal), cancelled,
      ]).catch(error => {
        if (signal.aborted) return undefined;
        throw error;
      });
      if (device.disconnected.aborted) return failure(offline);
      if (signal.aborted || Date.now() >= expiresAt) return failure(timeout);
      const parsed = replySchema.safeParse(reply);
      if (!parsed.success || parsed.data.requestId !== requestId ||
          parsed.data.deviceId !== device.deviceId || parsed.data.sessionId !== device.sessionId) {
        return failure(invalid);
      }
      const { result } = parsed.data;
      if (result === "denied") return failure("Bookmark access was declined in Edge.");
      if (operation.tool === "get_bookmark") {
        if (result.truncated || result.bookmarks.length > 1 ||
            result.bookmarks.some(item => item.id !== operation.id)) return failure(invalid);
      } else if (result.bookmarks.length > (operation.limit ?? DEFAULT_LIMIT)) return failure(invalid);
      const text = JSON.stringify(result);
      if (Buffer.byteLength(text) > 32 * 1024) return failure("Too many bookmark details. Request fewer results.");
      return { structuredContent: result, content: [{ type: "text" as const, text }] };
    } catch {
      // Never return device exception messages: they may contain the query or a URL.
      return failure("BrowserIQ couldn't complete the bookmark request.");
    }
  }

  server.registerTool("search_bookmarks", {
    description: "Only when explicitly asked to search saved Edge favorites or bookmarks. Never for general web searches.",
    annotations, inputSchema: searchInput, outputSchema,
  }, ({ query, limit }, ctx) => call({ tool: "search_bookmarks", query, limit }, ctx));
  server.registerTool("list_bookmarks", {
    description: "Only when explicitly asked to list saved Edge favorites or bookmarks. Returns a bounded list.",
    annotations, inputSchema: listInput, outputSchema,
  }, ({ limit }, ctx) => call({ tool: "list_bookmarks", limit }, ctx));
  server.registerTool("get_bookmark", {
    description: "Only when explicitly asked for one previously returned Edge bookmark. Does not visit the URL.",
    annotations, inputSchema: getInput, outputSchema,
  }, ({ id }, ctx) => call({ tool: "get_bookmark", id }, ctx));
  return server;
}
