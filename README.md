<p align="center"><img src="assets/logo.svg" width="96" height="96" alt="BrowserIQ logo"></p>

# BrowserIQ

BrowserIQ is a small productivity tool for enterprise teams. It's intentionally
simple: find links you saved in Microsoft Edge without leaving the browser
or your regular Microsoft 365 Copilot Chat.

> Find my Edge favorites about expense reports.

The [Edge extension](apps/edge-extension) searches locally. If you want to use
Copilot, the extension also keeps a filtered copy of your favorites in a
OneDrive folder you choose. A [skill](apps/copilot-plugin/appPackage/skills/browseriq/SKILL.md)
tells Copilot how to search that file using your existing Microsoft 365 access.
There's no BrowserIQ server, database or separate sign-in.

Tested with Microsoft Edge 159 on Windows 11 and OneDrive for work or school.
Your organization's policies determine whether you can load extensions and
upload Copilot plugins.

## Try it

Use Node.js 24 or later with npm. From the repository root:

```powershell
npm ci
npm run build
```

1. **Load the extension.** Open `edge://extensions`, turn on **Developer mode**,
   choose **Load unpacked** and select `apps/edge-extension/dist`. See
   [Microsoft's sideloading guide](https://learn.microsoft.com/microsoft-edge/extensions/getting-started/extension-sideloading).
   BrowserIQ's settings page opens on first install.
2. **Choose folders.** Under **Folders BrowserIQ can use**, untick any folders
   you don't want searched or copied. Do this before turning on the copy.
3. **Search locally.** Open BrowserIQ from the Edge toolbar and search by
   title, site or folder. For local search only, stop here.

### Add Copilot (optional)

You'll need a Microsoft 365 Copilot licence. Copilot Chat (Basic) doesn't
support skills.

1. In BrowserIQ settings, select **Choose OneDrive folder**, pick a private
   folder inside OneDrive and allow editing. **Allow every time** avoids a
   permission prompt after restarting Edge.
2. Choose **Save BrowserIQ plugin**. In Copilot, remove any older BrowserIQ
   skill, then choose **Plugins › Add › Upload** and select `BrowserIQ.zip`
   without unzipping it. In testing, Chat listed it as `browseriq` without
   the logo. If the ZIP isn't accepted, use **save just the skill file** and
   [upload `SKILL.md`](https://learn.microsoft.com/plugins/build-copilot-chat-skills#upload-the-skill)
   instead. Repeat the upload to update the plugin.
3. Ask Copilot to find a favorite. If needed, select `browseriq` explicitly
   or type `/` and attach `BrowserIQ Favorites.md`.

## Privacy and limits

- The copy includes favorites from **all folders you leave ticked**, not
  just search results. Untick sensitive folders before syncing. BrowserIQ
  [filters links](docs/security.md#controls) but can't catch every secret.
  Anyone you share the folder with can read the copy.
- Changes sync automatically, but Microsoft 365 search can take time to catch up.
- Copilot decides when to load a skill. For each lookup, ask BrowserIQ directly,
  select it with a search term, or ask to search your own Edge bookmarks.
  The skill tells Copilot to skip opt-outs, passing mentions and vague
  follow-ups like "show more". For manual selection only, turn off
  [Let Copilot use this skill automatically](https://support.microsoft.com/en-us/microsoft-365-copilot/create-edit-skills-copilot)
  for `browseriq`. Then select it even when asking about Edge bookmarks.
- Because the file is in your OneDrive, Microsoft 365 search can still surface
  it for unrelated prompts, even when the skill isn't used.
- If Edge pauses the copy after a restart, choose **Resume syncing**.
  To stop, choose **Stop and delete the copy** and check OneDrive. Uninstalling
  the extension alone doesn't delete the file.

## Testing

After building, run `npm test`. For browser tests, run
`npx playwright install --no-shell chromium` once, then `npm run test:browser`.
The tests use synthetic favorites, not your Edge profile or live Copilot.

[Architecture](docs/architecture.md) | [Plugin](apps/copilot-plugin/README.md) |
[Privacy](docs/privacy.md) | [Security](docs/security.md) |
[Report a security issue](SECURITY.md) | [Changelog](CHANGELOG.md) | [MIT license](LICENSE)
