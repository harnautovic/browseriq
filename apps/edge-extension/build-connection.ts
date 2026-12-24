import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { z } from "zod";
import { pinsSchema } from "@browseriq/security/session";

const settings = z.object({
  ENTRA_TENANT_ID: z.guid(),
  ENTRA_API_AUDIENCE: z.guid(),
  EDGE_CLIENT_ID: z.guid(),
  API_ORIGIN: z.string().refine(value => URL.parse(value)?.origin === value && value.startsWith("https://")),
  WEB_PUBSUB_ENDPOINT: z.string().regex(/^https:\/\/[a-z0-9-]+\.webpubsub\.azure\.com$/),
}).safeParse(process.env);
if (!settings.success) {
  throw new Error(`Missing or invalid connection settings: ${settings.error.issues.map(issue => issue.path[0]).join(", ")}`);
}
const pins = pinsSchema.parse(JSON.parse(process.env.SESSION_SIGNING_PINS ?? "[]"));
if (!pins.some(pin => pin.expiresAt > Date.now())) throw new Error("No active signing key pins.");
for (const pin of pins) {
  await crypto.subtle.importKey("raw", Buffer.from(pin.publicKey, "base64url"),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}
const config = { ...settings.data, pins };
const login = "https://login.microsoftonline.com";
const socket = config.WEB_PUBSUB_ENDPOINT.replace("https:", "wss:");
const src = join(import.meta.dirname, "src");
const outdir = resolve("dist-connection");
const manifest = {
  manifest_version: 3, name: "BrowserIQ Connection Preview", version: "0.1.0",
  description: "Test Microsoft sign-in and device connection with sample links only.",
  permissions: ["identity"],
  host_permissions: [`${login}/*`, `https://${new URL(config.API_ORIGIN).hostname}/*`],
  background: { service_worker: "worker.js", type: "module" },
  action: { default_popup: "connection.html" },
  content_security_policy: {
    extension_pages: `default-src 'self'; object-src 'none'; connect-src ${login} ${config.API_ORIGIN} ${socket}`,
  },
};
await mkdir(outdir, { recursive: true });
await build({
  entryPoints: [join(src, "worker.ts"), join(src, "connection.ts")],
  define: { BROWSERIQ: JSON.stringify(config) },
  bundle: true, format: "esm", platform: "browser", outdir,
});
await Promise.all([
  writeFile(join(outdir, "manifest.json"), JSON.stringify(manifest, null, 2)),
  copyFile(join(src, "connection.html"), join(outdir, "connection.html")),
  copyFile(join(src, "popup.css"), join(outdir, "popup.css")),
]);
