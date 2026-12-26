# BrowserIQ Copilot plugin

For personal use, [upload the plugin from the Edge extension](../../README.md#add-copilot-optional).
The ZIP contains the [manifest](appPackage/manifest.json), icons and one
[skill](appPackage/skills/browseriq/SKILL.md). It needs no connector, declarative
agent or additional Microsoft Graph permissions.

The download uses a fixed app ID. Multiple people uploading it in the same
tenant hasn't been tested. The project, privacy and license links require
repository access while the repository is private.

## Check the skill in Chat

Use synthetic favorites. With automatic use on, try "Find expenses in my Edge
bookmarks", then "Show more" and "Draft a meeting agenda". Only the first
request should use the skill. "Don't use BrowserIQ" and "How do I disable
BrowserIQ?" should also skip it. With automatic use off, select the skill
manually and try "expenses". Check which skill Chat used, not just the answer:
OneDrive search can find the file independently.

## Optional WIQD provisioning

You need the [WIQD CLI](https://github.com/microsoft/wiqd), signed in with the
Microsoft 365 account whose OneDrive holds the copy.

```powershell
wiqd plugin validate --mode source --env local --path apps/copilot-plugin
wiqd plugin provision --env local --path apps/copilot-plugin
```

Open the **Chat** install link that `provision` prints, then ask something like
"Find my Edge favorite about expense reports." Increase `version` in
`manifest.json` before you provision again; it must not start with `0`.

To remove it: `wiqd plugin delete --env local --path apps/copilot-plugin --yes`.
If WIQD reports that the title can't be found, delete the app in the
[Teams Developer Portal](https://dev.teams.microsoft.com/apps) instead.

WIQD uses a separate app ID per environment, not the fixed ID in the extension's
download. Source validation checks the project structure, not the skill's behavior.
