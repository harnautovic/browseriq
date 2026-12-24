import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { generateDeviceKey, signChallenge, type ChallengeInput } from "@browseriq/security/devices";
import { Registrations } from "../src/registrations.ts";
import { ephemeralKey } from "@browseriq/security/session";

test("device possession survives restart, not another owner, key, audience, expired challenge or revocation", async t => {
  const folder = await mkdtemp(join(tmpdir(), "browseriq-test-"));
  const file = join(folder, "devices.sqlite");
  const audience = randomUUID();
  let devices = new Registrations(file, audience);
  t.after(async () => {
    devices.close();
    await rm(file);
    await rmdir(folder);
  });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const user = { tenantId: randomUUID(), objectId: randomUUID(), expiresAt: Date.now() + 300_000 };
  const key = await generateDeviceKey();
  const impostor = await generateDeviceKey();
  const enroll = { action: "register", publicKey: key.publicKey } as const;
  const sign = async (input: ChallengeInput, signer = key, aud = audience) => {
    const issued = await devices.challenge(user, input);
    assert.ok(typeof issued !== "number");
    return signChallenge(signer.privateKey, issued.challenge, aud,
      input.action === "register" ? "register" : { ephemeral: (await ephemeralKey()).publicKey });
  };
  const proof = await sign(enroll);
  const [one, two] = await Promise.all([
    devices.authorize(user, "register", proof), devices.authorize(user, "register", proof),
  ]);
  assert.ok(typeof one !== "number");
  assert.equal(two, 403);
  const connect = { action: "connect", deviceId: one.deviceId } as const;
  const old = await sign(connect);
  devices.close();
  devices = new Registrations(file, audience);
  assert.deepEqual(await devices.list(user), [one]);
  assert.equal(await devices.authorize(user, "connect", old), 403);
  assert.equal(await devices.challenge({ ...user, tenantId: randomUUID() }, connect), 403);
  assert.equal(await devices.authorize(user, "connect", await sign(connect, impostor)), 403);
  assert.equal(await devices.authorize(user, "connect", await sign(connect, key, randomUUID())), 403);
  assert.equal(await devices.authorize(user, "connect", {
    ...await sign(connect), ephemeral: (await ephemeralKey()).publicKey,
  }), 403);
  assert.equal(await devices.authorize(user, "register", await sign(enroll, impostor)), 403);
  const invalid = { action: "register", publicKey: { ...key.publicKey, x: "A".repeat(43), y: "A".repeat(43) } } as const;
  assert.equal(await devices.authorize(user, "register", await sign(invalid)), 403);
  const stale = await sign(connect);
  t.mock.timers.tick(60_001);
  assert.equal(await devices.authorize(user, "connect", stale), 403);
  assert.deepEqual(await devices.authorize(user, "connect", await sign(connect)), one);
  assert.equal(await devices.revoke(user, one.deviceId), true);
  assert.deepEqual(await devices.list(user), []);
  assert.equal(await devices.authorize(user, "register", await sign(enroll)), 403);
});
