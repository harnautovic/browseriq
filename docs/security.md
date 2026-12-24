# Security design and trust boundaries

The current popup is local only. The separate [synthetic preview](../packages/security/README.md)
implements authenticated key establishment and per-request approval for sample
links only. It has not had independent protocol review or live cloud validation.
The following remote controls are release requirements, not claims about
functionality already implemented.

## Identities and authorization

- Separate Entra clients, one BrowserIQ API. Edge uses interactive OIDC and
  [authorization code with PKCE S256](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow),
  state, nonce and the exact registered extension redirect. Use
  [`identity.launchWebAuthFlow`](https://learn.microsoft.com/microsoft-edge/extensions/developer-guide/api-support),
  not `getAuthToken`, a client secret or browser profile identity. Request only
  sign-in and device management scope. Validate CORS and redirect type in Edge.
- Independently register the plugin OAuth client with the web redirect
  `https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect`. Use delegated
  bookmark read scope. Register OAuth in Developer Portal; only the configuration
  `referenceId` goes into `agentConnectors[].toolSource.remoteMcpServer.authorization`
  with `type: OAuthPluginVault`. [Entra does not offer DCR](https://learn.microsoft.com/microsoft-365/copilot/extensibility/plugin-authentication-oauth).
  No Graph permissions, shared tokens or pairing codes. Explain admin approval
  when consent is blocked; never widen scopes to work around it.
- Use a maintained validator, trusted tenant metadata and rotating JWKS. Check
  signature and allowed algorithm, issuer/tenant match, allowed tenant, API audience,
  lifetime, delegated scope and expected client (`azp` for v2) per route. Reject ID
  tokens and app-only tokens on user routes. Use validated
  [`(tid, oid)`](https://learn.microsoft.com/entra/identity-platform/claims-validation),
  not email or client-specific `sub`. Different guest/home identities never merge.
- Generate a non-extractable device signing key per profile in Web Crypto; store
  the CryptoKey in IndexedDB. Require a fresh, single-use signed server challenge
  at registration and renewal. Scope the store to owner, random device ID,
  public key/version, expiry and revocation state. No queries, URLs or results.
  A compromised endpoint or malicious extension update is outside this protection.

### Implemented in the isolated connection preview

The worker uses `oauth4webapi` with an interactive tenant-specific code flow.
It checks the redirect, state, issuer, client, nonce and RS256 ID token signature.
Only the API access token goes to BrowserIQ. No refresh token is requested.
Tokens stay in worker memory; the worker stops after at most one hour or on
earlier token/registration expiry. Suspension can require another sign-in.

The server pins each random 256-bit challenge to the validated owner, operation
and proposed public key or registered device ID for at most 60 seconds. It
consumes that entry before asynchronous signature verification. The compact
ES256 JWS signs the challenge with protected type, API audience and operation.
Every new lease requires a fresh proof and a valid Edge grant. Up to eight
active registrations per account expire after 30 days. Revocation invalidates
the key for the remainder of the registration; new enrollment with a fresh
key is still possible with an authorized Edge grant. This is proof of key
possession, not hardware attestation or protection against a stolen grant
being used to enroll a new device. Keep the development registry private and
single-process. The hosted registry uses managed identity, atomic conditional
updates and expiring key reservations. A failed durable revocation must be
retried even if the current route was closed. Never log Table request URLs,
row keys or SDK error bodies: they can contain owner or device identifiers.

## Relay and sessions

After validation and proof of possession, issue a short-lived connection URL
with a random route identity and no client join/publish-to-group privileges.
Never log token URLs. Use [managed identity and least-privilege data actions](https://learn.microsoft.com/azure/azure-web-pubsub/howto-use-azure-identity)
for the service SDK. Require [managed identity on the upstream webhook](https://learn.microsoft.com/azure/azure-web-pubsub/howto-develop-eventhandler);
verify issuer, audience, exact service principal, hub and connection binding.
An origin handshake is not authentication. Mark a connection eligible only
after device proof and session establishment, not on socket open alone.

Enforce short application leases independent of socket token expiry, bounded by
the API grant and registration. On expiry or revocation invalidate pending calls,
close connections and discard session keys. Disconnect immediately disables
local access and reconnect, clears credentials and requests server revocation;
report offline revocation as pending, never as confirmed. Support revocation
from another signed-in device. Check registration again before releasing results.

## Content protection

Treat Web PubSub as able to observe routing, timing and size and to reorder,
drop or replay traffic. It must not learn query, bookmark or folder content.
Do not enable message capture, retained payloads or offline delivery.

The preview uses [RFC 9180 HPKE Auth and export-only mode](https://www.rfc-editor.org/rfc/rfc9180.html#section-5.3)
with DHKEM(P-256, HKDF-SHA256) and HKDF-SHA256. The device signs its fresh
public key with its enrollment key. The service signs a short-lived lease
using a versioned Key Vault key; the browser trusts only public keys pinned
at build time. `jose` handles AES-256-GCM with random IVs over
[Web Crypto](https://www.w3.org/TR/WebCryptoAPI/) and [Node](https://nodejs.org/api/webcrypto.html).
See [wire protocol and limitations](../packages/security/README.md) and
[operator-managed signing rotation](../apps/mcp-server/README.md#separate-edge-connection-preview).

Signing in is not consent to a search. The worker shows the operation through
the extension popup, never a web page. The toolbar badge shows only a count.
One local decision ID is valid for one pending invocation. A concurrent request
is declined rather than replacing a visible prompt. Denial, timeout, worker
loss and socket closure never grant approval. This does not prove user intent
in Copilot or that the live host allows enough time for an approval.

Authenticate version/suite, opaque owner binding, device, session, key version,
direction, request ID, expiry and sequence as associated data. Verify against
local expected context, not just supplied headers. Reject duplicates, expired
messages, wrong directions, unexpected replies and downgrades. Rotate on
reconnect, time or message budget, whichever comes first; never resume a lost
counter. Keep ephemeral private keys in memory. Version and rotate signing
keys with a bounded verification overlap. Require independent protocol review,
interop and negative tests before shipping. No plaintext fallback.

**The MCP application sees plaintext** and passes selected results to Copilot.
It is not end-to-end encryption to the user. Restrict observability to aggregate
counts, durations and coarse error codes. Disable body, URL/query, token, header,
exception payload and trace capture across app, proxies and diagnostics.

## Transport decision

Require HTTPS/WSS, TLS 1.2 minimum and prefer TLS 1.3. Start without Front Door
to avoid an extra paid termination point. Reconsider Standard for global ingress
or hybrid negotiation, Premium if private origin networking warrants it. Both
support [hybrid TLS key exchange policies](https://learn.microsoft.com/azure/frontdoor/tls-key-exchange-policy).
Prefer X25519MLKEM768 where negotiated with a compatible TLS 1.3 client; test
actual handshakes. The Standard policy includes it but does not guarantee it.
Restrict direct origin access if using Front Door. It terminates client TLS and
can see MCP content. Its policy does not protect the separate origin connection,
direct WSS, webhook, identity, Key Vault or application key exchanges. Assess
each independently. The implemented P-256 suite is classical, not post-quantum.

In [Container Apps mode](../apps/mcp-server/README.md#container-apps-preview)
the trusted HTTPS ingress terminates TLS and can see MCP content. Peer-to-peer
TLS must separately protect environment traffic. The application cannot
verify the platform encryption policy from request headers. Verify this
setting and isolation of the internal HTTP port before allowing a pilot.
