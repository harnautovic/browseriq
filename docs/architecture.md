# BrowserIQ architecture

The Edge popup searches locally. Copilot never calls the extension. When you
enable syncing, the extension writes a filtered file and the OneDrive desktop
app uploads it independently of Copilot requests.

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

## Edge extension

- [Bookmarks](../apps/edge-extension/src/bookmarks.ts) skips excluded subtrees
  for local search. Export checks the immediate parent ID against the OneDrive
  selection instead. Only the copy uses the [export filter](../SECURITY.md#controls).
- [Settings](../apps/edge-extension/src/settings.ts) saves search exclusions,
  OneDrive approvals and sync status in `chrome.storage.local`. IndexedDB
  stores the directory handle. The review list is computed on demand from the
  current tree. Only the counts are saved.
- The [service worker](../apps/edge-extension/src/sync-worker.ts) checks for
  changes on startup, install, manual update, OneDrive selection changes and
  two seconds after the last bookmark change. A missing or invalid approval
  list pauses writes for review. An explicitly empty list clears the entries.
  Hashing the body rather than the timestamp avoids unnecessary writes.
- The [offscreen document](../apps/edge-extension/src/offscreen.ts) keeps the
  folder handle alive for the session and writes the file with `createWritable`.
  If permission lapses, the toolbar shows **!** and settings offers **Resume syncing**.

## Copilot plugin

`BrowserIQ Favorites.md` contains an update time, count and one line per favorite:

```text
- Title — https://example.com/page — Favorites bar / Work
```

The [skill](../apps/copilot-plugin/appPackage/skills/browseriq/SKILL.md)
instructs Copilot to find that file using the user's existing permissions,
treat its contents as data, shortlist up to 10 favorites, check the pages it
can open with the user's access and return the matches as clickable title
links with their site names.
There is no BrowserIQ backend or dedicated agent.

## Build notes

- Run the [build](../README.md#start-in-edge) and [tests](../README.md#testing)
  from the repository root. Under `apps/edge-extension`, the [build script](../apps/edge-extension/build.mjs)
  writes the same extension to `dist` and `BrowserIQ-Edge.zip`.
  For [Edge Add-ons](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension),
  submit `BrowserIQ-Edge.zip` with **Availability > Hidden**. Hidden means
  unlisted, not restricted to your organization. Keep the listing URL out
  of the public repo.
- Edge Add-ons rejects nested archives. **Save BrowserIQ plugin** creates
  `BrowserIQ.zip` locally from the bundled manifest, icons and skill on demand.
  The standalone `copilot/SKILL.md` is also available offline. Send any
  [shared plugin link](../apps/copilot-plugin/README.md) separately.
- Run `npm run icons` with Playwright Chromium after editing the [SVGs](../assets).
- After changing dependencies, run
  `npm install --package-lock-only --omit-lockfile-registry-resolved` to keep
  the lockfile independent of the local npm registry.
