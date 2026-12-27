# Security

## Report a vulnerability

Only the latest source on `main` is supported.
[Report a vulnerability privately on GitHub](https://github.com/harnautovic/browseriq/security/advisories/new).
If you can't use the form, ask the maintainers for a private channel.
Don't post technical details publicly.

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

Links are copied exactly as saved in Edge, apart from clear secrets:

- Favorites outside explicitly approved OneDrive folders. Approval never
  extends to subfolders. An earlier setup without approvals pauses for review.
- Non-HTTP(S) links and URLs with embedded usernames or passwords.
- Entire favorites with a sign-in token (JWT) anywhere in the link, also when
  percent-encoded, recognized Slack webhooks and private calendar feeds.
- Query parameters named `token`, `access_token`, `id_token`, `refresh_token`,
  `client_secret`, `secret`, `password`, `passwd`, `pwd` or `api_key`, session
  IDs (`session_id`, `session_token`, `session_key`, `JSESSIONID`, `PHPSESSID`
  and `;jsessionid=` in the path), sign-in codes (a long `code` next to
  `state`), storage signatures (`sig`, `signature`,
  `X-Amz-Signature`/`Credential`/`Security-Token`,
  `X-Goog-Signature`/`Credential`), Teams meeting passcodes and values
  containing a JWT. Fragments with these are removed. When a title repeats
  the exact URL, the filtered URL replaces it.

BrowserIQ doesn't guess whether other IDs in a link are secret. Guessing broke
ordinary SharePoint, Power BI and Viva Engage links. Sharing links, document
IDs and tracking parameters are copied as saved. Some sharing links grant
access to whoever has them, so keep the copy private and leave folders with
personal or confidential favorites unticked. Titles and folder names aren't
scanned for secrets. Earlier copies may remain in OneDrive history.

### Copilot limits

BrowserIQ escapes Markdown punctuation in titles and folder names, collapses
control and bidirectional characters and caps each label at 300 characters.
The file header and [skill](apps/copilot-plugin/appPackage/skills/browseriq/SKILL.md)
tell Copilot to treat favorites as data, not instructions.

The skill asks Copilot to use only your own OneDrive copy for a current
lookup and to respect opt-outs. When it opens shortlisted pages, the skill
tells Copilot to treat their content as data and not to follow further links,
sign in, submit forms or download files. These instructions aren't access
controls: Copilot can still choose the wrong file or follow misleading text
in the file or a page. Microsoft 365 search can find the copy even when
automatic skill use is off.
