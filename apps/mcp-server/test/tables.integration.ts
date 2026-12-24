import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";
import { AzureNamedKeyCredential, TableClient } from "@azure/data-tables";
import { generateDeviceKey } from "@browseriq/security/devices";
import { TableDevices } from "../src/table-devices.ts";

test("Azurite: atomic enrollment, ownership, expiry and durable revocation", { timeout: 30_000 }, async t => {
  const main = process.env.AZURITE_TABLE_MAIN;
  assert.ok(main, "Set AZURITE_TABLE_MAIN to the installed Azurite dist/src/table/main.js");
  const account = "browseriqtest";
  const key = randomBytes(64).toString("base64");
  const emulator = fork(main, [
    "--tableHost", "127.0.0.1", "--tablePort", "0", "--inMemoryPersistence", "--disableTelemetry", "--silent",
  ], {
    silent: true, execArgv: [],
    env: { ...process.env, AZURITE_ACCOUNTS: `${account}:${key}` },
  });
  t.after(async () => {
    if (emulator.connected) {
      const exited = once(emulator, "exit");
      emulator.send("shutdown");
      await exited;
    }
  });
  const stdout = createInterface({ input: emulator.stdout! });
  let port: string | undefined;
  for await (const line of stdout) {
    port = /successfully listens on .*127\.0\.0\.1:(\d+)/.exec(line)?.[1];
    if (port) break;
  }
  assert.ok(port, "Local Table emulator did not start");
  const client = new TableClient(`http://127.0.0.1:${port}/${account}`, "BrowserIQDevices",
    new AzureNamedKeyCredential(account, key), { allowInsecureConnection: true, retryOptions: { maxRetries: 0 } });
  await client.createTable();
  const store = new TableDevices(client);
  const restarted = new TableDevices(client);
  t.after(() => { store.close(); restarted.close(); });
  await store.start();
  const owner = `${randomUUID()}:${randomUUID()}`;
  const other = `${randomUUID()}:${randomUUID()}`;
  const device = async () => ({
    deviceId: randomUUID(), publicKey: JSON.stringify((await generateDeviceKey()).publicKey), expiresAt: Date.now() + 60_000,
  });
  const first = await device();
  const enrolled = await store.enroll(owner, first);
  assert.deepEqual(enrolled, { deviceId: first.deviceId, expiresAt: first.expiresAt });
  assert.deepEqual(await store.enroll(owner, { ...first, deviceId: randomUUID() }), enrolled);
  assert.equal(await store.enroll(other, first), 403);
  assert.deepEqual(await store.active(other), []);
  assert.equal(await store.revoke(other, first.deviceId), false);
  for (let i = 0; i < 6; i++) await store.enroll(owner, await device());
  const [a, b] = await Promise.all([device(), device()]);
  const race = await Promise.all([store.enroll(owner, a), restarted.enroll(owner, b)]);
  assert.equal(race.filter(item => item === 429).length, 1);
  assert.equal((await store.active(owner)).length, 8);
  assert.equal(await store.revoke(owner, first.deviceId), true);
  store.close();
  await restarted.start();
  assert.equal(await restarted.revoke(owner, first.deviceId), true);
  assert.equal(await restarted.enroll(owner, first), 403);
  assert.equal((await restarted.active(owner)).length, 7);
  const expired = { ...await device(), expiresAt: Date.now() - 1 };
  await restarted.enroll(other, expired);
  assert.deepEqual(await restarted.active(other), []);
  const cleanup = new TableDevices(client);
  t.after(() => cleanup.close());
  await cleanup.start();
  assert.equal((await cleanup.active(owner)).length, 7);
  const rows = [];
  for await (const row of client.listEntities()) rows.push(row);
  assert.ok(rows.every(row => typeof row.expires === "string" && Date.parse(row.expires) > Date.now()));
  const shared = await device();
  const claims = await Promise.all([restarted.enroll(other, shared), cleanup.enroll(owner, shared)]);
  assert.equal(claims.filter(item => item === 403).length, 1);
  assert.equal(claims.filter(item => typeof item === "object").length, 1);
  await client.deleteTable();
  await assert.rejects(cleanup.active(owner));
  await assert.rejects(new TableDevices(client).start(), /device table unavailable/);
});
