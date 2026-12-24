# BrowserIQ MCP server: synthetic preview

This is an independent Node.js process, **not connected to the Edge popup**.
By default it serves one synthetic device with three invented `.example` links.
Optional relay mode replaces that device, never falling back to it when offline.
Relay mode persists device registrations only. There is no anonymous mode
or real-data approval flow. The [standalone plugin](../copilot-plugin/README.md)
is an offline package preview, not a live connection.

## Test without an account

From the repository root with Node.js 24+:

```powershell
npm ci
npm run typecheck
npm test
```

Tests start temporary loopback HTTP listeners, generate disposable signing
keys, inject a local public key set and exercise the official MCP client.
They do not use live Entra tokens, Azure resources or personal bookmarks.
The HTTP test harness is not an option in the HTTPS entry point.

## Run the local HTTPS listener

This requires an **already authorized** test tenant with a v2 API registration,
an OAuth client granted delegated `api://<api-client-guid>/Bookmarks.Read` and
a trusted development TLS certificate with the IP SAN `127.0.0.1`. Do not put
certificates, private keys or real identifiers into the repo. Set the following
process environment variables locally, replacing every placeholder:

```powershell
$env:ENTRA_TENANT_ID = '<tenant-guid>'
$env:ENTRA_API_AUDIENCE = '<api-client-guid>'
$env:PLUGIN_CLIENT_ID = '<authorized-oauth-client-guid>'
$env:SYNTHETIC_OWNER_ID = '<test-user-object-guid-in-that-tenant>'
$env:TLS_CERT_FILE = '<absolute-path-to-certificate-chain-pem>'
$env:TLS_KEY_FILE = '<absolute-path-to-private-key-pem>'
npm run start:mcp
```

The default `HOSTING_MODE=loopback` binds only to `https://127.0.0.1:8787`, requires TLS 1.2 or newer,
and reads tenant-specific OIDC metadata from Microsoft. Stop with Ctrl+C.
Do not disable certificate validation. This address is not reachable from
Copilot Chat. Don't expose the preview through a tunnel.

## Web PubSub preview

`DEVICE_MODE=local` is the default. `DEVICE_MODE=relay-preview` selects the
official Azure SDK and system-assigned managed identity instead of the in-process
device. It does not read `SYNTHETIC_OWNER_ID`. It requires the common API, plugin
and TLS settings plus the following deployment-specific values:

```ini
EDGE_CLIENT_ID=<separate-public-client-guid>
EDGE_EXTENSION_ID=<32-letter-installed-connection-preview-id>
DEVICE_DB_FILE=<absolute-private-path-outside-the-repo-ending-in-.sqlite>
SESSION_SIGNING_KEY_ID=https://<vault>.vault.azure.net/keys/<name>/<32-hex-version>
WEB_PUBSUB_ENDPOINT=https://<name>.webpubsub.azure.com
WEB_PUBSUB_TENANT_ID=<hosting-tenant-guid>
WEB_PUBSUB_AUDIENCE=<upstream-api-client-guid>
WEB_PUBSUB_PRINCIPAL_ID=<web-pubsub-managed-identity-object-guid>
```

**Not a live deployment recipe.** With the settings above the listener remains bound to loopback.
Azure cannot call it directly. Live testing needs an approved reachable HTTPS
ingress with matching host validation, managed identities, registrations and
consent. Validate token versions and claims in that tenant. Do not use real
queries, access tokens in URLs outside the SDK connection URL, or personal links.

| Route | Required credential | Behavior |
| --- | --- | --- |
| `POST /mcp` | Plugin delegated `Bookmarks.Read` | Select exactly one connected session for the validated tenant and user. |
| `POST /devices/challenge` | Edge delegated `Devices.Connect` | Submit `{action:"register",publicKey}` or `{action:"connect",deviceId}` for a single-use challenge. |
| `POST /devices/register` | Same Edge grant and ES256 proof | Submit `{challenge,proof}` for a persistent, owner-bound device ID and expiry. |
| `POST /devices/list` | Same Edge grant | Submit `{}` for the caller's active device IDs and expirations. |
| `POST /devices/revoke` | Same Edge grant | Submit `{deviceId}` even from a different device of that owner. Abort live calls and invalidate the registration. |
| `POST /relay/negotiate` | Same Edge grant and fresh ES256 proof | Submit `{challenge,proof,ephemeral}`. Return `{lease}` containing a signed WSS grant and public key material over HTTPS with `no-store`. No traffic keys are transmitted. |
| `OPTIONS /relay/events` | Exact Web PubSub request origin | Validate the webhook destination only; never process messages. |
| `POST /relay/events` | Web PubSub managed identity | Require v2 token with matching tenant, audience, principal object ID, `idtyp=app` and no delegated scope. Check origin, hub, event and connection. |

The app's [managed identity](https://learn.microsoft.com/azure/azure-web-pubsub/howto-use-azure-identity)
needs client token issuance, connect, targeted send and close rights only on the
intended service. For the opposite direction, configure [upstream identity](https://learn.microsoft.com/azure/azure-web-pubsub/howto-use-managed-identity)
with a dedicated audience and the optional `idtyp` access-token claim enabled
on that v2 resource API. Do not use the default Graph resource. The hosting
tenant can differ from the user tenant. The hub `browseriqpreview` uses
[simple text WebSockets](https://learn.microsoft.com/azure/azure-web-pubsub/concept-client-protocols)
and [CloudEvents](https://learn.microsoft.com/azure/azure-web-pubsub/reference-cloud-events)
for user `message` and system `disconnected`. No group joins or broadcasts.

Device POSTs accept JSON (2 KiB maximum) and have a separate 60/minute
per-principal budget. Only device endpoints accept the configured extension
origin and its preflight. Origin is not authentication. Use a local private
directory with restricted permissions and disk encryption for [Node SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html).
Use one process per store. Do not use an ephemeral container filesystem,
cloud-synced folder or this development store for production.

Use a dedicated, versioned P-256 signing key in [Azure Key Vault](https://learn.microsoft.com/azure/key-vault/keys/javascript-developer-guide-sign-verify-key).
The server uses managed identity and `CryptographyClient.signData("ES256", ...)`.
Scope signing rights to that key. No client secret, exported private key,
unversioned alias or local signing fallback. Treat the **entire signed lease as
sensitive**: the signature does not hide the WSS token. Keep clocks synchronized.

## Separate Edge connection preview

This is a developer build, **not an upgrade of the offline extension**.
For a configured test environment, set `ENTRA_TENANT_ID`, `ENTRA_API_AUDIENCE`,
`EDGE_CLIENT_ID` and `WEB_PUBSUB_ENDPOINT` as above. Obtain the signing version
and its public key from the trusted deployment operator, not the negotiation
response. `SESSION_SIGNING_PINS` is a JSON array of one or two public pins:
the Key Vault version, uncompressed SEC1 P-256 point (65 bytes, base64url
without padding), and a trusted cutoff in Unix milliseconds. Replace the
placeholders before running from the repository root:

```powershell
$env:API_ORIGIN = 'https://127.0.0.1:8787'
$env:SESSION_SIGNING_PINS = '[{"version":"<32-hex-version>","publicKey":"<base64url-point>","expiresAt":<unix-ms>}]'
npm run build:connection
```

1. In an empty Edge test profile, load `apps/edge-extension/dist-connection`
   unpacked. Keep its path stable. Set the server's `EDGE_EXTENSION_ID` to
   **this** extension's ID, not the offline popup's ID. Only the public build
   settings above are bundled. Do not add client secrets.
2. In the extension service worker console read `chrome.identity.getRedirectURL("callback")`.
   With authorization, register that exact HTTPS URL as an Entra SPA redirect
   for the separate tenant-specific Edge client. Request delegated
   `api://<api-client-guid>/Devices.Connect` and `openid` only. The API must
   issue v2 access tokens. Obtain any required administrator consent. This
   redirect is **not** the plugin's web redirect.
3. Choose **Connect with Microsoft**. Check the live redirect and
   [Entra SPA Origin/CORS requirements](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow)
   with that Edge build before relying on it. Do not bypass certificate
   checks, change to an implicit grant or add a secret if redemption fails.
   Loopback alone cannot receive live Web PubSub events; the worker requires
   an authenticated heartbeat before showing connected.
4. Pin BrowserIQ in the toolbar. A **1** badge indicates a pending request.
   Open the popup, check the operation and choose **Allow once** or **Decline**.
   There is no background approval. A missed deadline returns no results.
   The popup shows the last time this browser received confirmation from
   BrowserIQ for an approved reply. This does not confirm display in Chat.
   A lost or expired receipt can leave the time unchanged even if the reply arrived.
5. **Disconnect and revoke** stops reconnects. If revocation is pending,
   retry online with the same account or revoke from **Manage other devices**
   on another signed-in instance. This removes a device registration, not
   Microsoft account consent. A worker restart or expired token requires
   another explicit sign-in.

For a signing-key rollover, ship a build trusting the current and next public
versions with explicit expiry cutoffs, switch the server to the new version
before the old cutoff minus the five-minute lease lifetime, then retire the
old pin and key. A lease cannot outlive its pin. A lost or compromised signing
key requires disabling the key, terminating affected sessions and distributing
an updated trusted build. This is operator-managed rotation, not automatic
redistribution of trust.

The [worker](../edge-extension/src/worker.ts) uses synthetic links only. See
[security limitations](../../packages/security/README.md). For a test without
any app registrations or Azure resources, use `npm run test:browser` after
the default build instead.

## Container Apps preview

This is a separate, opt-in runtime configuration for the same synthetic relay
server. No resources are created at startup. Keep all relay settings above
**except** `TLS_CERT_FILE`, `TLS_KEY_FILE` and `DEVICE_DB_FILE`. Those three
must be absent. Use the same HTTPS origin in the extension and plugin.

```ini
HOSTING_MODE=container-apps
DEVICE_MODE=relay-preview
API_ORIGIN=https://api.example.invalid
DEVICE_TABLE_ACCOUNT=<storage-account-name>
```

The runtime requires the [platform-provided revision and port](https://learn.microsoft.com/azure/container-apps/environment-variables#built-in-environment-variables)
(`CONTAINER_APP_REVISION`, `CONTAINER_APP_PORT=8080`). Use
[HTTPS-only ingress](https://learn.microsoft.com/azure/container-apps/ingress-overview)
with **peer-to-peer TLS enabled** in the [Container Apps environment](https://learn.microsoft.com/azure/container-apps/ingress-environment-configuration).
Azure terminates the public TLS connection. The internal Node listener uses
HTTP on `0.0.0.0:8080`; never expose that port directly or as a second TCP
endpoint. Restrict access to the trusted ingress path. Require the exact
configured Host and `X-Forwarded-Proto: https` overwritten by ingress. These
checks alone do not secure a publicly exposed HTTP listener. Never derive
the origin from forwarded host headers. Verify both TLS boundaries before use.

Pre-create `BrowserIQDevices` in a dedicated Azure Storage account. Use
[Entra authorization](https://learn.microsoft.com/azure/storage/tables/authorize-access-azure-active-directory)
for the app's system-assigned identity with entity read/write/delete access
scoped to that table. Require HTTPS and TLS 1.2+; disable Shared Key access.
Missing storage fails startup rather than falling back to SQLite. A single
preview partition supports atomic, ETag-guarded changes to each owner's
eight-device roster, public-key reservations and revocation markers.
Expired devices cannot authorize requests. Hourly cleanup deletes expired
rows conditionally; it is not a substitute for operator retention controls.

Run **one active replica** and avoid overlapping traffic during revision
changes. Use a TCP startup/liveness probe on the internal target port.
This checks the listener, not service dependencies. Restart loses pending
calls and live routes, not durable registrations. No horizontal scaling or
real favorites until the release gates in the [architecture](../../docs/architecture.md) are met.

## Contract

Use [Streamable HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http.html)
at `POST /mcp` with an API access token in the Bearer header. Each request
has a new SDK server instance. Both per-request discovery and the older
`initialize` handshake are supported. The SDK can return JSON or SSE. No
persistent MCP session or GET event stream is needed. Protected resource
metadata is public at `GET /.well-known/oauth-protected-resource/mcp`.

| Read-only tool | Example arguments | Behavior |
| --- | --- | --- |
| `search_bookmarks` | `{"query":"Foundry","limit":5}` | 1-200 characters, no blank query; uses the same ranking as Edge |
| `list_bookmarks` | `{}` | Explicit list in tree order |
| `get_bookmark` | `{"id":"<id from a previous result>"}` | One opaque result handle, not an Edge ID |

Search and list accept 1-25 results (default 10). Successful calls return
`{ bookmarks: [{ id, title, url }], truncated }` in structured content and as
JSON text. No match is an empty array. Handles are random per synthetic
device session and expire in at most five minutes, on token expiry or restart.
Re-run a search to obtain new ones. In local mode, an authenticated user
other than the configured owner sees an offline device, never the owner's results.

The server validates [Entra access tokens](https://learn.microsoft.com/entra/identity-platform/access-tokens#validate-tokens)
with tenant-specific signing keys, RS256, issuer, audience, timestamps,
tenant, user, authorized client and delegated scope. Missing/invalid credentials
return 401; missing scope returns 403. No user/device selector is accepted
as a tool argument. Each principal has a per-process fixed-window budget of
60 authenticated MCP POSTs per minute. Request bodies are limited to 64 KiB and
serialized result data to 32 KiB before the MCP wrapper. The 20-second device
deadline also respects grant/session expiry. Client disconnect and device
disconnect cancel pending work. Responses prohibit caching.

This does **not** establish live Entra, plugin-host or relay compatibility.
Before connecting real devices, require the [approval, authenticated encryption
and routing gates](../../docs/architecture.md#implementation-sequence-and-acceptance-gates).
