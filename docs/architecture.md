# BrowserIQ architecture

## Goal and constraints

Let a person find their own Microsoft Edge favorites from ordinary Microsoft
365 Copilot Chat:

- without a declarative agent;
- without a BrowserIQ server or bookmark database;
- using existing Microsoft 365 access, subject to the organization's policies;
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

- The [export filter](security.md#controls) skips suspicious paths rather than
  changing the destination. It removes suspicious query parameters and
  fragments. Local search still returns the original links.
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
  under **Plugins › Add › Upload**. In testing, Chat listed it as `browseriq`
  without the logo. This route needs no app registration or CLI.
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

Using OneDrive avoids a separate service, device registration and sign-in.
The trade-off is that OneDrive stores the whole filtered collection, not just
the results of a lookup. The extension updates the file when favorites change,
independently of Copilot requests. OneDrive sharing and retention policies apply.

## Workspaces

| Location | Contents | Dependencies |
| --- | --- | --- |
| `apps/edge-extension` | Manifest V3 extension | `@browseriq/shared`, `idb-keyval`; esbuild for bundling |
| `packages/shared` | Tree walk, local ranking, export format | None |
| `apps/copilot-plugin` | The skill, and a skill-only plugin project around it | [WIQD CLI](https://github.com/microsoft/wiqd) for plugin validation and provisioning |
| `assets`, `scripts` | Logo sources and the icon renderer (`npm run icons`) | Playwright Chromium |
| `docs` | Design, privacy and security | — |

After changing dependencies, run
`npm install --package-lock-only --omit-lockfile-registry-resolved` to keep
the workspace lockfile independent of the local npm registry.
