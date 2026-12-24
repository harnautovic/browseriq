import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { chromium, type WebSocketRoute } from "playwright";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { outputSchema } from "@browseriq/security/preview";
import { challengeInput, proofSchema } from "@browseriq/security/devices";
import { Registrations } from "../src/registrations.ts";
import { PreviewRelay } from "../src/relay.ts";
import { createTools } from "../src/tools.ts";
import { fakeService, pins, relayHost, signer } from "./service.ts";

test("browser requires one decision per encrypted request and renegotiates after disconnect", { timeout: 30_000 }, async t => {
  const owner = { tenantId: randomUUID(), objectId: randomUUID(), expiresAt: Date.now() + 600_000 };
  const sockets = new Map<string, WebSocketRoute>();
  const frames: string[] = [];
  const { service, issued } = fakeService((connection, frame) => {
    const socket = sockets.get(connection);
    assert.ok(socket);
    frames.push(frame);
    socket.send(frame);
    socket.send(frame);
  });
  const audience = randomUUID();
  const relay = new PreviewRelay(service, audience, signer);
  const devices = new Registrations(":memory:", audience);
  t.after(() => devices.close());
  const browser = await chromium.launch({ channel: "chromium" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const html = await readFile(join(import.meta.dirname, "..", "..", "edge-extension", "src", "connection.html"), "utf8");
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const request = route.request();
    if (request.url() === "https://preview.invalid/") {
      await route.fulfill({ contentType: "text/html", body: html });
    } else if (request.method() === "GET") {
      await route.fulfill({ status: 204 });
    } else if (new URL(request.url()).origin === "https://preview.invalid") {
      assert.equal(request.method(), "POST");
      assert.equal(request.headers().authorization, "Bearer synthetic");
      const body = request.postDataJSON();
      const path = new URL(request.url()).pathname;
      if (path === "/devices/challenge") {
        await route.fulfill({ json: await devices.challenge(owner, challengeInput.parse(body)) });
      } else {
        const action = path === "/devices/register" ? "register" : "connect";
        const proof = proofSchema.parse(body);
        const device = await devices.authorize(owner, action, proof);
        assert.ok(typeof device !== "number");
        if (action === "connect") {
          assert.ok(proof.ephemeral);
          await route.fulfill({ json: await relay.negotiate(owner, device, proof.ephemeral) });
        } else await route.fulfill({ json: device });
      }
    } else await route.abort();
  });
  await page.routeWebSocket(`wss://${relayHost}/**`, socket => {
    const sessionId = issued.at(-1);
    assert.ok(sessionId);
    const connection = `socket-${issued.length}`;
    sockets.set(connection, socket);
    socket.onMessage(async data => {
      assert.equal(typeof data, "string");
      frames.push(String(data));
      const ack = await relay.receive(sessionId, connection, String(data));
      if (typeof ack === "string") socket.send(ack);
    });
  });
  await page.goto("https://preview.invalid/");
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { runPreview } from "./apps/edge-extension/src/relay-preview.ts";
        import { deviceApi } from "./apps/edge-extension/src/device-api.ts";
        import { approvalGate } from "./apps/edge-extension/src/approval.ts";
        import { renderApproval } from "./apps/edge-extension/src/render-approval.ts";
        import { generateDeviceKey } from "@browseriq/security/devices";
        const controller = new AbortController();
        window.stopPreview = () => controller.abort();
        let count = 0;
        let confirmations = 0;
        const api = deviceApi(location.origin, "${audience}", "synthetic", ${JSON.stringify(pins)});
        const approvals = approvalGate(prompt => {
          renderApproval(prompt, (id, action) => approvals.decide(id, action === "allow"));
        });
        (async () => {
          const key = await generateDeviceKey();
          const device = await api.register(key);
          runPreview(() => api.negotiate(key.privateKey, device, controller.signal), controller.signal, state => {
            if (state === "connected") count++;
            document.title = state + count;
          }, approvals.ask, () => {
            document.querySelector("#confirmed").textContent = "Confirmed: " + ++confirmations;
          });
        })();
      `,
    },
    bundle: true, platform: "browser", write: false,
  });
  const script = bundle.outputFiles[0];
  assert.ok(script);
  await page.addScriptTag({ content: script.text });
  await page.waitForFunction(() => document.title === "connected1");
  const first = relay.resolve(owner);
  assert.ok(first);
  const server = createTools(owner, relay.resolve, Date.now() + 20_000, new AbortController().signal);
  const client = new Client({ name: "browseriq-browser-test", version: "1" });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(remote);
  await client.connect(local);
  const pending = client.callTool({ name: "search_bookmarks", arguments: { query: "Foundry" } });
  await page.getByText('Search for "Foundry" (up to 10 links).').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "deny");
  assert.equal(frames.length, 2);
  await page.getByRole("button", { name: "Allow once" }).click();
  const result = outputSchema.parse((await pending).structuredContent);
  const match = result.bookmarks[0];
  assert.equal(match?.url, "https://foundry.example/");
  await page.getByText("Confirmed: 1", { exact: true }).waitFor();
  assert.ok(frames.every(frame => !/Foundry|foundry\.example|search_bookmarks|bookmarks/.test(frame)));
  assert.equal(frames.length, 3);
  const list = () => client.callTool({ name: "list_bookmarks", arguments: { limit: 3 } });
  const denied = list();
  await page.getByText("List up to 3 links.").waitFor();
  await page.getByRole("button", { name: "Decline" }).click();
  assert.deepEqual((await denied).content, [{ type: "text", text: "Bookmark access was declined in Edge." }]);
  const lookup = client.callTool({ name: "get_bookmark", arguments: { id: match.id } });
  await page.getByText(`Return the previously selected link (${match.id}).`).waitFor();
  assert.equal(await page.locator("#confirmed").textContent(), "Confirmed: 1");
  await page.getByRole("button", { name: "Allow once" }).click();
  assert.deepEqual((await lookup).structuredContent, result);
  await page.getByText("Confirmed: 2", { exact: true }).waitFor();
  const abandoned = list();
  await page.getByText("List up to 3 links.").waitFor();
  relay.disconnect(first.sessionId, "socket-1");
  assert.deepEqual((await abandoned).content, [{ type: "text", text: "BrowserIQ can't access bookmarks until Edge is connected." }]);
  await sockets.get("socket-1")?.close();
  await page.waitForFunction(() => document.title === "connected2");
  assert.equal(await page.locator("#approval").isVisible(), false);
  assert.notEqual(issued[0], issued[1]);
  assert.equal(relay.resolve(owner)?.deviceId, first.deviceId);
  assert.equal(relay.resolve(owner)?.sessionId, issued[1]);
  const stale = await client.callTool({ name: "get_bookmark", arguments: { id: match.id } });
  assert.equal(stale.isError, true);
  assert.equal(stale.structuredContent, undefined);
  assert.equal(await page.locator("#approval").isVisible(), false);
  await page.evaluate("window.stopPreview()");
  await page.waitForFunction(() => document.title === "stopped2");
  assert.deepEqual(errors, []);
});
