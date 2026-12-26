# BrowserIQ Copilot plugin

Most people don't need this: upload the skill instead (see
[Try it](../../README.md#try-it)). Use the plugin to deploy BrowserIQ to an
organization through the Microsoft 365 admin center, or to test the skill as a
packaged app.

A skill-only Microsoft 365 Copilot plugin for BrowserIQ's OneDrive copy. It has
no server, connector, declarative agent or Microsoft Graph permission. The Edge
extension writes `BrowserIQ Favorites.md` to a OneDrive folder the user picks,
and this skill tells Copilot to answer favorites questions from that file with
the access the user already has.

| Path | Contents |
| --- | --- |
| `appPackage/manifest.json` | App manifest. Registers the skill in `agentSkills`. |
| `appPackage/skills/browseriq-favorites/SKILL.md` | Instructions Copilot loads when someone asks about their favorites. The extension build also ships this file for **Save skill file**. |
| `m365agents.yml`, `m365agents.local.yml` | Provisioning steps for the `dev` and `local` environments. |

## Try it yourself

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

## Limits

- Copilot finds the file through Microsoft 365 search, so a new or changed copy
  shows up only after OneDrive syncs it and search indexes it.
- The skill asks Copilot to ignore same-named files from other people, but
  Copilot chooses which file it reads.
- Favorite titles come from web pages. The file and the skill both mark them as
  data, which lowers but doesn't remove the risk of prompt injection.
