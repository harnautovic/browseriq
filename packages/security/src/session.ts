import { CipherSuite, DhkemP256HkdfSha256, ExportOnly, HkdfSha256, type EncryptionContext } from "@hpke/core";
import { CompactEncrypt, base64url, compactDecrypt, compactVerify, decodeProtectedHeader } from "jose";
import { z } from "zod";
import { exchangeKey, type Registration } from "./devices.ts";
import { grantSchema, LEASE_MS, MAX_FRAME, type Grant } from "./preview.ts";

const suite = new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new ExportOnly() });
const protocol = "browseriq-v2-hpke-auth-p256-sha256-export-jwe-a256gcm";
const version = z.string().regex(/^[a-f0-9]{32}$/);
export const pinsSchema = z.array(z.strictObject({
  version, publicKey: exchangeKey, expiresAt: z.int().positive(),
})).min(1).max(2).refine(pins => new Set(pins.map(pin => pin.version)).size === pins.length);
export type Pins = z.infer<typeof pinsSchema>;
export interface Signer {
  version: string;
  sign(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
}
const transcript = grantSchema.extend({
  protocol: z.literal(protocol), version, audience: z.guid(), owner: z.string().length(43),
  client: exchangeKey, server: exchangeKey,
});
const receipt = transcript.extend({ enc: exchangeKey });
const wire = z.strictObject({ lease: z.string().max(16384) });
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (text: string) => new Uint8Array(base64url.decode(text));
const digest = (text: string) => crypto.subtle.digest("SHA-256", encode(text));
const jwsType = "browseriq-lease+jws";
const signatureAlgorithm = { name: "ECDSA", namedCurve: "P-256" };

export async function ephemeralKey() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const publicKey = base64url.encode(new Uint8Array(await suite.kem.serializePublicKey(pair.publicKey)));
  return { pair, publicKey };
}

// Hash the same schema-ordered fields on both sides; the encapsulation is bound by HPKE itself.
const info = (fields: z.infer<typeof transcript>) => digest(JSON.stringify(transcript.parse(fields)));

async function trafficKeys(context: EncryptionContext, lease: string, expiresAt: number, sender: "to-edge" | "to-server") {
  const binding = base64url.encode(new Uint8Array(await digest(lease)));
  async function derive(direction: string) {
    const raw = new Uint8Array(await context.export(encode(`${protocol}:${direction}:${binding}`), 32));
    try {
      const usage = direction === sender ? "encrypt" : "decrypt";
      const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [usage]);
      return { key, direction, binding, expiresAt, next: 0, received: new Set<number>() };
    } finally {
      raw.fill(0);
    }
  }
  return { requestKey: await derive("to-edge"), responseKey: await derive("to-server") };
}

export type Traffic = Awaited<ReturnType<typeof trafficKeys>>;
export type Lease = Grant & Traffic;

export async function issueLease(
  grant: Grant, audience: string, ownerId: string, client: string, signer: Signer,
) {
  const server = await ephemeralKey();
  const owner = base64url.encode(new Uint8Array(await digest(`${grant.sessionId}:${ownerId}`)));
  const fields = transcript.parse({
    ...grant, protocol, version: signer.version, audience, owner, client, server: server.publicKey,
  });
  const context = await suite.createSenderContext({
    recipientPublicKey: await suite.kem.deserializePublicKey(decode(client)),
    senderKey: server.pair, info: await info(fields),
  });
  const payload = receipt.parse({ ...fields, enc: base64url.encode(new Uint8Array(context.enc)) });
  // Key Vault signs the RFC 7515 signing input without releasing the private key.
  const header = { alg: "ES256", typ: jwsType, kid: signer.version };
  const input = `${base64url.encode(JSON.stringify(header))}.${base64url.encode(JSON.stringify(payload))}`;
  const signature = await signer.sign(encode(input));
  if (signature.length !== 64) throw new Error("Invalid signing response.");
  const lease = `${input}.${base64url.encode(signature)}`;
  return { wire: wire.parse({ lease }), traffic: await trafficKeys(context, lease, grant.expiresAt, "to-edge") };
}

export async function acceptLease(
  data: unknown, audience: string, device: Registration, client: Awaited<ReturnType<typeof ephemeralKey>>, pins: Pins,
): Promise<Lease> {
  const { lease } = wire.parse(data);
  const { kid } = decodeProtectedHeader(lease);
  const pin = pins.find(item => item.version === kid);
  if (!pin || pin.expiresAt <= Date.now()) throw new Error("Untrusted session signer.");
  const key = await crypto.subtle.importKey("raw", decode(pin.publicKey), signatureAlgorithm, false, ["verify"]);
  const { payload, protectedHeader } = await compactVerify(lease, key, { algorithms: ["ES256"] });
  const { enc, ...fields } = receipt.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload)));
  const now = Date.now();
  if (protectedHeader.typ !== jwsType || fields.version !== kid || fields.audience !== audience ||
      fields.deviceId !== device.deviceId || fields.client !== client.publicKey ||
      fields.expiresAt <= now || fields.expiresAt > Math.min(now + LEASE_MS, device.expiresAt, pin.expiresAt)) {
    throw new Error("Invalid session binding.");
  }
  const context = await suite.createRecipientContext({
    recipientKey: client.pair, senderPublicKey: await suite.kem.deserializePublicKey(decode(fields.server)),
    info: await info(fields), enc: decode(enc),
  });
  const { deviceId, sessionId, url, expiresAt } = fields;
  return { deviceId, sessionId, url, expiresAt, ...await trafficKeys(context, lease, expiresAt, "to-server") };
}

export const FRAME_LIMIT = 512;
const header = { alg: "dir", enc: "A256GCM", typ: protocol };
type Secret = Traffic["requestKey"];
const metadata = z.object({ requestId: z.uuidv4().optional(), expiresAt: z.int().positive().optional() });

export async function seal(secret: Secret, message: object) {
  const { requestId, expiresAt = secret.expiresAt } = metadata.parse(message);
  if (secret.next >= FRAME_LIMIT || expiresAt <= Date.now() || expiresAt > secret.expiresAt) {
    throw new RangeError("Session limit reached.");
  }
  const frame = await new CompactEncrypt(encode(JSON.stringify(message))).setProtectedHeader({
    ...header, kid: secret.binding, direction: secret.direction, seq: secret.next++, rid: requestId, expiresAt,
  }).encrypt(secret.key);
  if (frame.length > MAX_FRAME) throw new RangeError("Relay message exceeds the size limit.");
  return frame;
}

export async function open(secret: Secret, frame: string): Promise<unknown> {
  if (frame.length > MAX_FRAME) throw new RangeError("Relay message exceeds the size limit.");
  const { plaintext, protectedHeader: h } = await compactDecrypt(frame, secret.key, {
    keyManagementAlgorithms: [header.alg], contentEncryptionAlgorithms: [header.enc],
  });
  const message: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
  const { requestId, expiresAt = secret.expiresAt } = metadata.parse(message);
  const seq = z.int().min(0).lt(FRAME_LIMIT).parse(h.seq);
  if (h.typ !== protocol || h.kid !== secret.binding || h.direction !== secret.direction ||
      h.rid !== requestId || h.expiresAt !== expiresAt || expiresAt > secret.expiresAt) {
    throw new TypeError("Invalid frame binding.");
  }
  // CloudEvents can repeat or reorder deliveries. Consume only authenticated sequence numbers.
  if (secret.received.has(seq) || expiresAt <= Date.now()) return undefined;
  secret.received.add(seq);
  return message;
}
