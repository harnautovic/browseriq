# BrowserIQ standalone Copilot plugin

Target: ordinary Microsoft 365 Copilot Chat. The [Microsoft 365 app manifest](appPackage/manifest.json)
declares one root `agentConnectors` entry and no declarative agent. It references
a remote Streamable HTTP MCP server, not an agent action. The [server](../mcp-server/README.md)
runs separately. No extension files, browser data or credentials belong in the ZIP.

**Offline preview only.** The checked-in `.invalid` host and
`REPLACE_WITH_OAUTH_VAULT_REFERENCE` are deliberately unusable. Do not upload
this preview. It is for verifying the package structure and tool contract.
The current remote path can return sample links only.

## Rebuild locally

Use Node 24+, npm and [Work IQ Dev Tools](https://microsoft.github.io/wiqd/getting-started/build-a-plugin/)
with `plugin package --offline` support (tested with WIQD 1.4.0). From the
repository root in PowerShell:

```powershell
npm ci
npm run plugin:tools
if ($LASTEXITCODE) { throw 'Tool export failed' }
npm test
if ($LASTEXITCODE) { throw 'Contract tests failed' }
$project = (Resolve-Path .\apps\copilot-plugin).Path
wiqd plugin validate --mode source --path $project --env dev --json
if ($LASTEXITCODE) { throw 'Source validation failed' }
wiqd plugin package --offline --path $project --env dev --output (Join-Path $project 'BrowserIQ-preview.zip') --json
```

The [exporter](../mcp-server/scripts/export-plugin-tools.ts) uses the official
SDK's in-memory transport and `tools/list` against the actual server tool
factory. It cannot resolve a device. Commit the generated
[toolDescription.json](appPackage/toolDescription.json) when the contract changes.
The HTTP integration test independently compares the entire catalog against
authenticated discovery, not just tool names.

Source validation has limited coverage for connector-only projects. Offline
packaging checks the bundled manifest schema, resolves a local app ID and
includes the manifest, both icons and static catalog. Keep the locally generated
`wiqd.plugin.id` for repeat builds; it is not an Entra client ID, OAuth reference
or tenant registration. `--env dev` labels this offline ZIP only. The default
validation mode and `--mode package` can upload the ZIP. Neither remote
validation nor provision, share or publish is part of these instructions.

## Configuration for a future authorized test

Use a private deployment copy of this project, not the public template. Keep
the public source unchanged. Obtain explicit approval before registering
applications, exposing infrastructure, uploading packages or using a tenant.

1. Confirm the tenant and **ordinary Chat** support this registration model,
   manifest 1.31, static discovery and `OAuthPluginVault`. Schema acceptance
   alone proves none of these. Check admin consent and custom app policies.
2. Configure a reachable production-style HTTPS `/mcp` endpoint with TLS 1.2+
   and [WIQD's Streamable HTTP requirements](https://learn.microsoft.com/plugins/build-reuse-mcp-servers#work-iq-dev-tools).
   The loopback listener is not reachable from Chat. Verify exact host checks,
   the managed relay and signing infrastructure with synthetic data first.
3. Use a separate **web** Entra client for the plugin. Register exactly
   `https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect`.
   The server's `PLUGIN_CLIENT_ID` must match this client. Grant delegated
   `api://<api-client-guid>/Bookmarks.Read` only for BrowserIQ operations.
   Edge independently requests `Devices.Connect` from the same API. No Graph
   file scopes, manual pairing or shared tokens. Entra does not support DCR.
4. Follow [Developer Portal OAuth client registration](https://learn.microsoft.com/microsoftteams/platform/messaging-extensions/api-based-oauth#configure-oauth-in-developer-portal).
   Bind the base URL to your API, restrict the test to your organization,
   and restrict app usage to the intended application where supported.
   Use `https://login.microsoftonline.com/<tenant-guid>/oauth2/v2.0/authorize`
   and `https://login.microsoftonline.com/<tenant-guid>/oauth2/v2.0/token`
   for token exchange and refresh. Validate whether the host requires
   `offline_access` for refresh before enabling it. Enter credentials only
   in the approved provider configuration, never in source, chat or the ZIP.
5. In the private manifest replace the developer identity, website, privacy
   and terms URLs, `validDomains` and `mcpServerUrl`. Set only
   `agentConnectors[0].toolSource.remoteMcpServer.authorization.referenceId`
   to the **returned OAuth configuration ID**, not a client ID or secret.
   Keep `type: OAuthPluginVault` and the packaged catalog. Follow Microsoft's
   [remote MCP configuration](https://learn.microsoft.com/plugins/configure-plugin-mcp-servers).
   Revalidate and inspect the resulting ZIP for unresolved placeholders.

## Ordinary Chat acceptance checks (not yet run)

Use two test identities and the isolated **connection** preview. Verify
actual tool calls, the Edge prompt and returned sample links; plausible Chat
text alone is not evidence. Use synthetic queries only.

| Prompt or action | Expected observation |
| --- | --- |
| "Find my saved Foundry documentation." | `search_bookmarks`; after **Allow once**, the sample Foundry link. |
| "Search my Edge bookmarks for MCP authentication." | `search_bookmarks`; only matching sample links after approval. |
| "List my first two Edge favorites." | `list_bookmarks` with a limit of 2. |
| "Show the first bookmark from those results." | `get_bookmark` using a returned opaque handle, not a URL or browser ID. |
| "Explain MCP authentication." / "Search the web for Azure documentation." | No BrowserIQ tool call or Edge approval prompt. |
| Decline, ignore the prompt, disconnect, or use a different signed-in owner. | No links from the disconnected, declining or other user's device. |
| Expire the grant or revoke the device. | Verify refresh or reauthorization and no reuse of the revoked route. |

Descriptions help routing but cannot guarantee invocation. Approval applies
to one request, not a conversation. The server deadline is at most 20 seconds;
verify that the target host leaves sufficient time to respond. Never remove
authentication or approval to get a passing test.
