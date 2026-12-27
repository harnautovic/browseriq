# BrowserIQ Copilot plugin

Use a BrowserIQ plugin link from your organization or
[upload the plugin from the Edge extension](../../README.md#add-copilot-optional), not both.
The ZIP contains the [manifest](appPackage/manifest.json), icons and one
[skill](appPackage/skills/browseriq/SKILL.md). It needs no connector, declarative
agent or additional Microsoft Graph permissions.

The download uses a fixed app ID. For a team, share one plugin with the
intended users and send the resulting **Chat** link. The install link from
provisioning alone doesn't grant other people access.

## Check the skill in Chat

Use synthetic favorites. With automatic use on, try "Find expenses in my Edge
bookmarks", then "Show more" and "Draft a meeting agenda". Only the first
request should use the skill. "Don't use BrowserIQ" and "How do I disable
BrowserIQ?" should also skip it. With automatic use off, select the skill
manually and try "expenses". Check which skill Chat used, not just the answer:
OneDrive search can find the file independently.

## Optional WIQD provisioning

WIQD installs the plugin once and then updates it in place, so you don't need to
remove and re-upload a ZIP. You need the [WIQD CLI](https://github.com/microsoft/wiqd),
signed in with the Microsoft 365 account whose OneDrive holds the copy. Remove an
uploaded BrowserIQ first, so you don't have two.

```powershell
npm run plugin:update
```

The first run creates the plugin. Open the **Chat** link it prints, choose
**Add**, then ask something like "Find my Edge favorite about expense reports."
Run it again after you change `SKILL.md` or the manifest. Copilot rejects an
update that reuses a version, so the script first raises `TEAMS_APP_VERSION` in
`env/.env.local` (untracked; created if missing). Then it runs
`wiqd plugin validate --mode source` and `wiqd plugin provision` for the
`local` environment. The repository and the ZIP keep the `package.json` version.

To remove it: `wiqd plugin delete --env local --path apps/copilot-plugin --yes`.
If WIQD reports that the title can't be found, delete the app in the
[Teams Developer Portal](https://dev.teams.microsoft.com/apps) instead.

WIQD uses a separate app ID per environment, not the fixed ID in the extension's
download. Source validation checks the project structure, not the skill's behavior.
