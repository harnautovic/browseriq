# BrowserIQ Copilot plugin

Most people don't need to work with this folder: the Edge extension's settings
page saves it as `BrowserIQ.zip`, ready to upload in Copilot (see
[Try it](../../README.md#try-it)). Use the steps below to deploy BrowserIQ to
an organization or to test changes as a provisioned app.

A skill-only Microsoft 365 Copilot plugin for BrowserIQ's OneDrive copy. It has
no server, connector, declarative agent or Microsoft Graph permission. The Edge
extension writes `BrowserIQ Favorites.md` to a OneDrive folder the user picks,
and this skill tells Copilot to answer favorites questions from that file with
the access the user already has.

| Path | Contents |
| --- | --- |
| `appPackage/manifest.json` | App manifest: the name BrowserIQ, the description, and the skill in `agentSkills`. |
| `appPackage/color.png`, `appPackage/outline.png` | BrowserIQ logo, 192 × 192 and 32 × 32 pixels. |
| `appPackage/skills/browseriq/SKILL.md` | Instructions Copilot loads when someone asks about their favorites. |
| `m365agents.yml`, `m365agents.local.yml` | Provisioning steps for the `dev` and `local` environments. |

The extension build (`apps/edge-extension/build.mjs`) turns `appPackage` into
`BrowserIQ.zip` with a fixed app ID and no environment suffix. WIQD provisioning
uses its own app ID for each environment instead.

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
