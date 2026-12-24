# Contributing to BrowserIQ

Use Node.js 24+ and npm from the repository root. The workspace lockfile
omits registry URLs so contributors can use their configured npm registry.
When changing dependencies regenerate it using
`npm install --package-lock-only --omit-lockfile-registry-resolved`.

```powershell
npm ci
npm run build
npm test
npx playwright install --no-shell chromium
npm run test:browser
```

The build checks TypeScript, bundles the popup with esbuild and copies the
manifest and UI into `apps/edge-extension/dist`. Rebuild and reload the
extension in Edge after edits. The Node tests cover shared retrieval and
the [MCP HTTP endpoint](apps/mcp-server/README.md) with synthetic signed tokens.
The browser tests require the build first. [Playwright Chromium](https://playwright.dev/docs/chrome-extensions)
uses a temporary profile, creates only synthetic favorites and runs the popup
offline. The connection test builds a second unpacked extension in a temporary
directory with synthetic configuration. It simulates the interactive redirect,
OIDC discovery, signed ID token and device API, including a failed revocation.
A test-only socket bridge exercises toolbar prompts and encrypted receipts
in the installed worker. Another browser test drives all three tools with
an in-memory MCP client through the relay and the browser approval UI,
including denial, disconnect and expired handles. Tests generate disposable
P-256 signing keys instead of contacting Key Vault. Web PubSub SDK calls
use a local test transport. No preview settings are needed
for CI. Do not point tests at a personal profile. This does not certify Edge
worker lifetimes, the actual Entra redirect or a live tenant.

To exercise hosted registration transactions without Azure, point
`AZURITE_TABLE_MAIN` at an installed [Azurite](https://github.com/Azure/Azurite)
`dist/src/table/main.js` (tested with 3.38.0) and run
`node --test apps/mcp-server/test/tables.integration.ts`. The test launches
its own in-memory Table emulator on a random loopback port with a disposable
account, not a configured storage connection. It checks concurrent enrollment,
revocation, ownership, expiry and missing storage. It cannot validate Azure RBAC.

When changing MCP tool descriptions, schemas or annotations, run
`npm run plugin:tools` before `npm test` and review the catalog diff.
The authenticated HTTP test checks the public plugin template and catches
stale metadata. [Local WIQD packaging](apps/copilot-plugin/README.md#rebuild-locally)
is separate from CI and does not require provisioning.

For a manual Edge check, use an empty test profile. Save two web favorites
with a common keyword, one in a nested folder. Confirm Search finds both,
exclude the parent folder, reopen the popup and verify Search and List each
show only the other favorite. Uncheck the parent and repeat.

Keep changes focused and include tests for new behavior. Never include
exports, personal URLs, tenant identifiers, access tokens or real screenshots
in changes or reports. Keep browser permissions minimal. New network access
requires a privacy review and updates to the threat model. CI needs no cloud
credentials and must not publish or provision resources.

The optional [server image check](infra/azure/README.md#validation-without-docker-desktop)
uses Podman locally or a manual public GitHub Actions run. Neither Docker
Desktop nor a local container engine is required for the tests above.

Before publishing source, review `git ls-files --cached --others --exclude-standard`
and the staged diff. Keep the public [Azure parameters](infra/main.parameters.json)
and [plugin manifest](apps/copilot-plugin/appPackage/manifest.json) as examples.
Use separate private copies for real resource names, IDs, endpoints and OAuth
configuration. Do not commit generated plugin telemetry IDs, local npm settings,
bookmark exports or deployment artifacts. Git ignore rules do not protect files
that are already tracked. Check the Git author and committer identities before
the first commit: their names and email addresses are part of public history.
Use a [GitHub no-reply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
if the configured address should stay private.
