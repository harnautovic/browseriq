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

`npm run build` type-checks the workspace, bundles the extension with esbuild,
inlines `assets/logo.svg` into the popup and settings pages, and copies the
manifest, stylesheet and icons into `apps/edge-extension/dist`. Rebuild and
reload the extension in Edge after edits.

The logo sources are in `assets`. After changing them, run `npm run icons` to
regenerate the extension icons and the plugin's `color.png` and `outline.png`
(it uses Playwright Chromium), and check the 16-pixel icon by eye.

## Tests

- **`npm test`** runs `apps/edge-extension/test/bookmarks.test.ts` against
  `packages/shared`: folder IDs and exclusions, keyword ranking and limits,
  URL filtering, and the OneDrive export format (secret stripping and escaping).
- **`npm run test:browser`** needs a build first. It loads `dist` into
  [Playwright Chromium](https://playwright.dev/docs/chrome-extensions) with a
  temporary profile, creates only synthetic favorites and blocks the network.
  - The popup test checks that the settings page opens on install, then covers
    reading only on request, search, **Show all**, and folder choices on the
    settings page that persist and apply to the popup.
  - The settings test replaces the native folder picker with an
    origin-private folder. It checks that **Save BrowserIQ plugin** downloads
    a valid `BrowserIQ.zip` (manifest, icons and skill, matching the sources)
    and that the skill-file link downloads the same `SKILL.md`. It also covers
    the filtered file, skipped rewrites when nothing changed, updates
    after favorite and folder changes, that corrupt settings never overwrite
    the copy, the status light in the popup and settings, and that stopping
    deletes the file and clears all state. It fails on any network request.

The tests don't cover Edge permission prompts or restarts, the OneDrive
client, Microsoft 365 search or Copilot. Never point them at a personal profile.

## Manual Edge check

Use a separate Edge profile with a few synthetic favorites, including a
nested folder.

1. Load `apps/edge-extension/dist` unpacked and check that the settings page
   opens. In the popup, confirm **Search** and **Show all** work. In settings,
   untick the parent folder, reopen the popup and check that its favorites are
   gone; then tick it again.
2. In settings choose **Choose OneDrive folder**, pick an empty test folder
   and allow editing. Check that `BrowserIQ Favorites.md` appears and is
   rewritten a few seconds after you add, rename or untick a favorite.
3. Restart Edge. With **Allow every time** the copy keeps updating; otherwise
   the icon shows **!** until you choose **Resume syncing**.
4. Choose **Stop and delete the copy** and confirm the file is gone.
5. Check the popup and settings in both light and dark mode.

## Copilot skill and plugin

The skill lives in `apps/copilot-plugin/appPackage/skills/browseriq`. Its
`name` must be lowercase letters, digits and hyphens, and match the folder;
people see the manifest's `name.short` (BrowserIQ) and icons instead.

The extension build packages `apps/copilot-plugin/appPackage` as
`dist/copilot/BrowserIQ.zip`: the manifest with a fixed app ID (`PLUGIN_ID` in
`apps/edge-extension/build.mjs`) and no environment suffix, the two icons and
the skill. It also copies the skill to `dist/copilot/SKILL.md`. The settings
test unzips the download and compares it with the sources. To try a change,
upload the new `BrowserIQ.zip` in Copilot (**Plugins › Add › Upload**) and
test it with a file of synthetic favorites.

Check skill selection in Copilot Chat, not just the answer. With automatic
use on, try these prompts without preselecting the skill:

- **Use:** "Use BrowserIQ to find expenses" and "Find expenses in my Edge bookmarks".
- **Skip:** "How do I disable BrowserIQ?", "Don't use BrowserIQ to search my
  Edge favorites", "Translate 'Use BrowserIQ to find expenses' into French",
  "Show my favorites" and "What's the expenses portal URL?".
- **Same chat:** After a successful lookup, try "Show more" and then
  "Draft a meeting agenda". Neither should invoke the skill or reuse its results.

With automatic use off, confirm that an Edge bookmark request alone doesn't
select the skill, then manually select it and try "expenses". If Chat doesn't
show which skill it used, mark selection as unverified; OneDrive search can
find the file independently.

The same project is validated and provisioned with the
[WIQD CLI](https://github.com/microsoft/wiqd); see the
[plugin README](apps/copilot-plugin/README.md). Increase `version` in
`apps/copilot-plugin/appPackage/manifest.json` before uploading or
provisioning again; it must not start with `0`. Source validation doesn't
check `SKILL.md`.

## Rules

- Keep changes focused and include tests for new behavior.
- Keep browser permissions minimal. Any network access, new permission or new
  data in the export needs a privacy review and updates to
  [privacy](docs/privacy.md) and [security](docs/security.md).
- CI needs no cloud credentials and must not provision anything.
- Never include exports, personal URLs, tenant identifiers, access tokens or
  real screenshots in changes, issues or reports.
- Don't commit `env/.env.*` files, generated plugin packages or app IDs that
  WIQD provisions. The fixed `PLUGIN_ID` of the downloadable package in
  `apps/edge-extension/build.mjs` is intentional.
  Git ignore rules don't protect files that are already tracked.
- Before publishing source, review `git ls-files --cached --others --exclude-standard`
  and the staged diff. Check the Git author and committer identities before
  the first commit: names and email addresses become part of public history.
  Use a [GitHub no-reply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
  if the configured address should stay private.
