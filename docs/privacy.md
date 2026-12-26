# Privacy

## On this device

The popup reads your favorites through
[`chrome.bookmarks.getTree()`](https://developer.chrome.com/docs/extensions/reference/api/bookmarks)
only when you search or choose **Show all**, and the settings page reads them
to list your folders. Typing alone doesn't search. The permission would also
allow editing; BrowserIQ only reads.

BrowserIQ doesn't read cookies, history, passwords, open tabs or page
content. It doesn't load site icons, log searches or send telemetry, and its
pages can't open network connections (`connect-src 'none'`). Opening a result
visits that website in a new tab.

Stored locally:

- In [`chrome.storage.local`](https://developer.chrome.com/docs/extensions/reference/api/storage):
  the IDs of folders you unticked, and the copy status (a random setup ID,
  folder name, state, last update time, number of favorites and a hash of the
  exported text).
- In IndexedDB: the handle to the folder you chose.

No search text, titles or links are stored by the extension. Removing the
extension clears these settings.

## The Copilot copy

The copy is off until you choose a folder. When it's on, BrowserIQ writes
`BrowserIQ Favorites.md` to that folder whenever your favorites or folder
choices change. The file contains, for every favorite in the folders you leave
ticked:

- the title, the link and the folder path.

It leaves out:

- favorites in unticked folders and their subfolders;
- links that aren't `http` or `https`, or that contain a user name or password;
- query parameters that look like secrets (for example `token`, `session`,
  `sig`, `code`) and link fragments that carry values.

BrowserIQ can't check that the folder you choose is in OneDrive. If it is,
the OneDrive app uploads the file, and Microsoft 365 stores, indexes and
protects it under your organization's policies, like any other file you save.
Anyone you share the folder with can read it.

**Stop and delete the copy** deletes the file and forgets the folder. OneDrive
keeps deleted files in its recycle bin for a while. Uninstalling the extension
does not delete the file.

## In Copilot

The BrowserIQ skill contains only instructions. It has no server, so nothing
is sent to BrowserIQ. When you ask about your favorites, Copilot reads the file
with your own permissions. Your prompts, the parts of the file Copilot uses and
its answers are handled under Microsoft 365 Copilot's privacy and retention
terms, which may keep them after you delete the file.
