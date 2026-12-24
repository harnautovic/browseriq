import { randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { errors } from "jose";
import { registration, verifyChallenge, type ChallengeInput, type DeviceProof, type Registration } from "@browseriq/security/devices";
import type { Principal } from "./auth.ts";

const lifetime = 30 * 24 * 60 * 60 * 1000;

interface Pending {
  owner: string;
  input: ChallengeInput;
  expiresAt: number;
}

const owner = (user: Principal) => `${user.tenantId}:${user.objectId}`;

export type StoredDevice = Registration & { publicKey: string };
type Result<T> = T | Promise<T>;

export interface DeviceStore {
  active(owner: string): Result<StoredDevice[]>;
  enroll(owner: string, device: StoredDevice): Result<Registration | 403 | 429>;
  revoke(owner: string, id: string): Result<boolean>;
  close(): void;
}

class LocalDevices implements DeviceStore {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`CREATE TABLE IF NOT EXISTS devices (
      deviceId TEXT PRIMARY KEY, owner TEXT NOT NULL, publicKey TEXT UNIQUE NOT NULL,
      expiresAt INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS devices_by_owner ON devices(owner);`);
    this.db.prepare("DELETE FROM devices WHERE expiresAt<=?").run(Date.now());
  }

  close() {
    this.db.close();
  }

  active(id: string) {
    return this.db.prepare("SELECT deviceId, expiresAt, publicKey FROM devices WHERE owner=? AND revoked=0 AND expiresAt>?")
      .all(id, Date.now()).map(row => {
        if (typeof row.publicKey !== "string") throw new Error("Invalid stored key.");
        return { ...registration.parse({ deviceId: row.deviceId, expiresAt: row.expiresAt }), publicKey: row.publicKey };
      });
  }

  enroll(id: string, { publicKey, deviceId, expiresAt }: StoredDevice): Registration | 403 | 429 {
    this.db.prepare("DELETE FROM devices WHERE expiresAt<=?").run(Date.now());
    const existing = this.db.prepare("SELECT * FROM devices WHERE publicKey=?").get(publicKey);
    if (existing) {
      if (existing.owner !== id || existing.revoked) return 403;
      return registration.parse({ deviceId: existing.deviceId, expiresAt: existing.expiresAt });
    }
    if (this.active(id).length >= 8) return 429;
    this.db.prepare("INSERT INTO devices(deviceId, owner, publicKey, expiresAt) VALUES(?,?,?,?)")
      .run(deviceId, id, publicKey, expiresAt);
    return { deviceId, expiresAt };
  }

  revoke(id: string, deviceId: string) {
    return this.db.prepare("UPDATE devices SET revoked=1 WHERE owner=? AND deviceId=?")
      .run(id, deviceId).changes === 1;
  }
}

export class Registrations {
  private readonly store: DeviceStore;
  private readonly audience: string;
  private readonly pending = new Map<string, Pending>();

  constructor(store: string | DeviceStore, audience: string) {
    this.store = typeof store === "string" ? new LocalDevices(store) : store;
    this.audience = audience;
  }

  close() {
    this.pending.clear();
    this.store.close();
  }

  async list(user: Principal) {
    const devices = await this.store.active(owner(user));
    return devices.map(({ deviceId, expiresAt }) => ({ deviceId, expiresAt }));
  }

  private async find(user: Principal, id: string) {
    return (await this.store.active(owner(user))).find(item => item.deviceId === id && item.expiresAt > Date.now());
  }

  async challenge(user: Principal, input: ChallengeInput) {
    if (input.action === "connect" && !await this.find(user, input.deviceId)) return 403;
    const now = Date.now();
    if (user.expiresAt <= now) return 403;
    let count = 0;
    for (const [nonce, item] of this.pending) {
      if (item.expiresAt <= now) this.pending.delete(nonce);
      else if (item.owner === owner(user)) count++;
    }
    if (count >= 8 || this.pending.size >= 1000) return 429;
    const challenge = randomBytes(32).toString("base64url");
    this.pending.set(challenge, { owner: owner(user), input, expiresAt: Math.min(now + 60_000, user.expiresAt) });
    return { challenge };
  }

  async authorize(user: Principal, action: ChallengeInput["action"], proof: DeviceProof) {
    const pending = this.pending.get(proof.challenge);
    if (!pending || pending.owner !== owner(user) || pending.input.action !== action) return 403;
    // Consume before awaiting verification so parallel submissions cannot reuse a proof.
    this.pending.delete(proof.challenge);
    if (pending.expiresAt <= Date.now()) return 403;
    const input = pending.input;
    const key = input.action === "register" ? JSON.stringify(input.publicKey) : (await this.find(user, input.deviceId))?.publicKey;
    if (typeof key !== "string") return 403;
    try {
      if (!await verifyChallenge(key, proof, this.audience, action)) return 403;
    } catch (error) {
      if (error instanceof errors.JOSEError || error instanceof TypeError || error instanceof DOMException) return 403;
      throw error;
    }
    const now = Date.now();
    if (Math.min(user.expiresAt, pending.expiresAt) <= now) return 403;
    if (input.action === "connect") {
      const current = await this.find(user, input.deviceId);
      if (!current || current.publicKey !== key || pending.expiresAt <= Date.now()) return 403;
      return { deviceId: current.deviceId, expiresAt: current.expiresAt };
    }
    return this.store.enroll(owner(user), { publicKey: key, deviceId: randomUUID(), expiresAt: now + lifetime });
  }

  revoke(user: Principal, id: string) {
    return this.store.revoke(owner(user), id);
  }
}
