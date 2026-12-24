import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { decodeProtectedHeader } from "jose";
import { HUB } from "@browseriq/security/preview";
import { FRAME_LIMIT, acceptLease, ephemeralKey, issueLease, open, seal } from "@browseriq/security/session";
import { pins, relayHost, signer } from "./service.ts";

async function establish() {
  const client = await ephemeralKey();
  const audience = randomUUID();
  const device = { deviceId: randomUUID(), expiresAt: Date.now() + 120_000 };
  const grant = {
    ...device, sessionId: randomUUID(), url: `wss://${relayHost}/client/hubs/${HUB}?access_token=synthetic`,
  };
  const { wire, traffic } = await issueLease(grant, audience, randomUUID(), client.publicKey, signer);
  const edge = await acceptLease(wire, audience, device, client, pins);
  return { client, audience, device, wire, traffic, edge };
}

test("signed negotiation rejects substituted keys, altered grants, wrong audiences and expired pins", async () => {
  const { client, audience, device, wire, edge } = await establish();
  const [, body] = wire.lease.split(".");
  const payload = JSON.parse(Buffer.from(body!, "base64url").toString());
  assert.deepEqual(Object.keys(payload).sort(), [
    "audience", "client", "deviceId", "enc", "expiresAt", "owner", "protocol", "server", "sessionId", "url", "version",
  ]);
  assert.equal(edge.requestKey.key.extractable, false);
  const altered = Buffer.from(JSON.stringify({ ...payload, sessionId: randomUUID() })).toString("base64url");
  await assert.rejects(acceptLease({ lease: wire.lease.replace(body!, altered) }, audience, device, client, pins));
  await assert.rejects(acceptLease(wire, audience, device, await ephemeralKey(), pins));
  await assert.rejects(acceptLease(wire, randomUUID(), device, client, pins));
  await assert.rejects(acceptLease(wire, audience, { ...device, deviceId: randomUUID() }, client, pins));
  await assert.rejects(acceptLease(wire, audience, device, client, [{ ...pins[0]!, expiresAt: Date.now() }]));
  await assert.rejects(acceptLease(wire, audience, device, client, [{ ...pins[0]!, version: "0".repeat(32) }]));
  await assert.rejects(acceptLease(wire, audience, device, client, [{ ...pins[0]!, publicKey: client.publicKey }]));
});

test("out-of-order frames are accepted once; reflection, stale data and exhausted sessions fail closed", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { traffic, edge } = await establish();
  const message = { requestId: randomUUID(), expiresAt: Date.now() + 5000, query: "invented" };
  const [first, second, stale] = await Promise.all([1, 2, 3].map(() => seal(traffic.requestKey, message)));
  assert.ok(first && second && stale);
  assert.notEqual(first.split(".")[2], second.split(".")[2]);
  assert.ok(!JSON.stringify(decodeProtectedHeader(first)).includes(message.query));
  await assert.rejects(open(traffic.responseKey, first));
  assert.deepEqual(await open(edge.requestKey, second), message);
  const duplicate = await Promise.all([open(edge.requestKey, first), open(edge.requestKey, first)]);
  assert.equal(duplicate.filter(value => value !== undefined).length, 1);
  t.mock.timers.tick(5000);
  assert.equal(await open(edge.requestKey, stale), undefined);
  for (let n = 3; n < FRAME_LIMIT; n++) await seal(traffic.requestKey, { heartbeat: n });
  await assert.rejects(seal(traffic.requestKey, { heartbeat: FRAME_LIMIT }), RangeError);
  t.mock.timers.tick(120_000);
  await assert.rejects(seal(edge.responseKey, { heartbeat: 0 }), RangeError);
});
