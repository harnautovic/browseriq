# Contributing to BrowserIQ

Use Node.js 24+ and npm from the repository root. The workspace lockfile
omits registry URLs so contributors can use their configured npm registry.
When changing dependencies, regenerate it with
`npm install --package-lock-only --omit-lockfile-registry-resolved`.

```powershell
npm ci
npm run build
npm test
npx playwright install --no-shell chromium
npm run test:browser
```

`npm run build` type-checks the workspace, bundles the extension with esbuild
and copies the manifest and pages into `apps/edge-extension/dist`. Rebuild and
reload the extension in Edge after edits.

## Tests

- **`npm test`** runs `apps/edge-extension/test/bookmarks.test.ts` against
  `packages/shared`: folder IDs and exclusions, keyword ranking and limits,
  URL filtering, and the OneDrive export format (secret stripping and escaping).
- **`npm run test:browser`** needs a build first. It loads `dist` into
  [Playwright Chromium](https://playwright.dev/docs/chrome-extensions) with a
  temporary profile, creates only synthetic favorites and blocks the network.
  - The popup test covers reading only on request, search, list and
    persistent exclusions.
  - The sync test replaces the native folder picker with an origin-private
    folder. It checks the filtered file, skipped rewrites when nothing
    changed, updates after favorite and exclusion changes, that corrupt
    settings never overwrite the copy, the popup status, and that stopping
    deletes the file and clears all state. It fails on any network request.

The tests don't cover Edge permission prompts or restarts, the OneDrive
client, Microsoft 365 search or Copilot. Never point them at a personal profile.

## Manual Edge check

Use a separate Edge profile with a few synthetic favorites, including a
nested folder.

1. Load `apps/edge-extension/dist` unpacked and confirm **Search** and
   **List favorites** work. Exclude the parent folder, reopen the popup and
   check that its favorites are gone; then include it again.
2. Choose **Set up**, then **Choose OneDrive folder**, pick an empty test folder
   and allow editing. Check that `BrowserIQ Favorites.md` appears and is
   rewritten a few seconds after you add, rename or exclude a favorite.
3. Restart Edge. With **Allow every time** the copy keeps updating; otherwise
   the icon shows **!** until you choose **Resume syncing**.
4. Choose **Stop and delete the copy** and confirm the file is gone.

## Copilot plugin

The plugin is validated and provisioned with the
[WIQD CLI](https://github.com/microsoft/wiqd); see the
[plugin README](apps/copilot-plugin/README.md). Increase `version` in
`apps/copilot-plugin/appPackage/manifest.json` before provisioning again; it
must not start with `0`. Source validation doesn't check `SKILL.md`, so test
skill changes in Copilot with a test file of synthetic favorites.

## Rules

- Keep changes focused and include tests for new behavior.
- Keep browser permissions minimal. Any network access, new permission or new
  data in the export needs a privacy review and updates to
  [privacy](docs/privacy.md) and [security](docs/security.md).
- CI needs no cloud credentials and must not provision anything.
- Never include exports, personal URLs, tenant identifiers, access tokens or
  real screenshots in changes, issues or reports.
- Don't commit `env/.env.*` files, generated plugin packages or app IDs.
  Git ignore rules don't protect files that are already tracked.
- Before publishing source, review `git ls-files --cached --others --exclude-standard`
  and the staged diff. Check the Git author and committer identities before
  the first commit: names and email addresses become part of public history.
  Use a [GitHub no-reply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
  if the configured address should stay private.
