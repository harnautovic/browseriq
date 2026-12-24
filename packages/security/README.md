# Synthetic relay protection

**Synthetic data only.** [Session v2](src/session.ts) replaces the original
HTTPS transfer of symmetric keys. There is no legacy or plaintext fallback.

1. Each negotiation creates a fresh non-extractable P-256 ECDH private key
   in Edge. The [device proof](src/devices.ts) signs the public point with
   the API audience, action and single-use challenge. The server binds the
   challenge to the verified owner and registered device.
2. The server uses `@hpke/core` with [RFC 9180](https://www.rfc-editor.org/rfc/rfc9180.html)
   Auth mode, P-256/HKDF-SHA256, HKDF-SHA256 and the export-only AEAD.
   The server generates a new sender key pair per session. HPKE info is a
   SHA-256 digest of schema-ordered JSON containing the suite, signing
   version, API audience, session-salted owner digest, device and session
   IDs, expiry, WSS grant and both public keys.
3. A versioned Key Vault ES256 key signs those fields plus the HPKE
   encapsulation as compact JWS. Edge verifies the pinned version, signature,
   suite, audience, registration, fresh client key and expiry before using
   the URL. **The signed lease is not encrypted.** Return it only over
   authenticated HTTPS and never log it.
4. Both parties export independent 32-byte secrets with labels covering
   protocol, direction and the SHA-256 digest of the signed lease. They
   import these as non-extractable, single-purpose AES-GCM keys. `jose`
   generates fresh IVs for compact JWE (`dir`, `A256GCM`). The authenticated
   but visible header includes the lease digest, direction, sequence, expiry
   and, for tool traffic, opaque request ID. Device and session IDs, queries
   and results are encrypted. Neither the relay nor Key Vault needs plaintext
   bookmark data. **The MCP application does decrypt results.**
5. Accept authenticated sequence numbers once, including out-of-order
   deliveries. Match responses to a live request and exact deadline.
   Heartbeats must advance to renew liveness. The application permits at
   most 512 frames per direction and five minutes per session, bounded by
   the grant, device and signing pin. Exhaustion requires fresh negotiation;
   never resume keys or counters after disconnect.
6. The backend returns the same kind of encrypted receipt for an accepted
   reply or a denial using the [Web PubSub message response](https://learn.microsoft.com/azure/azure-web-pubsub/reference-cloud-events#user-event-message-for-the-simple-websocket-clients).
   The browser counts a receipt once, only for an approved reply it sent in
   this session with the same request ID and deadline. Receipts do not extend
   liveness, authorize retrieval or prove delivery to Copilot.

This is a classical suite, not post-quantum encryption. A future suite needs
an explicit new protocol identifier, trusted configuration, interoperability
tests and review. No real favorites until independent review of the
[trust model](../../docs/security.md), approval UI and live deployment.
