# BrowserIQ

Find your Microsoft Edge favorites from Microsoft 365 Copilot Chat.

BrowserIQ has two parts:

- **[Edge extension](apps/edge-extension):** search your favorites on this
  device, and optionally keep a filtered copy, `BrowserIQ Favorites.md`, in a
  OneDrive folder you choose.
- **[Copilot plugin](apps/copilot-plugin/README.md):** a skill-only Microsoft
  365 Copilot plugin that tells Copilot to answer favorites questions from that
  file, using the access you already have to your own OneDrive.

```mermaid
flowchart LR
    Favorites[Edge favorites] -->|read only| Extension[BrowserIQ extension]
    Extension -->|writes BrowserIQ Favorites.md| Folder[Your OneDrive folder]
    Folder -->|OneDrive sync and Microsoft 365 search| Copilot[Microsoft 365 Copilot Chat]
    Skill[BrowserIQ skill] -.->|tells Copilot how to read the file| Copilot
```

There's no BrowserIQ server, database, connector, sign-in or declarative
agent, and nothing for an administrator to approve. BrowserIQ itself never
connects to the internet; OneDrive uploads the file like any other file you save.

> **Status:** preview. The extension is loaded unpacked, and the plugin is
> provisioned per user with the WIQD CLI. See [limits](#limits).

## Try it

Use Node.js 24 or later with npm. From the repository root:

```powershell
npm ci
npm run build
```

1. **Load the extension.** Open `edge://extensions`, turn on **Developer mode**,
   choose **Load unpacked** and select `apps/edge-extension/dist`. See
   [Microsoft's sideloading guide](https://learn.microsoft.com/microsoft-edge/extensions/getting-started/extension-sideloading).
2. **Search locally (optional).** Open **BrowserIQ** from the toolbar, type a
   title, site or folder and choose **Search**. Under **Excluded folders**, tick
   folders you never want searched or copied.
3. **Turn on the Copilot copy.** In the popup choose **Set up**, then
   **Choose OneDrive folder**, and pick or create a folder inside OneDrive, for
   example `OneDrive - Microsoft › Documents › BrowserIQ`. When Edge asks, allow
   BrowserIQ to edit files there; **Allow every time** avoids a prompt after
   each restart. BrowserIQ rewrites the file a couple of seconds after your
   favorites or exclusions change.
4. **Add the plugin.** Follow the [plugin README](apps/copilot-plugin/README.md)
   to provision it and open its install link.
5. **Ask Copilot**, for example *"Find my Edge favorites about expense reports."*
   If the skill doesn't pick it up, select **BrowserIQ** under your skills, or
   type `/` and attach `BrowserIQ Favorites.md`.

To stop, choose **Stop and delete the copy** on the setup page. Removing the
extension leaves the file in OneDrive; delete it there if you no longer want it.

## Limits

- Copilot finds the file through Microsoft 365 search, so new changes can take
  a while to show up in answers.
- Copilot decides when to use a skill. In testing, it sometimes needed the
  skill to be selected explicitly.
- The file holds every favorite outside your excluded folders, not just the
  ones you ask about. Anyone you share the folder with can read it.
- Favorite titles come from websites. They are marked as data, which lowers but
  doesn't remove the risk of prompt injection.
- After an Edge restart without **Allow every time**, the copy pauses
  (a **!** on the icon) until you choose **Resume syncing**.

## Project guide

- [Architecture and design decisions](docs/architecture.md)
- [Privacy](docs/privacy.md) and [security](docs/security.md)
- [Development and testing](CONTRIBUTING.md)
- [Reporting security issues](SECURITY.md) and the [MIT license](LICENSE)
