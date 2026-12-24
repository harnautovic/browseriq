import { createHash } from "node:crypto";
import { RestError, odata, TableTransaction, type TableClient } from "@azure/data-tables";
import { registration, type Registration } from "@browseriq/security/devices";
import { z } from "zod";
import type { DeviceStore, StoredDevice } from "./registrations.ts";

// A single preview partition lets the owner roster and global key reservation commit atomically.
const partitionKey = "devices";
const roster = z.array(registration.extend({ publicKey: z.string().min(1).max(512) })).max(8);
const row = z.object({
  etag: z.string().min(1).refine(value => value !== "*"),
  expires: z.iso.datetime(),
  devices: z.string().optional(),
});
const expiry = (ms: number) => new Date(ms).toISOString();
const missingEntity = z.object({ errorCode: z.literal("ResourceNotFound") });

export class TableDevices implements DeviceStore {
  private readonly client: TableClient;
  private timer?: NodeJS.Timeout;

  constructor(client: TableClient) {
    this.client = client;
  }

  async start() {
    try {
      await this.prune();
    } catch {
      throw new Error("BrowserIQ device table unavailable. Check table provisioning and managed identity permissions.");
    }
    this.timer = setInterval(() => {
      void this.prune().catch(() => console.error("BrowserIQ: device table cleanup failed."));
    }, 3600_000).unref();
  }

  close() {
    clearInterval(this.timer);
  }

  private async prune() {
    const abortSignal = AbortSignal.timeout(30_000);
    const filter = odata`PartitionKey eq ${partitionKey} and expires le ${expiry(Date.now())}`;
    const rows = this.client.listEntities({ queryOptions: { filter, select: ["RowKey"] }, abortSignal });
    for await (const item of rows) {
      if (!item.rowKey || !item.etag || item.etag === "*") throw new Error("Missing cleanup precondition.");
      try {
        await this.client.deleteEntity(partitionKey, item.rowKey, { etag: item.etag, abortSignal });
      } catch (error) {
        if (!(error instanceof RestError) || (error.statusCode !== 404 && error.statusCode !== 412)) throw error;
      }
    }
  }

  private async read(rowKey: string, abortSignal: AbortSignal) {
    try {
      return row.parse(await this.client.getEntity(partitionKey, rowKey, { abortSignal }));
    } catch (error) {
      if (error instanceof RestError && error.statusCode === 404 &&
          (error.code === "ResourceNotFound" || missingEntity.safeParse(error.details).success)) return undefined;
      throw error;
    }
  }

  private async load(owner: string, signal: AbortSignal): Promise<{ devices: StoredDevice[]; etag: string | undefined }> {
    const current = await this.read(`owner:${owner}`, signal);
    if (!current) return { devices: [], etag: undefined };
    if (!current.devices) throw new Error("Missing device roster.");
    const devices = roster.parse(JSON.parse(current.devices)).filter(device => device.expiresAt > Date.now());
    return { devices, etag: current.etag };
  }

  async active(owner: string) {
    return (await this.load(owner, AbortSignal.timeout(4000))).devices;
  }

  enroll(owner: string, device: StoredDevice) {
    return this.change(owner, device);
  }

  revoke(owner: string, id: string) {
    return this.change(owner, id);
  }

  private change(owner: string, input: StoredDevice): Promise<Registration | 403 | 429>;
  private change(owner: string, input: string): Promise<boolean>;
  private async change(owner: string, input: StoredDevice | string) {
    const abortSignal = AbortSignal.timeout(5000);
    for (let attempt = 0; attempt < 4; attempt++) {
      const { devices, etag } = await this.load(owner, abortSignal);
      const batch = new TableTransaction();
      if (typeof input === "string") {
        const index = devices.findIndex(item => item.deviceId === input);
        const rowKey = `revoked:${owner}:${input}`;
        if (index < 0) {
          const marker = await this.read(rowKey, abortSignal);
          return !!marker && Date.parse(marker.expires) > Date.now();
        }
        const removed = devices.splice(index, 1)[0]!;
        batch.createEntity({ partitionKey, rowKey, expires: expiry(removed.expiresAt) });
      } else {
        const existing = devices.find(item => item.publicKey === input.publicKey);
        if (existing) return { deviceId: existing.deviceId, expiresAt: existing.expiresAt };
        if (devices.length >= 8) return 429;
        const rowKey = `key:${createHash("sha256").update(input.publicKey).digest("hex")}`;
        const claim = await this.read(rowKey, abortSignal);
        if (claim && Date.parse(claim.expires) > Date.now()) {
          // An identical enrollment may have committed between the two reads.
          const latest = await this.load(owner, abortSignal);
          if (latest.etag !== etag) continue;
          return 403;
        }
        const reservation = { partitionKey, rowKey, expires: expiry(input.expiresAt) };
        if (claim) batch.updateEntity(reservation, "Replace", { etag: claim.etag });
        else batch.createEntity(reservation);
        devices.push(input);
      }
      const record = {
        partitionKey, rowKey: `owner:${owner}`, devices: JSON.stringify(devices),
        expires: expiry(Math.max(Date.now(), ...devices.map(item => item.expiresAt))),
      };
      if (etag) batch.updateEntity(record, "Replace", { etag });
      else batch.createEntity(record);
      try {
        await this.client.submitTransaction(batch.actions, { abortSignal });
        return typeof input === "string" ? true : { deviceId: input.deviceId, expiresAt: input.expiresAt };
      } catch (error) {
        if (!(error instanceof RestError) || (error.statusCode !== 409 && error.statusCode !== 412)) throw error;
      }
    }
    throw new Error("Concurrent device changes. Try again.");
  }
}
