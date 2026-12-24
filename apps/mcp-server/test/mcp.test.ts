import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, get } from "node:http";
import test, { type TestContext } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { z } from "zod";
import { HUB, requestSchema } from "@browseriq/security/preview";
import { acceptLease, ephemeralKey, open, seal } from "@browseriq/security/session";
import { challengeResponse, generateDeviceKey, registration, signChallenge } from "@browseriq/security/devices";
import { Registrations } from "../src/registrations.ts";
import { issuer } from "../src/auth.ts";
import { serverConfig } from "../src/config.ts";
import { syntheticDevice, type ResolveDevice } from "../src/device.ts";
import { createEndpoint } from "../src/http.ts";
import { PreviewRelay } from "../src/relay.ts";
import { createRelayRoutes, type RelayRoutes } from "../src/relay-http.ts";
import { fakeService, pins, relayHost, signer } from "./service.ts";

const config = {
  ENTRA_TENANT_ID: randomUUID(),
  ENTRA_API_AUDIENCE: randomUUID(),
  PLUGIN_CLIENT_ID: randomUUID(),
};
const owner = randomUUID();
const { privateKey, publicKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });

async function token(overrides = {}, key = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    ver: "2.0", iss: issuer(config), tid: config.ENTRA_TENANT_ID, oid: owner,
    aud: config.ENTRA_API_AUDIENCE, azp: config.PLUGIN_CLIENT_ID, scp: "Bookmarks.Read",
    iat: now, nbf: now, exp: now + 300, ...overrides,
  }).setProtectedHeader({ alg: "RS256" }).sign(key);
}

async function endpoint(t: TestContext, resolve = syntheticDevice(config.ENTRA_TENANT_ID, owner), relay?: RelayRoutes) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = new URL(`http://127.0.0.1:${address.port}/mcp`);
  server.on("request", createEndpoint(config, keys, resolve, url, relay));
  return url;
}

test("hosted preview pins an HTTPS origin, requires managed storage and rejects insecure ingress", async t => {
  const local = { ...config, SYNTHETIC_OWNER_ID: owner, TLS_CERT_FILE: "test.crt", TLS_KEY_FILE: "test.key" };
  assert.equal(serverConfig(local).HOSTING_MODE, "loopback");
  assert.throws(() => serverConfig({ ...local, HOSTING_MODE: "container-apps" }));
  const env = {
    ...config, HOSTING_MODE: "container-apps", DEVICE_MODE: "relay-preview",
    CONTAINER_APP_PORT: "8080", CONTAINER_APP_REVISION: "test--1",
    API_ORIGIN: "https://preview.example.invalid", DEVICE_TABLE_ACCOUNT: "testdevices",
    EDGE_CLIENT_ID: randomUUID(), EDGE_EXTENSION_ID: "a".repeat(32),
    WEB_PUBSUB_ENDPOINT: `https://${relayHost}`, WEB_PUBSUB_PRINCIPAL_ID: randomUUID(),
    WEB_PUBSUB_TENANT_ID: randomUUID(), WEB_PUBSUB_AUDIENCE: randomUUID(),
    SESSION_SIGNING_KEY_ID: `https://example.vault.azure.net/keys/preview/${signer.version}`,
  };
  for (const API_ORIGIN of ["http://example.org", "https://127.0.0.1", "https://example.org/mcp", "https://x@y.example"]) {
    assert.throws(() => serverConfig({ ...env, API_ORIGIN }));
  }
  assert.throws(() => serverConfig({ ...env, DEVICE_DB_FILE: "dev.sqlite" }));
  assert.throws(() => serverConfig({ ...env, DEVICE_TABLE_ACCOUNT: "" }));
  const origin = new URL(env.API_ORIGIN);
  const server = createServer(createEndpoint(serverConfig(env), keys, () => undefined, origin));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const read = async (headers: Record<string, string>) => {
    const req = get(`http://127.0.0.1:${address.port}/.well-known/oauth-protected-resource/mcp`, {
      headers: { host: origin.host, ...headers },
    });
    const [response] = await once(req, "response");
    let body = "";
    for await (const chunk of response) body += chunk;
    return { status: response.statusCode, body };
  };
  assert.equal((await read({})).status, 403);
  assert.equal((await read({ "x-forwarded-proto": "http" })).status, 403);
  assert.equal((await read({ host: "other.invalid", "x-forwarded-proto": "https" })).status, 403);
  const metadata = await read({ "x-forwarded-proto": "https", "x-forwarded-host": "other.invalid" });
  assert.equal(metadata.status, 200);
  assert.equal(JSON.parse(metadata.body).resource, `${origin.origin}/mcp`);
});

test("separate device and managed identities gate encrypted Web PubSub dispatch", { timeout: 8000 }, async t => {
  const sent = Promise.withResolvers<string>();
  const { service, issued } = fakeService((connection, frame) => {
    assert.equal(connection, "edge-1");
    sent.resolve(frame);
  });
  const relay = new PreviewRelay(service, config.ENTRA_API_AUDIENCE, signer);
  const settings = {
    ...config, EDGE_CLIENT_ID: randomUUID(), EDGE_EXTENSION_ID: "a".repeat(32),
    WEB_PUBSUB_ENDPOINT: `https://${relayHost}`,
    WEB_PUBSUB_PRINCIPAL_ID: randomUUID(), WEB_PUBSUB_TENANT_ID: randomUUID(),
    WEB_PUBSUB_AUDIENCE: randomUUID(),
  };
  const registry = new Registrations(":memory:", config.ENTRA_API_AUDIENCE);
  t.after(() => registry.close());
  const url = await endpoint(t, relay.resolve, createRelayRoutes(settings, keys, keys, relay, registry));
  const client = await connect(t, url);
  const negotiate = (bearer: string) => fetch(new URL("/relay/negotiate", url), {
    method: "POST", headers: { authorization: `Bearer ${bearer}` },
  });
  const plugin = await token();
  assert.equal((await negotiate(plugin)).status, 401);
  assert.equal((await negotiate(await token({ azp: settings.EDGE_CLIENT_ID }))).status, 403);
  assert.equal(issued.length, 0);
  const edge = await token({ scp: "Devices.Connect", azp: settings.EDGE_CLIENT_ID });
  assert.equal((await post(url, edge, "{}")).status, 401);
  assert.equal((await negotiate(edge)).status, 400);
  const origin = `chrome-extension://${settings.EDGE_EXTENSION_ID}`;
  const devicePost = (path: string, input: object, bearer = edge, from = origin) => fetch(new URL(path, url), {
    method: "POST", body: JSON.stringify(input),
    headers: { origin: from, authorization: `Bearer ${bearer}`, "content-type": "application/json" },
  });
  assert.equal((await devicePost("/mcp", {}, plugin)).status, 403);
  assert.equal((await devicePost("/relay/events", {})).status, 403);
  assert.equal((await devicePost("/devices/list", {}, edge, `chrome-extension://${"b".repeat(32)}`)).status, 403);
  const optionsResponse = await fetch(new URL("/devices/challenge", url), { method: "OPTIONS", headers: { origin } });
  assert.equal(optionsResponse.headers.get("access-control-allow-origin"), origin);
  const key = await generateDeviceKey();
  const ephemeral = await ephemeralKey();
  const prove = async (action: "register" | "connect", input: object) => {
    const res = await devicePost("/devices/challenge", { action, ...input });
    const { challenge } = challengeResponse.parse(await res.json());
    return signChallenge(key.privateKey, challenge, config.ENTRA_API_AUDIENCE,
      action === "register" ? "register" : { ephemeral: ephemeral.publicKey });
  };
  const enrollment = await prove("register", { publicKey: key.publicKey });
  const registered = registration.parse(await (await devicePost("/devices/register", enrollment)).json());
  assert.equal((await devicePost("/devices/register", enrollment)).status, 403);
  const ref = { deviceId: registered.deviceId };
  const other = await token({ oid: randomUUID(), scp: "Devices.Connect", azp: settings.EDGE_CLIENT_ID });
  assert.deepEqual(await (await devicePost("/devices/list", {}, other)).json(), []);
  assert.equal((await devicePost("/devices/revoke", ref, other)).status, 403);
  const proof = await prove("connect", ref);
  assert.equal((await devicePost("/relay/negotiate", proof, other)).status, 403);
  const response = await devicePost("/relay/negotiate", proof);
  assert.equal((await devicePost("/relay/negotiate", proof)).status, 403);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const lease = await acceptLease(await response.json(), config.ENTRA_API_AUDIENCE, registered, ephemeral, pins);
  const { sessionId, deviceId } = lease;
  assert.equal(deviceId, registered.deviceId);
  assert.deepEqual(issued, [sessionId]);
  assert.notEqual(sessionId, owner);
  const search = { name: "search_bookmarks", arguments: { query: "private-keyword" } };
  assert.equal((await client.callTool(search)).isError, true);

  const serviceClaims = {
    tid: settings.WEB_PUBSUB_TENANT_ID, oid: settings.WEB_PUBSUB_PRINCIPAL_ID,
    azp: randomUUID(), aud: settings.WEB_PUBSUB_AUDIENCE, scp: undefined, idtyp: "app",
    iss: `https://login.microsoftonline.com/${settings.WEB_PUBSUB_TENANT_ID}/v2.0`,
  };
  const upstream = await token(serviceClaims);
  const events = new URL("/relay/events", url);
  const options = await fetch(events, { method: "OPTIONS", headers: { "WebHook-Request-Origin": relayHost } });
  assert.equal(options.headers.get("webhook-allowed-origin"), relayHost);
  const deliver = (body: string, bearer = upstream, headers = {}) => fetch(events, {
    method: "POST", body, headers: {
      authorization: `Bearer ${bearer}`, "webhook-request-origin": relayHost, "ce-specversion": "1.0",
      "ce-hub": HUB, "ce-userid": sessionId, "ce-connectionid": "edge-1", "ce-eventname": "message",
      "ce-type": "azure.webpubsub.user.message", "content-type": "text/plain", ...headers,
    },
  });
  const heartbeat = await seal(lease.responseKey, { sessionId, deviceId, heartbeat: 0 });
  assert.equal((await deliver(heartbeat, plugin)).status, 403);
  assert.equal((await deliver(heartbeat, await token({ ...serviceClaims, oid: randomUUID() }))).status, 403);
  assert.equal((await deliver(heartbeat, upstream, { "ce-hub": "other" })).status, 400);
  assert.equal((await deliver("plain text")).status, 400);
  assert.equal((await deliver(heartbeat)).status, 200);
  assert.equal((await deliver(heartbeat, upstream, { "ce-connectionid": "edge-2" })).status, 403);
  const result = client.callTool(search);
  const frame = await sent.promise;
  assert.ok(!frame.includes("private-keyword"));
  const request = requestSchema.parse(await open(lease.requestKey, frame));
  assert.deepEqual(request.operation, { tool: search.name, ...search.arguments, limit: 10 });
  const match = { bookmarks: [{ id: randomUUID(), title: "Example", url: "https://docs.example/" }], truncated: false };
  const reply = await seal(lease.responseKey, {
    sessionId, deviceId, requestId: request.requestId, expiresAt: request.expiresAt, result: match,
  });
  assert.ok(!reply.includes("docs.example"));
  assert.equal((await deliver(reply, upstream, { "ce-connectionid": "edge-2" })).status, 403);
  const receipt = await deliver(reply);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.headers.get("content-type"), "text/plain");
  assert.deepEqual(await open(lease.requestKey, await receipt.text()), {
    sessionId, deviceId, requestId: request.requestId, expiresAt: request.expiresAt, received: true,
  });
  assert.deepEqual((await result).structuredContent, match);
  assert.equal((await deliver(reply)).status, 204);
  const renewal = await prove("connect", ref);
  const otherSession = await token({ scp: "Devices.Connect", azp: settings.EDGE_CLIENT_ID, jti: randomUUID() });
  assert.equal((await devicePost("/devices/revoke", ref, otherSession)).status, 204);
  assert.equal((await devicePost("/relay/negotiate", renewal)).status, 403);
  assert.equal((await devicePost("/devices/challenge", { action: "connect", ...ref })).status, 403);
  assert.equal((await deliver(heartbeat)).status, 403);
  assert.equal((await deliver("", upstream, {
    "ce-eventname": "disconnected", "ce-type": "azure.webpubsub.sys.disconnected",
  })).status, 204);
  assert.equal((await client.callTool(search)).isError, true);
  assert.equal((await deliver(heartbeat)).status, 403);
});

async function connect(t: TestContext, url: URL, oid = owner) {
  const bearer = await token({ oid });
  const client = new Client({ name: "browseriq-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url, {
    authProvider: { token: async () => bearer },
  }));
  t.after(() => client.close());
  return client;
}

function post(url: URL, bearer: string, body: string, signal?: AbortSignal) {
  return fetch(url, {
    method: "POST", body, signal: signal ?? null,
    headers: {
      authorization: `Bearer ${bearer}`, "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
  });
}

test("standalone OAuth connector advertises exactly the authenticated MCP tool catalog", async t => {
  const assets = new URL("../../copilot-plugin/appPackage/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("manifest.json", assets), "utf8"));
  assert.equal(manifest.copilotAgents, undefined);
  assert.equal(manifest.agentConnectors.length, 1);
  const { remoteMcpServer } = manifest.agentConnectors[0].toolSource;
  assert.deepEqual(remoteMcpServer.authorization, {
    type: "OAuthPluginVault", referenceId: "REPLACE_WITH_OAUTH_VAULT_REFERENCE",
  });
  assert.equal(remoteMcpServer.mcpServerUrl, "https://browseriq.example.invalid/mcp");
  assert.equal(remoteMcpServer.mcpToolDescription.file, "toolDescription.json");
  const catalog = JSON.parse(await readFile(new URL(remoteMcpServer.mcpToolDescription.file, assets), "utf8"));
  const client = await connect(t, await endpoint(t));
  const { tools, nextCursor } = await client.listTools();
  assert.equal(nextCursor, undefined);
  assert.deepEqual(catalog, { tools }, "Regenerate the static catalog with npm run plugin:tools");
});

test("authenticated SDK discovery, ranked search, bounded list and session-scoped get", async t => {
  const url = await endpoint(t);
  const client = await connect(t, url);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), ["get_bookmark", "list_bookmarks", "search_bookmarks"]);
  for (const tool of tools) {
    assert.equal(tool.annotations?.readOnlyHint, true);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.outputSchema);
  }
  const result = await client.callTool({ name: "search_bookmarks", arguments: { query: "foundry" } });
  const data = z.strictObject({
    bookmarks: z.array(z.strictObject({ id: z.uuidv4(), title: z.string(), url: z.url() })),
    truncated: z.boolean(),
  }).parse(result.structuredContent);
  const id = data.bookmarks[0]?.id;
  assert.ok(id);
  assert.deepEqual(data, {
    bookmarks: [{ id, title: "Foundry documentation", url: "https://foundry.example/" }],
    truncated: false,
  });
  assert.deepEqual(result.content, [{ type: "text", text: JSON.stringify(data) }]);
  const get = { name: "get_bookmark", arguments: { id } };
  assert.deepEqual((await client.callTool(get)).structuredContent, data);
  const list = await client.callTool({ name: "list_bookmarks", arguments: { limit: 1 } });
  assert.deepEqual(list.structuredContent, { ...data, truncated: true });
  const other = await connect(t, url, randomUUID());
  const denied = await other.callTool(get);
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied.content), /until Edge is connected/);
  assert.equal(denied.structuredContent, undefined);
  const newSession = await connect(t, await endpoint(t));
  assert.deepEqual((await newSession.callTool(get)).structuredContent, { bookmarks: [], truncated: false });
});

test("authentication, origin and body limits apply before device selection", async t => {
  let lookups = 0;
  const url = await endpoint(t, () => { lookups++; return undefined; });
  const request = JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_bookmarks", arguments: {} },
  });
  const anonymous = await fetch(url, { method: "POST", body: request });
  assert.equal(anonymous.status, 401);
  const metadata = new URL("/.well-known/oauth-protected-resource/mcp", url);
  assert.ok(anonymous.headers.get("www-authenticate")?.includes(metadata.href));
  assert.equal((await (await fetch(metadata)).json()).resource, url.href);
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url, { method: "POST", headers: { origin: "https://other.example" } })).status, 403);
  for (const claims of [
    { tid: randomUUID() }, { iss: "https://other.example" }, { exp: 1 }, { nbf: 4_000_000_000 },
    { aud: randomUUID() }, { azp: randomUUID() }, { oid: undefined }, { ver: "1.0" },
    { idtyp: "app" }, { scp: undefined }, { exp: undefined }, { iat: 4_000_000_000 },
  ]) {
    assert.equal((await post(url, await token(claims), request)).status, 401);
  }
  const untrusted = await generateKeyPair("RS256");
  assert.equal((await post(url, await token({}, untrusted.privateKey), request)).status, 401);
  assert.equal((await post(url, await token({ scp: "Other.Read" }), request)).status, 403);
  assert.equal((await post(url, await token(), " ".repeat(65537))).status, 413);
  assert.equal(lookups, 0);
});

test("rejects invalid tool inputs without invoking a device", async t => {
  let lookups = 0;
  const client = await connect(t, await endpoint(t, () => { lookups++; return undefined; }));
  for (const input of [
    { name: "search_bookmarks", arguments: { query: " " } },
    { name: "search_bookmarks", arguments: { query: "q".repeat(201) } },
    { name: "search_bookmarks", arguments: { query: "docs", userId: owner } },
    { name: "list_bookmarks", arguments: { limit: 26 } },
    { name: "get_bookmark", arguments: { id: "123" } },
  ]) {
    const result = await client.callTool(input);
    assert.equal(result.isError, true);
  }
  assert.equal(lookups, 0);
});

test("rejects mismatched, over-limit and invalid results; redacts adapter errors", async t => {
  const logs = ["log", "info", "warn", "error", "debug"] as const;
  const sinks = logs.map(level => t.mock.method(console, level, () => {}));
  const resolve = syntheticDevice(config.ENTRA_TENANT_ID, owner);
  const secret = "private-query.example";
  const item = { id: randomUUID(), title: secret, url: `https://${secret}/` };
  const cases = [
    { requestId: randomUUID() }, { deviceId: randomUUID() }, { sessionId: randomUUID() },
    { result: { bookmarks: [item, item], truncated: true } },
    { result: { bookmarks: [{ ...item, url: "file:///private" }], truncated: false } },
    { result: "denied" },
  ];
  const device: ResolveDevice = principal => {
    const session = resolve(principal);
    assert.ok(session);
    return {
      ...session,
      async request({ requestId }) {
        const change = cases.shift();
        if (!change) throw new Error(secret);
        return {
          sessionId: session.sessionId, deviceId: session.deviceId, requestId,
          result: { bookmarks: [item], truncated: false }, ...change,
        };
      },
    };
  };
  const client = await connect(t, await endpoint(t, device));
  const count = cases.length + 1;
  for (let i = 0; i < count; i++) {
    const result = await client.callTool({ name: "search_bookmarks", arguments: { query: secret, limit: 1 } });
    assert.equal(result.isError, true);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
  assert.equal(cases.length, 0);
  for (const sink of sinks) assert.equal(JSON.stringify(sink.mock.calls).includes(secret), false);
});

test("stateless initialization and per-principal request budgets", async t => {
  const url = await endpoint(t);
  const bearer = await token();
  const init = await post(url, bearer, JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "local", version: "1" } },
  }));
  assert.equal(init.status, 200);
  assert.equal(init.headers.has("mcp-session-id"), false);
  assert.match(init.headers.get("cache-control") ?? "", /\bno-store\b/);
  assert.match(await init.text(), /"protocolVersion":"2025-11-25"/);
  const ping = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" });
  for (let i = 1; i < 60; i++) {
    const res = await post(url, bearer, ping);
    assert.equal(res.status, 200);
    await res.text();
  }
  assert.equal((await post(url, bearer, ping)).status, 429);
  assert.equal((await post(url, await token({ oid: randomUUID() }), ping)).status, 200);
});

test("device deadline and client disconnect abort pending operations", { timeout: 5000 }, async t => {
  const resolve = syntheticDevice(config.ENTRA_TENANT_ID, owner);
  const started = Promise.withResolvers<AbortSignal>();
  const url = await endpoint(t, principal => {
    const session = resolve(principal);
    assert.ok(session);
    return {
      ...session, expiresAt: Date.now() + 80,
      request(_input, signal) {
        started.resolve(signal);
        return new Promise(() => {});
      },
    };
  });
  const client = await connect(t, url);
  const result = await client.callTool({ name: "list_bookmarks", arguments: {} });
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result.content), /expired/);
  assert.equal((await started.promise).aborted, true);

  const pending = Promise.withResolvers<AbortSignal>();
  const active = await endpoint(t, principal => {
    const session = resolve(principal);
    assert.ok(session);
    return {
      ...session, request(_input, signal) {
        pending.resolve(signal);
        return new Promise(() => {});
      },
    };
  });
  const abort = new AbortController();
  const http = post(active, await token(), JSON.stringify({
    jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_bookmarks", arguments: {} },
  }), abort.signal);
  const signal = await pending.promise;
  const cancelled = once(signal, "abort");
  abort.abort();
  await assert.rejects(http, { name: "AbortError" });
  await cancelled;
});
