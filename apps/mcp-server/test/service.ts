import assert from "node:assert/strict";
import { HUB } from "@browseriq/security/preview";
import { WebPubSubServiceClient } from "@azure/web-pubsub";
import { createHttpHeaders } from "@azure/core-rest-pipeline";
import { randomUUID } from "node:crypto";
import type { Signer } from "@browseriq/security/session";

const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
export const signer: Signer = {
  version: randomUUID().replaceAll("-", ""),
  async sign(data) {
    return new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, data));
  },
};
export const pins = [{
  version: signer.version, expiresAt: Date.now() + 3600_000,
  publicKey: Buffer.from(await crypto.subtle.exportKey("raw", key.publicKey)).toString("base64url"),
}];

export const relayHost = "synthetic.webpubsub.azure.com";

export function fakeService(send: (connection: string, frame: string) => void) {
  const closed: string[] = [];
  const issued: string[] = [];
  const service = new WebPubSubServiceClient(`https://${relayHost}`, {
    getToken: async () => ({ token: "fixture", expiresOnTimestamp: Date.now() + 600_000 }),
  }, HUB, {
    retryOptions: { maxRetries: 0 },
    httpClient: {
      async sendRequest(request) {
        const { pathname, searchParams } = new URL(request.url);
        const headers = createHttpHeaders();
        if (pathname === `/api/hubs/${HUB}/:generateToken`) {
          const session = searchParams.get("userId");
          assert.ok(session);
          assert.equal(searchParams.get("minutesToExpire"), "1");
          assert.deepEqual([...searchParams.keys()].sort(), ["api-version", "minutesToExpire", "userId"]);
          issued.push(session);
          headers.set("content-type", "application/json");
          return { request, status: 200, headers, bodyAsText: JSON.stringify({ token: "synthetic" }) };
        }
        const connection = pathname.split("/")[5];
        assert.ok(connection);
        if (request.method === "DELETE") {
          closed.push(connection);
          return { request, status: 204, headers };
        }
        assert.equal(pathname, `/api/hubs/${HUB}/connections/${connection}/:send`);
        assert.equal(request.headers.get("content-type"), "text/plain");
        const ttl = Number(searchParams.get("messageTtlSeconds"));
        assert.ok(ttl > 0 && ttl <= 20);
        assert.ok(typeof request.body === "string");
        send(connection, request.body);
        return { request, status: 202, headers };
      },
    },
  });
  return { service, closed, issued };
}
