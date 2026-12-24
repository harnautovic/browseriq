import type { IncomingMessage, ServerResponse } from "node:http";
import { challengeInput, deviceRef, proofSchema } from "@browseriq/security/devices";
import { HUB, MAX_FRAME } from "@browseriq/security/preview";
import { errors, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { delegatedVerifier, requestBudget, serviceVerifier, type IdentityConfig } from "./auth.ts";
import type { PreviewRelay } from "./relay.ts";
import type { Registrations } from "./registrations.ts";

export const relayConfig = z.object({
  EDGE_CLIENT_ID: z.guid(),
  EDGE_EXTENSION_ID: z.string().regex(/^[a-p]{32}$/),
  WEB_PUBSUB_ENDPOINT: z.string().regex(/^https:\/\/[a-z0-9-]+\.webpubsub\.azure\.com$/),
  WEB_PUBSUB_TENANT_ID: z.guid(),
  WEB_PUBSUB_AUDIENCE: z.guid(),
  WEB_PUBSUB_PRINCIPAL_ID: z.guid(),
});

export const devicePaths = new Set([
  "/devices/challenge", "/devices/register", "/devices/list", "/devices/revoke", "/relay/negotiate",
]);

export interface RelayRoutes {
  extensionOrigin: string;
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
}

async function readBody(req: IncomingMessage) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json" ||
      req.headers["transfer-encoding"] || Number(req.headers["content-length"]) > 2048) return undefined;
  let body = "";
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (body.length + chunk.length > 2048) return undefined;
    body += chunk.toString("latin1");
  }
  try {
    return JSON.parse(body) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export function createRelayRoutes(
  config: IdentityConfig & z.infer<typeof relayConfig>,
  keys: JWTVerifyGetKey, serviceKeys: JWTVerifyGetKey, relay: PreviewRelay,
  registrations: Registrations,
): RelayRoutes {
  if (config.EDGE_CLIENT_ID === config.PLUGIN_CLIENT_ID) throw new Error("Separate Edge and plugin clients required.");
  const verifyDevice = delegatedVerifier(config, keys, config.EDGE_CLIENT_ID, "Devices.Connect");
  const verifyService = serviceVerifier({
    ENTRA_TENANT_ID: config.WEB_PUBSUB_TENANT_ID,
    ENTRA_API_AUDIENCE: config.WEB_PUBSUB_AUDIENCE,
  }, serviceKeys, config.WEB_PUBSUB_PRINCIPAL_ID);
  const host = new URL(config.WEB_PUBSUB_ENDPOINT).host;
  const allow = requestBudget();

  const extensionOrigin = `chrome-extension://${config.EDGE_EXTENSION_ID}`;
  const handle: RelayRoutes["handle"] = async (req, res) => {
    const headers = req.headers;
    const deviceRequest = devicePaths.has(req.url ?? "");
    if (deviceRequest && headers.origin === extensionOrigin) {
      res.setHeader("Access-Control-Allow-Origin", extensionOrigin);
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
        }).end();
        return;
      }
    }
    if (req.url === "/relay/events" && req.method === "OPTIONS") {
      if (headers["webhook-request-origin"] !== host) res.writeHead(403).end();
      else res.writeHead(200, { "WebHook-Allowed-Origin": host }).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    if (deviceRequest) {
      const principal = await verifyDevice(headers.authorization);
      if (typeof principal === "number") {
        res.writeHead(principal).end();
        return;
      }
      if (!allow(principal)) {
        res.writeHead(429, { "Retry-After": "60" }).end();
        return;
      }
      const body = await readBody(req);
      const send = (result: number | object) => {
        if (typeof result === "number") {
          if (result === 429) res.setHeader("Retry-After", "60");
          res.writeHead(result).end();
        } else res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
      };
      if (principal.expiresAt <= Date.now()) return send(401);
      if (req.url === "/devices/list") {
        return send(z.strictObject({}).safeParse(body).success ? await registrations.list(principal) : 400);
      }
      if (req.url === "/devices/revoke") {
        const parsed = deviceRef.safeParse(body);
        if (!parsed.success) return send(400);
        // Stop current traffic even if the durable revocation is delayed or fails.
        relay.revoke(principal, parsed.data.deviceId);
        if (!await registrations.revoke(principal, parsed.data.deviceId)) return send(403);
        relay.revoke(principal, parsed.data.deviceId);
        return send(204);
      }
      if (req.url === "/devices/challenge") {
        const parsed = challengeInput.safeParse(body);
        return send(parsed.success ? await registrations.challenge(principal, parsed.data) : 400);
      }
      const parsed = proofSchema.safeParse(body);
      if (!parsed.success) return send(400);
      const enrolling = req.url === "/devices/register";
      const device = await registrations.authorize(principal, enrolling ? "register" : "connect", parsed.data);
      if (typeof device === "number" || enrolling) return send(device);
      if (Math.min(principal.expiresAt, device.expiresAt) - Date.now() < 60_000) {
        res.writeHead(401).end();
        return;
      }
      if (!parsed.data.ephemeral) return send(403);
      const lease = await relay.negotiate(principal, device, parsed.data.ephemeral);
      if (lease && !(await registrations.list(principal)).some(item => item.deviceId === device.deviceId)) {
        relay.revoke(principal, device.deviceId);
        return send(403);
      }
      return send(lease ?? 429);
    }
    if (req.url !== "/relay/events" || !(await verifyService(headers.authorization))) {
      res.writeHead(403).end();
      return;
    }
    const session = headers["ce-userid"];
    const connection = headers["ce-connectionid"];
    if (headers["webhook-request-origin"] !== host || headers["ce-hub"] !== HUB ||
        headers["ce-specversion"] !== "1.0" || typeof session !== "string" ||
        typeof connection !== "string" || !connection || connection.length > 256) {
      res.writeHead(400).end();
      return;
    }
    if (headers["ce-type"] === "azure.webpubsub.sys.disconnected" && headers["ce-eventname"] === "disconnected") {
      relay.disconnect(session, connection);
      res.writeHead(204).end();
      return;
    }
    if (headers["ce-type"] !== "azure.webpubsub.user.message" || headers["ce-eventname"] !== "message" ||
        headers["content-type"]?.split(";")[0] !== "text/plain") {
      res.writeHead(400).end();
      return;
    }
    let frame = "";
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      if (frame.length + chunk.length > MAX_FRAME) {
        res.writeHead(413, { Connection: "close" }).end();
        return;
      }
      frame += chunk.toString("latin1");
    }
    try {
      const accepted = await relay.receive(session, connection, frame);
      if (typeof accepted === "string") res.writeHead(200, { "Content-Type": "text/plain" }).end(accepted);
      else res.writeHead(accepted ? 204 : 403).end();
    } catch (error) {
      if (!(error instanceof errors.JOSEError || error instanceof z.ZodError ||
            error instanceof SyntaxError || error instanceof TypeError)) throw error;
      res.writeHead(400).end();
    }
  };
  return { extensionOrigin, handle };
}
