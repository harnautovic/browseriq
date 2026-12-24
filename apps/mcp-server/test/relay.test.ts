import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { HEARTBEAT_MS } from "@browseriq/security/preview";
import { acceptLease, ephemeralKey, seal, type Lease } from "@browseriq/security/session";
import { PreviewRelay } from "../src/relay.ts";
import { fakeService, pins, signer } from "./service.ts";

const user = () => ({ tenantId: randomUUID(), objectId: randomUUID(), expiresAt: Date.now() + 600_000 });
const device = () => ({ deviceId: randomUUID(), expiresAt: Date.now() + 600_000 });
const audience = randomUUID();
async function negotiate(relay: PreviewRelay, owner: ReturnType<typeof user>, registration = device()) {
  const client = await ephemeralKey();
  const wire = await relay.negotiate(owner, registration, client.publicKey);
  return acceptLease(wire, audience, registration, client, pins);
}
const pulse = (lease: Lease, heartbeat = 0) => seal(lease.responseKey, {
  deviceId: lease.deviceId, sessionId: lease.sessionId, heartbeat,
});

test("multiple devices isolate owners and route follow-ups to the original session", async () => {
  const owner = user();
  const sent = Promise.withResolvers<string>();
  const { service } = fakeService(connection => sent.resolve(connection));
  const relay = new PreviewRelay(service, audience, signer);
  const one = await negotiate(relay, owner);
  const two = await negotiate(relay, owner);
  assert.ok(one && two);
  assert.notEqual(one.requestKey, two.requestKey);
  assert.notEqual(one.requestKey, one.responseKey);
  await relay.receive(one.sessionId, "one", await pulse(one));
  const first = relay.resolve(owner);
  assert.ok(first);
  assert.equal(relay.resolve({ ...owner, tenantId: randomUUID() }), undefined);
  assert.equal(relay.resolve({ ...owner, objectId: randomUUID() }), undefined);
  const requestId = randomUUID();
  const expiresAt = Date.now() + 5000;
  const reply = first.request({
    requestId, operation: { tool: "list_bookmarks" }, expiresAt,
  }, AbortSignal.timeout(5000));
  assert.equal(await sent.promise, "one");
  const id = randomUUID();
  const frame = await seal(one.responseKey, {
    deviceId: one.deviceId, sessionId: one.sessionId, requestId, expiresAt,
    result: { bookmarks: [{ id, title: "Example", url: "https://example.org/" }], truncated: false },
  });
  await assert.rejects(relay.receive(two.sessionId, "two", frame));
  const changed = frame.at(-4) === "a" ? "b" : "a";
  await assert.rejects(relay.receive(one.sessionId, "one", frame.slice(0, -4) + changed + frame.slice(-3)));
  await relay.receive(one.sessionId, "one", frame);
  await reply;
  await relay.receive(two.sessionId, "two", await pulse(two));
  assert.equal(relay.resolve(owner)?.sessionId, two.sessionId);
  assert.equal(relay.resolve(owner, id)?.sessionId, one.sessionId);
  relay.disconnect(one.sessionId, "unrelated");
  assert.equal(first.disconnected.aborted, false);
  relay.disconnect(one.sessionId, "one");
  assert.equal(first.disconnected.aborted, true);
  assert.equal(relay.resolve(owner, id), undefined);
  assert.equal(relay.resolve(owner)?.sessionId, two.sessionId);
  relay.disconnect(two.sessionId, "two");
});

test("replayed heartbeats cannot keep a stale route alive", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const owner = user();
  const { service, closed } = fakeService(() => assert.fail("Unexpected dispatch"));
  const relay = new PreviewRelay(service, audience, signer);
  const lease = await negotiate(relay, owner);
  assert.ok(lease);
  const ready = await pulse(lease);
  await relay.receive(lease.sessionId, "edge", ready);
  assert.ok(relay.resolve(owner));
  t.mock.timers.tick(2 * HEARTBEAT_MS);
  await relay.receive(lease.sessionId, "edge", ready);
  t.mock.timers.tick(HEARTBEAT_MS);
  assert.equal(relay.resolve(owner), undefined);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(closed, ["edge"]);
});

test("disconnect cancels a pending call; late frames never reactivate a device", async () => {
  const owner = user();
  const sent = Promise.withResolvers<void>();
  const { service } = fakeService(() => sent.resolve());
  const relay = new PreviewRelay(service, audience, signer);
  const lease = await negotiate(relay, owner);
  assert.ok(lease);
  await relay.receive(lease.sessionId, "edge", await pulse(lease));
  const session = relay.resolve(owner);
  assert.ok(session);
  const reply = session.request({
    requestId: randomUUID(), operation: { tool: "list_bookmarks" }, expiresAt: Date.now() + 5000,
  }, AbortSignal.timeout(5000));
  await sent.promise;
  relay.disconnect(lease.sessionId, "edge");
  await assert.rejects(reply, /cancelled/);
  assert.equal(await relay.receive(lease.sessionId, "edge", await pulse(lease, 1)), false);
  assert.equal(relay.resolve(owner), undefined);
});

test("renewal replaces a lease and revocation cancels in-flight work before late frames", async () => {
  const owner = user();
  const registration = { deviceId: randomUUID(), expiresAt: Date.now() + 120_000 };
  const sent = Promise.withResolvers<void>();
  const { service } = fakeService(() => sent.resolve());
  const relay = new PreviewRelay(service, audience, signer);
  const first = await negotiate(relay, owner, registration);
  assert.ok(first);
  await relay.receive(first.sessionId, "old", await pulse(first));
  const lease = await negotiate(relay, owner, registration);
  assert.ok(lease);
  assert.equal(lease.expiresAt, registration.expiresAt);
  assert.notEqual(lease.requestKey, first.requestKey);
  assert.equal(await relay.receive(first.sessionId, "old", await pulse(first, 1)), false);
  await relay.receive(lease.sessionId, "new", await pulse(lease));
  const session = relay.resolve(owner);
  assert.ok(session);
  const requestId = randomUUID();
  const pending = session.request({
    requestId, operation: { tool: "list_bookmarks" }, expiresAt: Date.now() + 5000,
  }, AbortSignal.timeout(5000));
  await sent.promise;
  relay.revoke(user(), lease.deviceId);
  assert.equal(session.disconnected.aborted, false);
  relay.revoke(owner, lease.deviceId);
  await assert.rejects(pending, /cancelled/);
  assert.equal(await relay.receive(lease.sessionId, "new", await seal(lease.responseKey, {
    sessionId: lease.sessionId, deviceId: lease.deviceId, requestId, result: "denied",
  })), false);
  assert.equal(relay.resolve(owner), undefined);
});
