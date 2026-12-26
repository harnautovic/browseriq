<p align="center"><img src="assets/logo.svg" width="96" height="96" alt="BrowserIQ logo"></p>

# BrowserIQ

Find your Microsoft Edge favorites from Microsoft 365 Copilot Chat.

BrowserIQ has two parts:

- **[Edge extension](apps/edge-extension):** search your favorites on this
  device, and optionally keep a filtered copy, `BrowserIQ Favorites.md`, in a
  OneDrive folder you choose.
- **[Copilot plugin](apps/copilot-plugin/README.md):** the BrowserIQ name and
  logo plus a [skill](apps/copilot-plugin/appPackage/skills/browseriq/SKILL.md)
  that tells Copilot to answer favorites questions from that file, using the
  access you already have to your own OneDrive. The extension saves it as
  `BrowserIQ.zip`, and you upload it to Copilot once. Organizations can deploy
  the same plugin centrally instead.

```mermaid
flowchart LR
    Favorites[Edge favorites] -->|read only| Extension[BrowserIQ extension]
    Extension -->|writes BrowserIQ Favorites.md| Folder[Your OneDrive folder]
    Folder -->|OneDrive sync and Microsoft 365 search| Copilot[Microsoft 365 Copilot Chat]
    Skill[BrowserIQ plugin with its skill] -.->|tells Copilot how to read the file| Copilot
```

There's no BrowserIQ server, database, connector, sign-in or declarative
agent, and nothing for an administrator to approve. BrowserIQ itself never
connects to the internet; OneDrive uploads the file like any other file you save.

> **Status:** version 1.1, tested with Microsoft Edge 159 on Windows 11 and
> OneDrive for work or school; Copilot Chat accepts the 1.1 plugin upload. The
> extension is loaded unpacked and the plugin is uploaded to Copilot by hand.
> See [limits](#limits) and the [changelog](CHANGELOG.md).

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
2. **Turn on the Copilot copy.** On the settings page (or from the toolbar
   popup's **Set up** button) choose **Choose OneDrive folder**, and pick or
   create a folder inside OneDrive, for example
   `OneDrive - Microsoft › Documents › BrowserIQ`. When Edge asks, allow
   BrowserIQ to edit files there; **Allow every time** avoids a prompt after
   each restart. BrowserIQ rewrites the file a couple of seconds after your
   favorites or folder choices change.
3. **Choose folders (optional).** Under **Folders BrowserIQ can use**, untick
   folders you never want searched or copied.
4. **Search locally (optional).** Open **BrowserIQ** from the toolbar, type a
   title, site or folder and choose **Search**, or choose **Show all**.
5. **Add BrowserIQ to Copilot.** In BrowserIQ's settings choose
   **Save BrowserIQ plugin**; Edge saves `BrowserIQ.zip`. Don't unzip it. In
   Copilot, select **Plugins**, choose **Add › Upload** and pick that file. If
   you added an older BrowserIQ skill, delete it first. Copilot Chat lists it
   by its skill name, `browseriq` (skill names must be lowercase), and in
   testing didn't show the logo. If Copilot won't take the ZIP, choose
   **save just the skill file** in settings and upload that `SKILL.md` the same
   way; see
   [Microsoft's guide](https://learn.microsoft.com/plugins/build-copilot-chat-skills#upload-the-skill).
   To deploy BrowserIQ to a whole organization instead, see the
   [plugin README](apps/copilot-plugin/README.md).
6. **Ask Copilot**, for example *"Find my Edge favorites about expense reports."*
   If Copilot doesn't use BrowserIQ, type `/` and attach
   `BrowserIQ Favorites.md`.

To stop, choose **Stop and delete the copy** in BrowserIQ's settings. Removing
the extension leaves the file in OneDrive; delete it there if you no longer
want it.

## Limits

- Plugins and skills need a Microsoft 365 Copilot licence; Copilot Chat
  (Basic) can't use them.
- An uploaded plugin doesn't update itself. After updating BrowserIQ, save and
  upload `BrowserIQ.zip` again.
- Copilot finds the file through Microsoft 365 search, so new changes can take
  a while to show up in answers.
- Copilot decides when to load a skill. For each lookup, ask BrowserIQ directly,
  select it with a search term, or ask to search your own Edge bookmarks.
  The skill tells Copilot to skip opt-outs, passing mentions and vague
  follow-ups like "show more". For manual selection only, turn off
  [Let Copilot use this skill automatically](https://support.microsoft.com/en-us/microsoft-365-copilot/create-edit-skills-copilot)
  for `browseriq`. Then select it even when asking about Edge bookmarks.
- Because the file is in your OneDrive, Microsoft 365 search can still surface
  it for unrelated prompts, even when the skill isn't used.
- The file holds every favorite in the folders you leave ticked, not just the
  ones you ask about. Anyone you share the folder with can read it.
- Favorite titles come from websites. They are marked as data, which lowers but
  doesn't remove the risk of prompt injection.
- After an Edge restart without **Allow every time**, the copy pauses
  (a **!** on the icon) until you choose **Resume syncing**.

## Project guide

- [Architecture and design decisions](docs/architecture.md)
- [Privacy](docs/privacy.md) and [security](docs/security.md)
- [Development and testing](CONTRIBUTING.md) and the [changelog](CHANGELOG.md)
- [Reporting security issues](SECURITY.md) and the [MIT license](LICENSE)
