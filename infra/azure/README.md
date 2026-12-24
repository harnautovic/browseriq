# Azure pilot and self-hosting

The [synthetic server](../../apps/mcp-server/README.md) defaults to loopback.
It also supports an explicit [Container Apps runtime configuration](../../apps/mcp-server/README.md#container-apps-preview).
The [subscription template](../main.bicep) and [server image](../../Dockerfile)
are for a **synthetic-only pilot**, not a verified deployment. Neither the
offline popup nor the local tests need any cloud resources. Do not upload the
offline plugin ZIP or give the networked extension bookmark permission.

## Validation without Docker Desktop

The [ordinary development tests](../../CONTRIBUTING.md) use Node.js and do
not require a container engine. Compile and [check the vault](check-vault.mjs)
locally with Bicep CLI and Node.js 24+:

```powershell
bicep build .\infra\main.bicep --no-restore --stdout | node .\infra\azure\check-vault.mjs
```

The template enables [purge protection](https://learn.microsoft.com/azure/key-vault/general/soft-delete-overview)
and grants the app identity read/sign on one key. It does not seed secrets.
Do not remove protection or give the deployer
[Secrets Officer](https://learn.microsoft.com/azure/key-vault/general/rbac-guide)
to satisfy a generic onboarding check. Resolve conflicting requirements with
the checker owner before deploying. This local check does not evaluate inherited
roles, Azure Policy, or the permissions of a live identity.

Choose either route to run the same [image check](check-image.mjs):

- **GitHub, no local installation:** after approval to publish, place the
  [manual workflow](../../.github/workflows/check-image.yml) on the public
  repository's default branch. Select **Actions > Check server image > Run
  workflow** on the reviewed branch. The job skips private and internal
  repositories. [Standard hosted runners are free for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
  The check does not run on pushes or pull requests, publish an image or deploy.
- **Optional Windows setup:** only if your organization approves it, use the
  [Podman CLI](https://podman.io/docs/installation) with Microsoft's
  [WSL 2](https://learn.microsoft.com/windows/wsl/about). WSL supplies Linux;
  Podman builds and runs containers. No desktop application is needed. With
  the CLI installed, use `podman machine list`. If there is no machine, run
  `podman machine init` once to download and create one. Start the default
  machine with `podman machine start` if stopped. From the repository root:

  ```powershell
  podman info
  node .\infra\azure\check-image.mjs
  ```

  If you started a dedicated machine, `podman machine stop` stops it afterward.

The build downloads the Node base image and npm dependencies. Both smoke-test
containers run without networking or credentials. They check that the image
runs as non-root and its default command rejects missing hosted settings.
This is not a live Azure connectivity test.

[Azure Container Registry Tasks](https://learn.microsoft.com/azure/container-registry/container-registry-quickstart-task-cli)
can also build without a local engine, but registry and build usage can incur
charges. Do not send an unfiltered repository to a remote builder. Use a
clean staging directory containing **only** the [allowlisted files](../../.dockerignore)
and the ignore file itself. Exclude local notes, configurations, tests,
browser builds, Git metadata, private sessions and environment files.

## Before provisioning

For either deployment model, use the same server image and extension source:

1. Confirm the hosting directory and subscription GUID, region, budget and
   consent administrators independently of the Chat tenant. Obtain approval.
2. Register the API and two clients as described in the [security design](../../docs/security.md).
   Keep IDs and endpoints in deployment-specific configuration, not a public
   fork. Store signing keys in Key Vault; use managed identity for Azure APIs.
   Configure the [versioned signing key and trusted public pins](../../apps/mcp-server/README.md#separate-edge-connection-preview)
   independently. Signing never requires exporting a private key.
3. Confirm region, compute and service quotas, allowed resource types, tags,
   global names, and provider registrations (`Microsoft.App`, `Microsoft.Storage`,
   `Microsoft.KeyVault`, `Microsoft.ContainerRegistry`, `Microsoft.SignalRService`).
   Validate custom role and assignment rights. Do not auto-register providers.
   Confirm policy permits authenticated public service endpoints; this template
   does not provide private endpoints. Review mandatory diagnostics for headers,
   query strings, row keys, WSS grants and payloads. No log sink is requested.
4. Configure one HTTPS API origin and the allowed WSS origin for the extension
   build. Register the corresponding redirect and [plugin OAuth configuration](../../apps/copilot-plugin/README.md#configuration-for-a-future-authorized-test).
   Self-hosters must own those registrations, keys and domains.
5. Validate with synthetic data before authorizing any real access. Package with
   WIQD and obtain separate approval for tenant installation and distribution.

## Two stages, only after explicit approval

Copy [main.parameters.json](../main.parameters.json) **outside the repository**.
The resource names are public examples, not a deployment configuration.
The zero expiry is intentionally invalid. Set `keyExpiresAt` to a future Unix
timestamp in **seconds**, set the rollout tags and use approved unique names. Keep
these values stable for both stages. Use an explicitly selected subscription
and the same region for subscription deployment metadata and the new group.
Review a subscription-scope what-if before each stage; stop on unexpected
resources, replacements, policy changes or broader permissions.

1. **Bootstrap once.** With `containerImage: "bootstrap"` and `clients: null`,
   the [pilot module](pilot.bicep) creates the registry, environment, table,
   signing key and relay. A digest-pinned placeholder has no ingress, no
   client settings, no hub callback and [no in-container identity access](https://learn.microsoft.com/azure/container-apps/managed-identity).
   [Assignments](access.bicep) grant the system identity registry pull, device
   entity access on one table, read/sign on one key and direct connection
   operations on one relay. No Key Vault secrets are seeded or needed.
   Wait for RBAC propagation. Verify the returned origin, relay endpoint and
   versioned signing key. Distribute its trusted **public** pin with the
   [separate connection build](../../apps/mcp-server/README.md#separate-edge-connection-preview).
2. **Activate.** Build the reviewed Linux image in ACR as `browseriq` and
   record its immutable manifest digest. Set `containerImage` to the 64
   lowercase hex digits **without** `sha256:`. Set `clients.value` as below
   using actual IDs, never a client secret. Reapply the same template. The app
   receives the platform port and revision; HTTPS ingress routes to internal
   8080. The hub sends only `message` and `disconnected` events to
   `/relay/events` using its own managed identity. Confirm the webhook
   validation handshake and actual heartbeat before exercising the tools.

```json
{
  "userTenantId": "<user-directory-guid>",
  "apiAudience": "<delegated-API-guid>",
  "edgeClientId": "<public-client-guid>",
  "pluginClientId": "<separate-web-client-guid>",
  "extensionId": "<32 letters a through p>",
  "callbackAudience": "<hosting-directory-callback-API-guid>",
  "signingKeyVersion": "<32 lowercase hex digits>"
}
```

The [callback API](https://learn.microsoft.com/azure/azure-web-pubsub/howto-use-managed-identity)
must expose `api://<callbackAudience>` in the hosting tenant, issue v2
tokens with `idtyp=app`, and allow the relay principal. Verify the GUID
audience, `oid`, `azp`, issuer and absence of delegated scopes. A separate
user tenant is possible. Keep the plugin OAuth vault registration out of ARM.

## Operations and limits

Use one serving revision and one replica. Drain calls before updates;
restarts drop pending operations, handles and sessions but not registrations.
Roll back to a previously approved digest and still-trusted key version,
**not** bootstrap. TCP probes check the listener only; separately test
signing, Table access, reconnect, denial and cross-user isolation.
Coordinate [key rollover](../../apps/mcp-server/README.md#separate-edge-connection-preview)
before expiry. Purge protection deliberately prevents immediate reuse of a
deleted vault name for 90 days. Review custom roles and assignments during
teardown, and obtain explicit approval before deleting anything.

The Web PubSub free tier is insufficient for ten devices over an eight-hour
day: a pulse and acknowledgement every 20 seconds model 28,800 outbound
[billing units](https://learn.microsoft.com/azure/azure-web-pubsub/concept-billing-model)
before tool calls. Budget for one Standard unit and the minimum running
replica even outside working hours. Check current prices and actual usage.

Illustrative derived settings only, not consumed by the offline build:

```ini
API_ORIGIN=https://api.example.invalid
ENTRA_TENANT_ID=<tenant-guid>
ENTRA_API_AUDIENCE=<api-client-guid>
EDGE_CLIENT_ID=<public-client-guid>
PLUGIN_CLIENT_ID=<oauth-client-guid>
WEB_PUBSUB_ENDPOINT=https://<name>.webpubsub.azure.com
SESSION_SIGNING_KEY_ID=https://<name>.vault.azure.net/keys/<name>/<32-hex-version>
```

Loopback uses Node TLS 1.2 or later. Hosted mode requires HTTPS-only ingress
and environment peer-to-peer encryption, not a public Node port. Verify the actual TLS
policy on every managed hop separately. Front Door is not a prerequisite.
If introduced, assess [hybrid TLS 1.3 on the client-facing domain](https://learn.microsoft.com/azure/frontdoor/tls-key-exchange-policy);
the Standard key exchange policy includes `X25519MLKEM768` but does not
guarantee selection or change the origin or Web PubSub connections.
