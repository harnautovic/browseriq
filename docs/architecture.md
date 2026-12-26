# BrowserIQ architecture

## Goal and constraints

Let a person find their own Microsoft Edge favorites from ordinary Microsoft
365 Copilot Chat:

- without a declarative agent;
- without a BrowserIQ server or bookmark database;
- without any action by an IT or tenant administrator;
- with steps a nontechnical user can follow.

## Design

```mermaid
flowchart LR
    subgraph Device
        Tree[Edge favorites] -->|chrome.bookmarks, read only| Worker[Service worker]
        Popup[Popup: local search] --> Tree
        Settings[Settings: OneDrive folder and folder choices] --> Worker
        Worker -->|text| Offscreen[Offscreen document]
        Offscreen -->|File System Access| File[BrowserIQ Favorites.md in a OneDrive folder]
    end
    File -->|OneDrive client| OneDrive[(User's OneDrive)]
    OneDrive -->|Microsoft 365 search| Copilot[Copilot Chat]
    Skill[BrowserIQ skill] -.->|instructions| Copilot
```

### Edge extension (`apps/edge-extension`)

| File | Role |
| --- | --- |
| `popup.ts` / `popup.html` | Local search and **Show all**, plus the Copilot copy status. Reads the tree only when asked. |
| `settings.ts` / `settings.html` | Settings page, opened on install: choose the OneDrive folder, grant permission, update now, stop and delete, and choose which folders BrowserIQ can use. |
| `sync-worker.ts` | Service worker. Re-exports 2 seconds after any favorites or folder-choice change, on startup and on request. Skips the write when the content hash is unchanged. |
| `offscreen.ts` | Holds the folder handle and writes the file. A live document keeps Edge's per-session folder permission while no BrowserIQ page is open. |
| `sync-state.ts`, `exclusions.ts` | Shared state shapes, status text, the file name and storage helpers. |
| `style.css`, `icons/` | The early-2000s look shared by both pages, and the toolbar icons. The logo in `assets/logo.svg` is inlined into the pages at build time, because the content security policy allows no inline styles or images from elsewhere. |

The folder handle is kept in IndexedDB; status and the IDs of folders the user
unticked live in `chrome.storage.local`. The manifest asks only for `bookmarks`,
`storage` and `offscreen`, has no host permissions, and its content security
policy sets `connect-src 'none'`.

If Edge drops the folder permission (for example after a restart without
**Allow every time**), the copy pauses, the icon shows **!**, and the settings
page offers **Resume syncing**. Writes go through `createWritable`, which
replaces the file atomically on close.

### Export format (`packages/shared/src/bookmarks.ts`)

`exportFavorites` walks the tree, skips excluded subtrees and keeps only HTTP(S)
links without embedded credentials. `favoritesDocument` wraps the lines in a
short header that says the content is data, not instructions:

```text
- Title — <https://example.com/page> — Favorites bar / Work
```

- Query parameters whose names look like secrets (`token`, `session`, `sig`,
  `code`, …) are removed, as are fragments that carry values.
- Control and bidirectional characters are collapsed, Markdown punctuation is
  escaped, and titles are capped at 300 characters.

### Copilot plugin (`apps/copilot-plugin`)

A single
[agent skill](../apps/copilot-plugin/appPackage/skills/browseriq/SKILL.md)
in the [Agent Skills](https://agentskills.io/) format, wrapped in a skill-only
Microsoft 365 app package (`appPackage/manifest.json`, `agentSkills`). It has no
connector, API, OAuth configuration or Graph permission. A bare skill has no
display name or icon, and its `name` must be lowercase (`browseriq`); the app
manifest adds the name BrowserIQ and the logo, although Copilot Chat showed
neither for an uploaded package in testing. It reaches Copilot in one of
three ways:

- **Uploaded plugin (default).** The extension build packages `appPackage` as
  `dist/copilot/BrowserIQ.zip` with a fixed app ID, and the settings page
  offers it through **Save BrowserIQ plugin**. The user uploads it in Copilot
  under **Plugins › Add › Upload**. Copilot Chat accepts it and lists it as
  `browseriq`. This needs a Microsoft 365 Copilot licence but no app
  registration, CLI or administrator.
- **Personal skill (fallback).** The settings page also offers the bare
  `SKILL.md`, uploaded the same way, in case a tenant rejects the package.
- **Organization or WIQD deployment.** The same app package can be uploaded in
  the Microsoft 365 admin center, or provisioned with WIQD, which assigns its
  own app ID for each environment.

In every case:

- The description and instructions both require a fresh request to use
  BrowserIQ for a lookup or to consult the user's own Edge bookmarks. An
  opt-out takes precedence. Mentions, quoted requests and earlier turns don't
  count. If Copilot loads the skill anyway, it is told to skip the lookup
  silently and not reuse previous matches.
- The skill tells Copilot to look for `BrowserIQ Favorites.md` in the user's
  own OneDrive only, to treat titles as data, not to open links, and to answer
  with up to 10 matches grouped by folder.
- Copilot reads the file with the user's existing permissions.

## Why this design

Every route that sends requests to a BrowserIQ service needed something an
ordinary employee can't do in the Microsoft tenant. The remote MCP server,
Web PubSub relay, device registration and encryption layer that were built and
tested for those routes are archived on the `archive/remote-experiments` branch.

| Route | Result |
| --- | --- |
| Remote MCP server, no authentication | Works in Chat, but anyone could call it, so it is suitable only for public or synthetic data. |
| Remote MCP server with `OAuthPluginVault` and Entra ID | Blocked: user consent is turned off for the app's permissions, so sign-in stops at "Need admin approval". |
| Remote MCP server with `ApiKeyPluginVault` | Blocked: the tenant has reached its limit on API key registrations. |
| Local MCP server (`localMcpServer`, preview) | Blocked: needs Windows' experimental agentic features (`odr.exe`), which the test PC doesn't offer yet. Copilot in the browser can't start local servers at all. |
| **Extension → OneDrive file → skill** | **Works** with the user's own permissions. |

### Trade-offs against the original brief

- **More data leaves the device.** The whole filtered collection is in OneDrive,
  not only the matches for a request. Folder exclusions and link scrubbing are
  the controls; OneDrive protects the file like the user's other files.
- **No per-request trigger.** The copy is refreshed when favorites change, not
  when Copilot asks.
- **No application-level encryption.** Copilot has to read the file in plain
  text. TLS, OneDrive and Microsoft 365 handle transport and storage.
- **No device routing, sign-in or revocation inside BrowserIQ.** Stopping the
  copy deletes the file; OneDrive sharing and retention settings still apply.

## Workspaces

| Location | Contents | Dependencies |
| --- | --- | --- |
| `apps/edge-extension` | Manifest V3 extension | `@browseriq/shared`, `idb-keyval`; esbuild for bundling |
| `packages/shared` | Tree walk, local ranking, export format | None |
| `apps/copilot-plugin` | The skill, and a skill-only plugin project around it | [WIQD CLI](https://github.com/microsoft/wiqd) for plugin validation and provisioning |
| `assets`, `scripts` | Logo sources and the icon renderer (`npm run icons`) | Playwright Chromium |
| `docs` | Design, privacy and security | — |

Tooling: npm workspaces, Node.js 24+, TypeScript (strict), Node test runner
and Playwright Chromium with temporary profiles.

## Open questions

- How reliably Copilot picks the skill without it being selected, and how
  long Microsoft 365 search takes to reflect a changed file.
- Distribution without Developer mode, for example through Microsoft Edge
  Add-ons.
- Whether plugin or skill upload needs anything beyond a Microsoft 365 Copilot
  licence in tenants with stricter policies.
- Where Copilot shows the plugin's name and logo. Copilot Chat accepted
  `BrowserIQ.zip` (with placeholder `example.invalid` developer URLs) but
  listed only the skill name. It's untested whether several people in one
  tenant can upload packages with the same fixed app ID.
