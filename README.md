<p align="center"><img src="assets/logo.svg" width="96" height="96" alt="BrowserIQ logo"></p>

# BrowserIQ

BrowserIQ is an intentionally simple productivity tool for enterprise teams.
Search your Microsoft Edge favorites locally or find a saved link from
ordinary Microsoft 365 Copilot Chat.

> Find my Edge favorites about expense reports.

**Local search works on its own.** The optional Copilot plugin uses a filtered
copy in your OneDrive. There's no BrowserIQ server, database or separate sign-in.

Tested with Microsoft Edge 159 on Windows 11 and OneDrive for work or school.
Your organization's policies determine whether you can install extensions
and use Copilot plugins.

## Start in Edge

**Have a Microsoft Edge Add-ons link for BrowserIQ?** Open it in Edge and
choose **Get** > **Add extension**. Skip the build below. Use only one
installation per Edge profile.

<details>
<summary>Install from GitHub instead</summary>

Install [Node.js 24 or later](https://nodejs.org/) with npm. Download and
extract the source (**Code › Download ZIP**) or clone this repository.
Open PowerShell in the folder containing `package.json` and run:

```powershell
npm ci
npm run build
```

Open `edge://extensions`, turn on **Developer mode**, choose **Load unpacked**
and select `apps/edge-extension/dist`. The build creates this folder locally.
Keep it in place.

</details>

BrowserIQ settings open automatically. Under **Search**, untick a folder
to hide it and its subfolders from local results. Open BrowserIQ from the
Edge toolbar and search by title, site or folder.
**For local search only, you're done.**

## Add Copilot (optional)

You'll need the OneDrive desktop app and a Microsoft 365 Copilot licence.
Copilot Chat (Basic) doesn't support skills.

**Nothing syncs by default.** In BrowserIQ settings, tick the folders you
want under **OneDrive**, or use **Select all**. Tick subfolders separately.
New folders start unticked, even inside a selected folder or after
**Select all**. New favorites saved directly in selected folders sync
automatically. Choose separately on each device.

1. Select **Choose OneDrive folder**. Create a private folder inside OneDrive
   just for BrowserIQ and allow editing. BrowserIQ keeps `BrowserIQ Favorites.md`
   up to date there. If an earlier setup is paused, review your selections
   and choose **Resume syncing** instead. The old copy remains until you
   resume or delete it.
2. Add BrowserIQ to Copilot **once**. If it's already there, skip this step.
   - **With a plugin link:** Open the link your organization sent you with
     your work account and choose **Add**.
   - **Without a link:** In BrowserIQ settings, expand **No plugin link?
     Install manually**, then choose **Save BrowserIQ plugin**. In Copilot,
     choose **Plugins › Add › Upload** and select `BrowserIQ.zip` as is.
     Don't upload the Edge extension or GitHub source ZIP.
3. Ask **"Find my Edge favorites about expense reports."** Microsoft 365
   search may take time to catch up. To use the file directly, type `/` and
   attach `BrowserIQ Favorites.md`.

If the plugin ZIP isn't accepted, choose **save just the skill file** and
[upload `SKILL.md`](https://learn.microsoft.com/plugins/build-copilot-chat-skills#upload-the-skill)
instead. Remove an older BrowserIQ skill before uploading a replacement. If you
work from the source, [`npm run plugin:update`](apps/copilot-plugin/README.md#optional-wiqd-provisioning)
installs the plugin and later updates it in place.

## Control what Copilot uses

- The copy includes all eligible favorites in selected folders, not just
  search results, with links as saved in Edge. Some sharing links grant
  access to whoever has them. BrowserIQ only [removes clear secrets](SECURITY.md#controls),
  such as access tokens and passwords in links, so leave folders with personal
  or confidential favorites unticked. Choose **View skipped and modified favorites**
  in settings to see what changed and why. This list stays on your device.
- The [skill](apps/copilot-plugin/appPackage/skills/browseriq/SKILL.md) asks
  Copilot to act only on a current BrowserIQ lookup or a request about your
  own Edge bookmarks. Opt-outs take priority. A mention or "show more" alone
  doesn't qualify. Copilot decides when to load the skill.
- For a search, Copilot shortlists up to 10 favorites and opens them with your
  existing access to check what they contain. It leaves out pages that don't
  fit and links the title of each remaining one to its page, with the site
  name shown. It can read SharePoint, OneDrive and Teams content and, if your
  organization allows web search, public pages. Apps with a separate sign-in
  are matched by title only.
- For manual use only, turn off
  [Let Copilot use this skill automatically](https://support.microsoft.com/en-us/microsoft-365-copilot/create-edit-skills-copilot)
  and select `browseriq` for each lookup. **Microsoft 365 search can still
  surface the file for unrelated prompts**, even without the skill.
- If the copy pauses, choose **Resume syncing**. To stop, choose **Stop and
  delete the copy** and check OneDrive. Uninstalling the extension alone
  leaves the file behind. OneDrive may retain earlier versions.

## Testing

After building, run `npm test`. For browser tests, run
`npx playwright install --no-shell chromium` once, then `npm run test:browser`.
The tests use synthetic favorites, not your Edge profile or live Copilot.

[Architecture](docs/architecture.md) | [Plugin](apps/copilot-plugin/README.md) |
[Privacy](docs/privacy.md) | [Security and reporting](SECURITY.md) |
[Changelog](CHANGELOG.md) | [MIT license](LICENSE)
