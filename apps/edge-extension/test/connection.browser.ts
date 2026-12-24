import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { chromium } from "playwright";
import { challengeInput, proofSchema } from "@browseriq/security/devices";
import { replySchema } from "@browseriq/security/preview";
import { Registrations } from "../../mcp-server/src/registrations.ts";
import { PreviewRelay } from "../../mcp-server/src/relay.ts";
import { fakeService, pins, signer } from "../../mcp-server/test/service.ts";

test("installed worker signs in, confirms only approved replies and retries offline revocation", { timeout: 45_000 }, async t => {
  const cwd = await mkdtemp(join(tmpdir(), "browseriq-preview-"));
  const dist = join(cwd, "dist-connection");
  const tenant = randomUUID();
  const audience = randomUUID();
  const client = randomUUID();
  const origin = "https://api.invalid";
  const authority = `https://login.microsoftonline.com/${tenant}`;
  const issuer = `${authority}/v2.0`;
  const owner = { tenantId: tenant, objectId: randomUUID(), expiresAt: Date.now() + 600_000 };
  const devices = new Registrations(":memory:", audience);
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  execFileSync(process.execPath, [resolve("apps", "edge-extension", "build-connection.ts")], {
    cwd, env: {
      ...process.env, ENTRA_TENANT_ID: tenant, ENTRA_API_AUDIENCE: audience, EDGE_CLIENT_ID: client,
      API_ORIGIN: origin, WEB_PUBSUB_ENDPOINT: "https://synthetic.webpubsub.azure.com",
      SESSION_SIGNING_PINS: JSON.stringify(pins),
    },
  });
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", args: [
      `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  t.after(async () => {
    await context.close();
    devices.close();
    for (const file of await readdir(dist)) await rm(join(dist, file));
    await rmdir(dist);
    await rmdir(cwd);
  });
  context.setDefaultTimeout(7000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const id = new URL(worker.url()).hostname;
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  assert.deepEqual(manifest.permissions, ["identity"]);
  assert.deepEqual(manifest.host_permissions, ["https://login.microsoftonline.com/*", `${origin}/*`]);
  assert.equal(await worker.evaluate(() => typeof chrome.bookmarks), "undefined");
  await worker.evaluate(() => {
    let first = true;
    Object.defineProperty(chrome.identity, "launchWebAuthFlow", {
      value: async ({ url, interactive }: chrome.identity.WebAuthFlowDetails) => {
        const params = new URL(url).searchParams;
        if (!interactive || params.get("code_challenge_method") !== "S256" ||
            params.get("redirect_uri") !== chrome.identity.getRedirectURL("callback")) throw new Error("Invalid login");
        const state = first ? "wrong" : params.get("state");
        first = false;
        const code = [params.get("nonce"), params.get("code_challenge")].join(".");
        return `${params.get("redirect_uri")}?code=${code}&state=${state}`;
      },
    });
  });
  const tokenRequest = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const outbound = new TransformStream<string, string>();
  const writer = outbound.writable.getWriter();
  const reader = outbound.readable.getReader();
  const { service, issued } = fakeService((_, frame) => { void writer.write(frame); });
  const relay = new PreviewRelay(service, audience, signer);
  let relayAvailable = false;
  let online = false;
  let attempts = 0;
  await context.route("https://**/*", async route => {
    const req = route.request();
    const url = req.url();
    if (url === `${issuer}/.well-known/openid-configuration`) {
      await route.fulfill({ json: {
        issuer, token_endpoint: `${authority}/oauth2/v2.0/token`, jwks_uri: `${authority}/keys`,
      } });
    } else if (url === `${authority}/oauth2/v2.0/token`) {
      const body = req.postData();
      assert.ok(body);
      const params = new URLSearchParams(body);
      const [nonce, challenge] = params.get("code")!.split(".");
      assert.equal(createHash("sha256").update(params.get("code_verifier")!).digest("base64url"), challenge);
      assert.equal(params.has("client_secret"), false);
      tokenRequest.resolve();
      await resume.promise;
      const jwt = await new SignJWT({ nonce }).setProtectedHeader({ alg: "RS256" }).setIssuedAt()
        .setSubject("synthetic").setExpirationTime("5m").setIssuer(issuer).setAudience(client).sign(privateKey);
      await route.fulfill({ json: { access_token: "fixture", token_type: "Bearer", expires_in: 600, id_token: jwt } });
    } else if (url === `${authority}/keys`) {
      await route.fulfill({ json: { keys: [await exportJWK(publicKey)] } });
    } else if (new URL(url).origin === origin) {
      const body = req.postDataJSON();
      assert.equal(req.headers().authorization, "Bearer fixture");
      if (url.endsWith("/devices/challenge")) {
        await route.fulfill({ json: await devices.challenge(owner, challengeInput.parse(body)) });
      } else if (url.endsWith("/devices/register")) {
        await route.fulfill({ json: await devices.authorize(owner, "register", proofSchema.parse(body)) });
      } else if (url.endsWith("/relay/negotiate")) {
        const proof = proofSchema.parse(body);
        const approved = await devices.authorize(owner, "connect", proof);
        assert.deepEqual(approved, (await devices.list(owner))[0]);
        attempts++;
        if (!relayAvailable) await route.fulfill({ status: 503 });
        else {
          assert.ok(typeof approved !== "number" && proof.ephemeral);
          await route.fulfill({ json: await relay.negotiate(owner, approved, proof.ephemeral) });
        }
      } else if (url.endsWith("/devices/revoke")) {
        if (!online) await route.abort();
        else {
          assert.ok(await devices.revoke(owner, body.deviceId));
          relay.revoke(owner, body.deviceId);
          await route.fulfill({ status: 204 });
        }
      } else assert.fail("Unexpected device request");
    } else assert.fail("Unexpected network destination");
  });
  const popup = `chrome-extension://${id}/connection.html`;
  const page = await context.newPage();
  await page.goto(popup);
  await page.locator("#connect").click();
  await page.getByText("Could not connect", { exact: true }).waitFor();
  assert.deepEqual(await devices.list(owner), []);
  await page.locator("#connect").click();
  await tokenRequest.promise;
  await page.close();
  resume.resolve();
  const reopened = await context.newPage();
  await reopened.goto(popup);
  await reopened.getByText("Offline. Trying to reconnect...").waitFor();
  assert.ok(attempts > 0);
  assert.equal((await devices.list(owner)).length, 1);
  const stored = () => worker.evaluate(async () => {
    const request = indexedDB.open("keyval-store");
    return new Promise<string[]>(resolve => {
      request.onsuccess = () => {
        const db = request.result;
        const read = db.transaction("keyval").objectStore("keyval").getAll();
        read.onsuccess = () => {
          resolve(read.result.map(item => item.pending ? "pending" : `${item.key.privateKey.extractable}`));
          db.close();
        };
      };
    });
  });
  assert.deepEqual(await stored(), ["false"]);

  // Page WebSocket interception doesn't cover MV3 workers. Bridge only encrypted frames in the test profile.
  const socket = await worker.evaluateHandle(() => {
    const frames = new TransformStream<string, string>();
    const reader = frames.readable.getReader();
    const writer = frames.writable.getWriter();
    let current: TestSocket;
    class TestSocket {
      static OPEN = 1;
      readyState = 1;
      onopen?: () => void;
      onmessage?: (event: MessageEvent) => void;
      constructor() {
        current = this;
        queueMicrotask(() => this.onopen?.());
      }
      send(frame: string) { void writer.write(frame); }
      close() { this.readyState = 3; }
    }
    Object.defineProperty(globalThis, "WebSocket", { value: TestSocket });
    return {
      read: async () => (await reader.read()).value!,
      deliver: (data: string) => current.onmessage?.(new MessageEvent("message", { data })),
    };
  });
  relayAvailable = true;
  const heartbeat = await socket.evaluate(channel => channel.read());
  const sessionId = issued.at(-1);
  assert.ok(sessionId);
  const deliver = (frame: string) => socket.evaluate((channel, data) => channel.deliver(data), frame);
  const ack = await relay.receive(sessionId, "edge", heartbeat);
  assert.ok(typeof ack === "string");
  await deliver(ack);
  await reopened.getByText("This device is connected", { exact: true }).waitFor();
  await reopened.locator("#hint").waitFor();
  const device = relay.resolve(owner);
  assert.ok(device);
  const request = () => device.request({
    requestId: randomUUID(), expiresAt: Date.now() + 7000,
    operation: { tool: "search_bookmarks", query: "Foundry" },
  }, AbortSignal.timeout(7000));
  const answer = async (action: "deny" | "allow") => {
    const next = await reader.read();
    assert.ok(next.value);
    await deliver(next.value);
    await reopened.getByText('Search for "Foundry" (up to 10 links).').waitFor();
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), "1");
    await reopened.locator(`#${action}`).click();
    const frame = await socket.evaluate(channel => channel.read());
    const receipt = await relay.receive(sessionId, "edge", frame);
    assert.ok(typeof receipt === "string");
    assert.equal(await reopened.locator("#confirmed").textContent(), "");
    return receipt;
  };
  const denied = request();
  await deliver(await answer("deny"));
  assert.equal(replySchema.parse(await denied).result, "denied");
  const approved = request();
  const receipt = await answer("allow");
  const { result } = replySchema.parse(await approved);
  assert.ok(result !== "denied" && result.bookmarks[0]?.url === "https://foundry.example/");
  await deliver(receipt);
  await reopened.getByText("Last request confirmed by BrowserIQ:").waitFor();
  assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), "");
  await reopened.reload();
  await reopened.getByText("Last request confirmed by BrowserIQ:").waitFor();
  assert.equal(await reopened.locator("#operation").textContent(), "");
  await reopened.locator("#disconnect").click();
  await reopened.getByText("Disconnected. Revocation pending").waitFor();
  assert.equal(await reopened.locator("#confirmed").textContent(), "");
  const stopped = attempts;
  assert.deepEqual(await stored(), ["pending"]);
  assert.equal((await devices.list(owner)).length, 1);
  await reopened.reload();
  online = true;
  await reopened.locator("#retry").click();
  await reopened.getByText("This device is disconnected").waitFor();
  assert.deepEqual(await devices.list(owner), []);
  assert.deepEqual(await stored(), []);
  assert.equal(attempts, stopped);
});
