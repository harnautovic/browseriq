import { z } from "zod";
import { identityConfig } from "./auth.ts";
import { relayConfig } from "./relay-http.ts";

const local = z.object({
  HOSTING_MODE: z.literal("loopback"),
  TLS_CERT_FILE: z.string().min(1),
  TLS_KEY_FILE: z.string().min(1),
  DEVICE_TABLE_ACCOUNT: z.never().optional(),
});
const relay = identityConfig.extend({
  DEVICE_MODE: z.literal("relay-preview"), ...relayConfig.shape,
  SESSION_SIGNING_KEY_ID: z.string().regex(/^https:\/\/[a-z0-9-]+\.vault\.azure\.net\/keys\/[a-zA-Z0-9-]+\/[0-9a-f]{32}$/),
});
const loopback = z.discriminatedUnion("DEVICE_MODE", [
  identityConfig.extend({ ...local.shape, DEVICE_MODE: z.literal("local"), SYNTHETIC_OWNER_ID: z.guid() }),
  relay.extend({ ...local.shape, DEVICE_DB_FILE: z.string().endsWith(".sqlite") }),
]);
const hosted = relay.extend({
  HOSTING_MODE: z.literal("container-apps"),
  CONTAINER_APP_REVISION: z.string().min(1),
  CONTAINER_APP_PORT: z.literal("8080"),
  API_ORIGIN: z.string().refine(value => {
    const url = URL.parse(value);
    return url?.origin === value && url.protocol === "https:" && !url.port &&
      z.hostname().safeParse(url.hostname).success && url.hostname.includes(".") &&
      !url.hostname.endsWith(".localhost") && !z.ipv4().safeParse(url.hostname).success;
  }),
  DEVICE_TABLE_ACCOUNT: z.string().regex(/^[a-z0-9]{3,24}$/),
  DEVICE_DB_FILE: z.never().optional(),
  TLS_CERT_FILE: z.never().optional(),
  TLS_KEY_FILE: z.never().optional(),
});

export function serverConfig(env: NodeJS.ProcessEnv) {
  const settings = env.HOSTING_MODE === "container-apps" ? hosted : loopback;
  const result = settings.safeParse({ HOSTING_MODE: "loopback", DEVICE_MODE: "local", ...env });
  if (!result.success) {
    const fields = result.error.issues.map(issue => issue.path[0]);
    throw new Error(`Missing or invalid BrowserIQ settings: ${fields.join(", ")}`);
  }
  return result.data;
}
