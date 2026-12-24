import { readFile } from "node:fs/promises";
import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { TableClient } from "@azure/data-tables";
import { ManagedIdentityCredential } from "@azure/identity";
import { CryptographyClient } from "@azure/keyvault-keys";
import { WebPubSubServiceClient } from "@azure/web-pubsub";
import { HUB } from "@browseriq/security/preview";
import { discoverKeys } from "./auth.ts";
import { serverConfig } from "./config.ts";
import { syntheticDevice } from "./device.ts";
import { createEndpoint } from "./http.ts";
import { Registrations } from "./registrations.ts";
import { PreviewRelay } from "./relay.ts";
import { createRelayRoutes } from "./relay-http.ts";
import { TableDevices } from "./table-devices.ts";

const config = serverConfig(process.env);
const hosted = config.HOSTING_MODE === "container-apps";
const origin = new URL(hosted ? config.API_ORIGIN : "https://127.0.0.1:8787");
const keys = await discoverKeys(config);
let endpoint;
if (config.DEVICE_MODE === "relay-preview") {
  const serviceKeys = await discoverKeys({
    ENTRA_TENANT_ID: config.WEB_PUBSUB_TENANT_ID,
    ENTRA_API_AUDIENCE: config.WEB_PUBSUB_AUDIENCE,
  });
  const credential = new ManagedIdentityCredential();
  const service = new WebPubSubServiceClient(config.WEB_PUBSUB_ENDPOINT, credential, HUB);
  const vault = new CryptographyClient(config.SESSION_SIGNING_KEY_ID, credential);
  const relay = new PreviewRelay(service, config.ENTRA_API_AUDIENCE, {
    version: config.SESSION_SIGNING_KEY_ID.slice(-32),
    async sign(data) {
      const signature = await vault.signData("ES256", data, { abortSignal: AbortSignal.timeout(5000) });
      if (signature.keyID !== config.SESSION_SIGNING_KEY_ID) throw new Error("Unexpected signing key version.");
      return signature.result;
    },
  });
  const store = config.HOSTING_MODE === "container-apps" ? new TableDevices(new TableClient(
    `https://${config.DEVICE_TABLE_ACCOUNT}.table.core.windows.net`, "BrowserIQDevices", credential,
    { retryOptions: { maxRetries: 1 } },
  )) : config.DEVICE_DB_FILE;
  if (store instanceof TableDevices) await store.start();
  const registrations = new Registrations(store, config.ENTRA_API_AUDIENCE);
  endpoint = createEndpoint(config, keys, relay.resolve, origin,
    createRelayRoutes(config, keys, serviceKeys, relay, registrations));
} else {
  endpoint = createEndpoint(config, keys, syntheticDevice(config.ENTRA_TENANT_ID, config.SYNTHETIC_OWNER_ID), origin);
}
const options = { requestTimeout: 20_000, headersTimeout: 5000 };
const server = hosted ? httpServer(options, endpoint) : httpsServer({
  ...options, minVersion: "TLSv1.2", cert: await readFile(config.TLS_CERT_FILE), key: await readFile(config.TLS_KEY_FILE),
}, endpoint);
server.listen(hosted ? 8080 : Number(origin.port), hosted ? "0.0.0.0" : origin.hostname, () => {
  console.info(`BrowserIQ synthetic device only. ${hosted ? "Container Apps ingress" : "Loopback HTTPS"} ready.`);
});
