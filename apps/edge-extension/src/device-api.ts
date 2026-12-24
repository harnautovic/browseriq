import {
  challengeResponse, registration, signChallenge, type ChallengeInput, type DeviceKey, type Registration,
} from "@browseriq/security/devices";
import { acceptLease, ephemeralKey, type Pins } from "@browseriq/security/session";

export class AccessDenied extends Error {}
export class UnverifiedSession extends Error {}

export function deviceApi(origin: string, audience: string, token: string, pins: Pins) {
  async function post(path: string, input: object, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(10_000);
    const response = await fetch(new URL(path, origin), {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(input), cache: "no-store", credentials: "omit", redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.status === 401 || response.status === 403) throw new AccessDenied();
    if (!response.ok) throw new Error("Device service unavailable.");
    return response;
  }

  async function challenge(input: ChallengeInput, signal?: AbortSignal) {
    const response = await post("/devices/challenge", input, signal);
    return challengeResponse.parse(await response.json()).challenge;
  }

  return {
    async register(key: DeviceKey) {
      const nonce = await challenge({ action: "register", publicKey: key.publicKey });
      const proof = await signChallenge(key.privateKey, nonce, audience, "register");
      const response = await post("/devices/register", proof);
      return registration.parse(await response.json());
    },
    async negotiate(key: CryptoKey, device: Registration, signal: AbortSignal) {
      const client = await ephemeralKey();
      const nonce = await challenge({ action: "connect", deviceId: device.deviceId }, signal);
      const proof = await signChallenge(key, nonce, audience, { ephemeral: client.publicKey });
      const response = await post("/relay/negotiate", proof, signal);
      try {
        return await acceptLease(await response.json(), audience, device, client, pins);
      } catch {
        // Never attach untrusted receipt contents or the WSS grant to the error.
        throw new UnverifiedSession();
      }
    },
    async revoke(deviceId: string) {
      const response = await post("/devices/revoke", { deviceId });
      if (response.status !== 204) throw new Error("Revocation not confirmed.");
    },
    async list() {
      return registration.array().parse(await (await post("/devices/list", {})).json());
    },
  };
}
