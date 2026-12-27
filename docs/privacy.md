# Privacy

## On this device

The popup reads your favorites through
[`chrome.bookmarks.getTree()`](https://developer.chrome.com/docs/extensions/reference/api/bookmarks)
only when you search or choose **Show all**. Settings reads them to list
folders and show the local filter review. Typing alone doesn't search. The permission would also
allow editing; BrowserIQ only reads.

BrowserIQ doesn't read cookies, history, passwords, open tabs or page
content. It doesn't load site icons, log searches or send telemetry, and its
pages can't open network connections (`connect-src 'none'`). Opening a result
visits that website in a new tab.

Stored locally:

- In [`chrome.storage.local`](https://developer.chrome.com/docs/extensions/reference/api/storage):
  the folder IDs excluded from search, those approved for OneDrive, and the
  copy status (a random setup ID, destination folder name, state, last update
  time, counts and a hash of the exported text).
- In IndexedDB: the handle to the folder you chose.

The extension doesn't save searches or keep a separate local database of
favorites. Removing it clears the settings, not the OneDrive file.

## The Copilot copy

The copy is off by default. **Search** and **OneDrive** are independent.
Each Edge profile starts with no OneDrive folders selected. Only favorites
directly inside folders you tick under **OneDrive** are eligible. **Select all**
ticks the folders that exist now. A new folder needs its own tick, even if
you already selected its parent or used **Select all**.

Choose a dedicated private destination. Setup stops if the folder already
contains `BrowserIQ Favorites.md`. Once enabled, BrowserIQ reads favorites
in the background. Each copied entry includes the title, link and selected
folder names. Changes to OneDrive selections update the file automatically.
Unticking the last folder removes the entries on the next successful write.
Your original favorites in Edge are unchanged.

It leaves out:

- favorites in unticked folders, and unticked ancestors' names;
- links that aren't `http` or `https`, or that contain a user name or password;
- entire favorites whose link paths look like private access links, such as
  password resets, Slack webhooks and private calendar feeds;
- query parameters with suspicious names or values and fragments that look
  sensitive. A filtered link may no longer work outside Edge.

The filter can't identify every secret in a link, title or folder name.
Sharing links can grant access themselves. The local review shows skipped
and modified favorites from selected folders, with reasons. BrowserIQ
doesn't save the list or include it in the file.

Earlier setups without explicit folder choices pause until you select
folders and choose **Resume syncing**. Pausing doesn't delete the existing
copy. Updating it doesn't remove earlier versions kept by OneDrive.

BrowserIQ can't check that the folder you choose is in OneDrive. If it is,
the OneDrive app uploads the file, and Microsoft 365 stores, indexes and
protects it under your organization's policies, like any other file you save.
Anyone you share the folder with can read it.

**Stop and delete the copy** stops syncing, forgets the folder and tries to
delete the file. If it remains in OneDrive, delete it there. OneDrive keeps
deleted files in its recycle bin for a while. Uninstalling the extension
does not delete the file.

## In Copilot

The skill asks Copilot to use the file only for explicit BrowserIQ lookups
or requests about your Edge bookmarks. That instruction doesn't control
Microsoft 365 search, which can surface the file for unrelated prompts even
if you disable automatic skill use. Your prompts, the parts of the file
Copilot uses and its answers are subject to Microsoft 365 privacy and retention
policies and may be kept after you delete the file.
