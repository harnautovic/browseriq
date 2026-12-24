import { CompactSign, compactVerify, exportJWK, importJWK } from "jose";
import { z } from "zod";

const coordinate = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
export const exchangeKey = z.string().regex(/^B[A-Za-z0-9_-]{86}$/);
const publicKey = z.strictObject({
  kty: z.literal("EC"), crv: z.literal("P-256"), x: coordinate, y: coordinate,
});
export const deviceRef = z.strictObject({ deviceId: z.uuidv4() });
export const registration = deviceRef.extend({ expiresAt: z.int().positive() });
export const challengeInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("register"), publicKey }),
  deviceRef.extend({ action: z.literal("connect") }),
]);
export const challengeResponse = z.strictObject({ challenge: coordinate });
export const proofSchema = challengeResponse.extend({
  proof: z.string().min(1).max(768), ephemeral: exchangeKey.optional(),
});
export type ChallengeInput = z.infer<typeof challengeInput>;
export type DeviceProof = z.infer<typeof proofSchema>;
export type Registration = z.infer<typeof registration>;
export type DeviceKey = Awaited<ReturnType<typeof generateDeviceKey>>;

const proofType = "browseriq-device+jws";
const encode = (value: string) => new TextEncoder().encode(value);

export async function generateDeviceKey() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const { kty, crv, x, y } = await exportJWK(pair.publicKey);
  return { privateKey: pair.privateKey, publicKey: publicKey.parse({ kty, crv, x, y }) };
}

export async function signChallenge(
  privateKey: CryptoKey, challenge: string, audience: string, action: "register" | { ephemeral: string },
): Promise<DeviceProof> {
  const binding = action === "register" ? { action } : { action: "connect", ephemeral: action.ephemeral };
  const proof = await new CompactSign(encode(challenge))
    .setProtectedHeader({ alg: "ES256", typ: proofType, aud: audience, ...binding }).sign(privateKey);
  return { challenge, proof, ephemeral: binding.ephemeral };
}

export async function verifyChallenge(
  key: string, { challenge, proof, ephemeral }: DeviceProof, audience: string, action: ChallengeInput["action"],
) {
  if ((action === "connect") !== !!ephemeral) return false;
  const verifier = await importJWK(publicKey.parse(JSON.parse(key)), "ES256");
  const { protectedHeader, payload } = await compactVerify(proof, verifier, { algorithms: ["ES256"] });
  return protectedHeader.typ === proofType && protectedHeader.aud === audience && protectedHeader.action === action &&
    protectedHeader.ephemeral === ephemeral && new TextDecoder().decode(payload) === challenge;
}
