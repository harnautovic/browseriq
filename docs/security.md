# Security

BrowserIQ has no server, no sign-in and no secrets of its own. Its security
rests on three things:

- the extension's narrow permissions;
- what it writes to the OneDrive file;
- the instructions the skill gives Copilot.

## Assets and boundaries

| Asset | Where it lives | Protected by |
| --- | --- | --- |
| Full favorites tree | Edge profile on the device | Edge and the operating system account |
| Filtered copy | `BrowserIQ Favorites.md` in the chosen folder, then OneDrive | File system permissions, OneDrive and Microsoft 365 access control |
| Skill instructions | The user's uploaded BrowserIQ plugin or personal skill in Copilot, or an organization-deployed plugin | Microsoft 365 Copilot and, for organization deployment, the Microsoft 365 admin center |

## Controls

**Extension permissions.** The manifest asks only for `bookmarks`, `storage`
and `offscreen`. It has no host permissions or content scripts. The content
security policy is `default-src 'none'` with `connect-src 'none'`, so
extension pages can't make network requests, and all code is bundled locally.

**File access.** Edge's File System Access API limits writes to the folder the
user picks, after an explicit permission prompt. BrowserIQ writes a single file
name and replaces it atomically. If permission lapses, syncing pauses rather
than prompting in the background.

**Export filtering** (`packages/shared/src/bookmarks.ts`):

- Only `http` and `https` links without embedded user names or passwords are kept.
- Query parameters whose names look like credentials are removed. The pattern
  matches names containing `token`, `secret`, `passw`, `pwd`, `signature`,
  `credential`, `session`, `saml`, `jwt`, `api-key` or `auth`, and the exact
  names `sig`, `key`, `code`, `sid` and `ticket`.
- Fragments that contain `=` are removed.
- Folders the user unticks in settings are removed with all their subfolders.

The filter is a heuristic, not a guarantee: a secret in a path or under an
unusual parameter name stays in the copy.

**Prompt injection.** Titles come from websites and can contain instructions.
Control and bidirectional characters are collapsed, Markdown punctuation is
escaped, text is capped at 300 characters, and the file header and the skill
both tell Copilot to treat every line as data. These reduce the risk but can't
eliminate it.

**Transport and storage.** BrowserIQ itself sends nothing over the network.
The OneDrive client and Microsoft 365 use TLS and their own encryption at rest.
BrowserIQ adds no application-level encryption because Copilot must read the
file as plain text.

## Threats and residual risks

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| A link carries a session token | Parameter and fragment stripping | Secrets in paths or unusual names |
| A malicious title tries to steer Copilot | Escaping, length cap, data-only instructions | Copilot may still be influenced |
| The user picks a local or shared folder | The settings page asks for a OneDrive folder; the status shows the folder name | BrowserIQ can't verify the folder's location or sharing |
| Someone shares a file with the same name to the user | The skill tells Copilot to use only the user's own OneDrive file | Copilot's file choice isn't enforced by BrowserIQ |
| Copilot uses the favorites for an unrelated request | The skill requires a current request for a BrowserIQ lookup or the user's own Edge bookmarks. It prioritizes opt-outs and tells Copilot not to reuse earlier results. Users can disable automatic skill selection. | Copilot controls skill selection. These instructions aren't an access control, and Microsoft 365 search can still surface the file for other prompts. |
| Stale data after deletion | **Stop and delete the copy** removes the file | OneDrive recycle bin, retention policies and Copilot history |
| Compromised extension update | Unpacked builds from reviewed source; minimal dependencies | Anyone who can change the loaded folder can change the extension |

## Differences from the original brief

The original design called for a remote MCP server, Entra ID, Web PubSub,
per-request end-to-end encryption and Azure Front Door with hybrid
post-quantum TLS. None of the authenticated remote routes could be used
without administrator involvement (see
[architecture](architecture.md#why-this-design)), so those parts were removed.
As a result:

- the filtered collection is stored in OneDrive rather than only matches being
  sent per request;
- there's no BrowserIQ token, device registration or revocation;
- transport security, including any post-quantum key exchange, is whatever
  OneDrive and Microsoft 365 provide.

Report vulnerabilities as described in [SECURITY.md](../SECURITY.md).
