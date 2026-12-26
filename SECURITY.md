# Security

## Report a vulnerability

Only the latest source on `main` is supported. Use **Security > Report a
vulnerability** on GitHub if available. Otherwise, ask the maintainers for
a private channel without posting technical details publicly.

Include the affected version, browser version, impact and minimal reproduction
using synthetic favorites. Never attach real bookmarks, tokens, profile files,
tenant details or unredacted logs. If you suspect misuse, choose **Stop and
delete the copy** in BrowserIQ's settings, then remove the extension.

## Controls

- **Edge.** BrowserIQ requests `bookmarks`, `storage` and `offscreen`. The
  bookmarks permission allows edits, but BrowserIQ only reads favorites.
  There are no host permissions or content scripts. All code is bundled
  locally and `connect-src 'none'` blocks network requests from the extension.
  Keep the unpacked extension in a location only trusted people can edit.
- **Folder access.** Edge grants read/write access to the folder you choose.
  Use a dedicated, private folder. Setup checks for `BrowserIQ Favorites.md`
  and stops if it already exists. While syncing, BrowserIQ replaces that file
  and **Stop and delete the copy** tries to remove it. Don't repurpose it.
  If access expires, syncing pauses until you grant permission again.
- **OneDrive.** The file is plain text so Copilot can read it. BrowserIQ
  can't verify the folder's location or sharing settings. OneDrive and
  Microsoft 365 control access, encryption and retention. See [Privacy](docs/privacy.md).

### What the [export filter](apps/edge-extension/src/bookmarks.ts) removes

- Favorites outside explicitly approved OneDrive folders. Approval never
  extends to subfolders. An earlier setup without approvals pauses for review.
- Non-HTTP(S) links and URLs with embedded usernames or passwords.
- Entire favorites with likely private access paths, such as password resets
  and one-time sign-ins, recognized Slack webhooks and private calendar feeds,
  or paths or fragments that can't be decoded.
- Query parameters with suspicious names or values, and fragments containing
  `=` or suspicious values. Checks include Teams meeting passcodes, bearer
  credentials, JWT-like strings and long opaque values. When a title repeats
  the exact URL, the filtered URL replaces it.

Recognized SharePoint, OneDrive, Google Docs and GitHub commit identifiers
are exempt from the long-value check on specific paths, not across the site.
BrowserIQ can't tell whether a sharing link grants access. Keep the copy
private. The filter can miss secrets or break legitimate links. Titles and
folder names aren't generally scanned for secrets. Earlier copies may remain
in OneDrive history.

### Copilot limits

BrowserIQ escapes Markdown punctuation in titles and folder names, collapses
control and bidirectional characters and caps each label at 300 characters.
The file header and [skill](apps/copilot-plugin/appPackage/skills/browseriq/SKILL.md)
tell Copilot to treat favorites as data, not instructions.

The skill asks Copilot to use only your own OneDrive copy for a current
lookup and to respect opt-outs. These instructions aren't access controls:
Copilot can still choose the wrong file or follow misleading text. Microsoft
365 search can find the copy even when automatic skill use is off.
