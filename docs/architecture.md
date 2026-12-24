# BrowserIQ architecture

**Proposal, not a deployed system.** The offline Edge popup and the separate
[MCP server](../apps/mcp-server/README.md) work independently. The
server uses synthetic data only. The diagram shows the intended remote system,
not a connection to the current popup.

```mermaid
flowchart TD
    Chat[Microsoft 365 Copilot Chat] --> Plugin[Standalone plugin: agentConnectors + OAuthPluginVault]
    Plugin <-->|Authenticated MCP Streamable HTTP| App[Node.js on Azure Container Apps]
    App -->|Managed identity| Vault[Azure Key Vault]
    App -->|Managed identity| Store[Azure Table Storage: device registrations only]
    App -->|Encrypted requests via HTTPS SDK| Relay[Azure Web PubSub]
    Relay -->|Encrypted responses via HTTPS CloudEvents| App
    Relay <-->|Encrypted messages over WSS| Edge[Edge MV3 extension]
    Edge -->|HTTPS enrollment and negotiation| App
    Edge -->|Read only| Favorites[Local Edge favorites]
```

The registration store belongs to the application, not the relay. Edge calls
the application directly over HTTPS for enrollment and negotiation. There is
no second WebSocket gateway, Graph file integration or declarative agent.

## Synthetic relay milestone

The [optional relay](../apps/mcp-server/README.md#web-pubsub-preview) is
isolated from the installed popup. It uses an in-memory registry with at most
eight leases per principal, 1,000 total and 16 pending requests per lease.
Each connection has a random route ID rather than a tenant ID or email.
The most recently negotiated live session wins for search/list. A returned
opaque handle routes subsequent gets to that session only. Only routing
metadata, expiring keys and in-flight correlation are needed by the relay
adapter, not a bookmark index.

Clients exchange encrypted heartbeats every 20 seconds. Three missed intervals,
a disconnect, an expired user grant or five minutes of session lifetime
invalidate the route. A new connection requires fresh negotiation and resets
the synthetic handles. The test client reconnects with jittered exponential
backoff; authorization refusal stops it. This is not an Edge service-worker
wake guarantee.

The separate [connection preview](../apps/mcp-server/README.md#separate-edge-connection-preview)
has no access to favorites. Its worker performs sign-in and proves possession
of a profile key. The development server stores registrations in private SQLite.
The [hosted configuration](../apps/mcp-server/README.md#container-apps-preview)
requires Azure Table Storage, not a container filesystem. Restart drops all challenges and routes but preserves the
registrations. Reconnecting replaces only that device's old session. Revoking
from any signed-in instance of the same account aborts outstanding requests and
prevents new leases for that registration.

Each negotiation binds the device's fresh public key to a single-use proof
and returns a [signed lease](../packages/security/README.md), not shared
traffic secrets. The preview requires **Allow once** for each request before
searching even its sample links. The standalone local server fixture has no
browser, so it cannot test approval and must remain synthetic.

## One request

1. The user asks explicitly, e.g. "Search my Edge bookmarks for MCP authentication."
   The standalone plugin describes only bookmark retrieval. Generate a static
   `mcpToolDescription` from `tools/list`. Test unrelated prompts as negatives.
   Descriptions and `readOnlyHint` are not proof of intent. Require a verifiable
   user confirmation bound to the exact invocation; until the host offers that,
   show a one-click, expiring approval in Edge. No approval means no lookup.
2. The application validates the delegated access token on every call, checks
   the tool schema, byte budget and rate limits, then resolves devices by the
   validated tenant and user. No caller-supplied identity or connection ID.
   Choose the user's preferred live device or most recently active eligible
   one; don't broadcast. Bind follow-up handles to the originating device.
3. Generate a fresh request ID, register a pending operation in memory, encrypt
   the request and send to that exact authenticated connection. The device
   verifies the session, request and approval before reading the current tree.
   Prune excluded subtrees before matching, including for direct lookups.
4. Return only bounded matches through an encrypted Web PubSub event. Authenticate
   the upstream service and verify the payload independently. Consume the matching
   pending operation once. The application decrypts and returns validated MCP
   structured content and a compatible text representation. Treat bookmark text
   as untrusted data, never instructions. Don't fetch URLs.
5. Budget 20 seconds end-to-end inside the app (WIQD requires under 30 seconds).
   Abort on client cancellation, expiry, revocation or disconnect. Discard late
   responses, never queue searches for reconnect. Distinguish denied, timed out,
   no matches and offline: "BrowserIQ can't access bookmarks until Edge is connected."

Use a single active revision and replica initially: webhook callbacks must reach
the process holding the pending request and session keys. Restart invalidates
sessions; reconnect and reauthenticate. Validate drain behavior before rollout;
scale-out requires owner-aware dispatch, not sticky HTTP sessions or stored results.

## Workspaces and dependencies

| Location | Responsibility | Dependencies |
| --- | --- | --- |
| `apps/edge-extension` | Offline popup or separate connection build | Offline: `chrome.bookmarks`, `chrome.storage.local`. Connection: `chrome.identity`, `oauth4webapi`, `idb-keyval`, Web Crypto and the relay package. |
| `packages/shared` | Read-only operations, folder traversal, ranking, bounds and result shapes | TypeScript, standard URL API |
| `apps/mcp-server` | HTTPS, device registration, authentication, strict tools and synthetic dispatch | Official [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk), `node:sqlite`, Zod, JOSE, `@azure/data-tables`, `@azure/identity`, `@azure/keyvault-keys`, `@azure/web-pubsub` |
| `packages/security` | Device proofs, signed leases, HPKE key establishment and JWE | `@hpke/core`, JOSE, Web Crypto, Zod. Independent review remains required. |
| `apps/copilot-plugin` | [Standalone offline package](../apps/copilot-plugin/README.md) with one OAuthPluginVault MCP connector | WIQD, Microsoft 365 manifest 1.31, static SDK tool catalog |
| [`infra`](../infra/azure/README.md) | Synthetic Azure pilot and self-hosting templates | Container Apps, registry, Web PubSub, Key Vault and device metadata table; no Front Door |
| `docs` | Design, privacy, development and rollout | No cloud account needed |

Build: npm workspaces, Node 24+, TypeScript, Chrome and Node types, esbuild.
Tests: Node test runner and Playwright Chromium with a temporary profile.
Install cloud SDKs only in the phases that use them.

## Implementation sequence and acceptance gates

1. Establish shared TypeScript contracts, trust boundaries, Git hygiene and CI.
2. Load the MV3 popup unpacked. Verify explicit local search, list, lookup,
   ranking, saved exclusions and failure handling with synthetic bookmarks.
3. Implement `search_bookmarks`, `list_bookmarks`, `get_bookmark` via the official
   SDK. Use stateless Streamable HTTP and synthetic devices only. Reject unknown
   fields and invalid or anonymous callers before dispatch. Test cancellation,
   bounded structured results, redaction and cross-tenant denial. Never expose raw
   local IDs remotely: issue opaque, user/device/session-scoped expiring handles.
4. Integrate Web PubSub with synthetic payloads. Test correlation, stale connections,
   duplicate events, disconnects and several devices. Verify worker wake and
   [WebSocket lifecycle](https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets)
   on supported Edge versions. Use non-content heartbeats, jittered backoff,
   expiring leases and fresh negotiation after sleep. Never assume an always-on worker.
5. Enroll with two independent Entra grants to one API. Test enterprise consent,
   wrong-account isolation, key possession, sign-out and server revocation.
6. Verify authenticated application encryption across browser and Node with test
   vectors, tamper/replay rejection, rekey and expiration. No real data before
   these controls and explicit approval are in place.
7. Use WIQD to create, validate and package a standalone plugin with a root
   `agentConnectors` entry. Compare packaged definitions to the server. Verify
   authenticated discovery, refresh, explicit calls and negative prompts in
   ordinary Chat in an authorized test tenant.
8. Finish onboarding, disconnect/revoke, accessibility, permission and log review,
   release tests and managed/self-hosted deployment from the same artifacts.

## Blockers to remote release

- The offline plugin has a non-routable endpoint and a placeholder credential
  reference. [WIQD requires Streamable HTTP](https://learn.microsoft.com/plugins/build-reuse-mcp-servers#work-iq-dev-tools).
  [Manifest support](https://learn.microsoft.com/plugins/configure-plugin-mcp-servers)
  doesn't prove tenant availability, admin consent, authenticated Chat behavior,
  confirmation evidence or sufficient time for a user to approve. Test all;
  fail closed on timeout. Do not fall back to anonymous access or an agent.
- Validate the packaged Edge redirect, Entra token exchange, tenant policy and
  actual account types before promising consumer accounts or cross-tenant support.
- Approve the encryption implementation, worker reliability and replica routing
  model before enabling remote data. See [security](security.md).
- Confirm hosting tenant and subscription GUID privately before Azure work.
  A subscription display label is not an ID. No resources are assumed.
