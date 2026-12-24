import type { IncomingMessage, ServerResponse } from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { JWTVerifyGetKey } from "jose";
import { delegatedVerifier, issuer, READ_SCOPE, requestBudget, type IdentityConfig } from "./auth.ts";
import type { ResolveDevice } from "./device.ts";
import { createTools } from "./tools.ts";
import { devicePaths, type RelayRoutes } from "./relay-http.ts";

const maxRequestBodySize = 64 * 1024;
const metadataPath = "/.well-known/oauth-protected-resource/mcp";
const diagnostic = () => console.error("BrowserIQ: MCP request failed.");

export function createEndpoint(
  config: IdentityConfig & { HOSTING_MODE?: "loopback" | "container-apps" }, keys: JWTVerifyGetKey,
  resolve: ResolveDevice, origin: URL,
  relay?: RelayRoutes,
) {
  const verify = delegatedVerifier(config, keys, config.PLUGIN_CLIENT_ID, READ_SCOPE);
  const allow = requestBudget();
  const scope = `api://${config.ENTRA_API_AUDIENCE}/${READ_SCOPE}`;
  const challenge = `Bearer resource_metadata="${origin.origin}${metadataPath}", scope="${scope}"`;
  const metadata = JSON.stringify({
    resource: `${origin.origin}/mcp`,
    authorization_servers: [issuer(config)],
    scopes_supported: [scope],
    bearer_methods_supported: ["header"],
  });

  return async (req: IncomingMessage, res: ServerResponse) => {
    const deadline = Date.now() + 20_000;
    res.setHeader("Cache-Control", "no-store");
    const deviceRequest = relay && devicePaths.has(req.url ?? "");
    if ((config.HOSTING_MODE === "container-apps" && req.headers["x-forwarded-proto"] !== "https") ||
        req.headers.host !== origin.host ||
        (req.headers.origin !== undefined && req.headers.origin !== origin.origin &&
         !(deviceRequest && req.headers.origin === relay.extensionOrigin))) {
      res.writeHead(403).end();
      return;
    }
    if (req.url === metadataPath && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(metadata);
      return;
    }
    if (relay && (deviceRequest || req.url === "/relay/events")) {
      try {
        await relay.handle(req, res);
      } catch {
        console.error("BrowserIQ: relay request failed.");
        if (!res.headersSent) res.writeHead(503).end();
        else if (!res.writableEnded) res.destroy();
      }
      return;
    }
    if (req.url !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    try {
      const principal = await verify(req.headers.authorization);
      if (typeof principal === "number") {
        const reason = principal === 403 ? ', error="insufficient_scope"' : "";
        res.writeHead(principal, { "WWW-Authenticate": challenge + reason }).end();
        return;
      }
      if (!allow(principal)) {
        res.writeHead(429, { "Retry-After": "60" }).end();
        return;
      }
      if (res.destroyed) return;
      const disconnected = new AbortController();
      res.once("close", () => disconnected.abort());
      const handler = createMcpHandler(
        () => createTools(principal, resolve, deadline, disconnected.signal),
        { responseMode: "json", maxRequestBodySize, maxSubscriptions: 0, logger: {}, onerror: diagnostic },
      );
      try {
        const serve = toNodeHandler({
          async fetch(request) {
            request.headers.delete("authorization");
            const response = await handler.fetch(request);
            // The legacy SSE transport sets its own cache policy after Node's headers.
            response.headers.set("Cache-Control", "no-store, no-transform");
            return response;
          },
        }, { maxRequestBodySize, onerror: diagnostic });
        await serve({
          method: req.method, url: req.url, headers: req.headers,
          [Symbol.asyncIterator]: req[Symbol.asyncIterator].bind(req),
        }, res);
      } finally {
        await handler.close();
      }
    } catch {
      diagnostic();
      if (!res.headersSent) res.writeHead(503).end();
      else if (!res.writableEnded) res.destroy();
    }
  };
}
