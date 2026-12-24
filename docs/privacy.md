# Privacy in the local preview

Opening the popup reads the last successful request time from local extension
storage. Typing does not search. Submitting a search, listing favorites or
opening the folder chooser explicitly asks Edge for the current tree through
[`chrome.bookmarks.getTree()`](https://developer.chrome.com/docs/extensions/reference/api/bookmarks).
The permission also allows editing at the browser API level; BrowserIQ uses
it only to read. Edge returns the full tree, including excluded folders. The
chooser needs their names; retrieval skips their entire subtrees before
matching. Exclusions do not prevent Edge itself from reading those folders.

BrowserIQ does not build a saved index, sync data, request cookies, collect
history or passwords, load website icons, log searches or send telemetry.
The popup has no network connection permission in its content security
policy. Selecting a result opens its original web address in a separate tab.
That site and normal browser features such as history and Edge sync operate
under their own privacy settings.

Only folder IDs and the last successful local request timestamp are kept in
[`chrome.storage.local`](https://developer.chrome.com/docs/extensions/reference/api/storage).
No search strings, titles, folder names, URLs or result IDs are saved there.
Uncheck a folder to include it again. Moving a favorite out of a hidden folder
makes it visible. Recreated folders may get new IDs; check your settings after
an import. Removing the extension clears its local preferences.

## Separate connection preview

The opt-in [connection extension](../apps/mcp-server/README.md#separate-edge-connection-preview)
does not request bookmark access. Choosing Connect opens Microsoft sign-in.
It keeps a non-extractable signing key and device registration in the profile's
IndexedDB. The API token stays in worker memory. The server stores tenant and
user object IDs, a random device ID, public key, expiration and revocation flag
in a development SQLite file or, in hosted mode, registration metadata in Azure
Table Storage. No email, browser history or favorite data is needed. Registrations
expire after 30 days. SQLite removes expired rows on startup or enrollment.
The hosted store reserves a digest of the public key and retains a revocation
marker until expiry to prevent reuse and support retries. Expired registrations
are filtered immediately, removed on the next roster update or when the entire
roster expires. Startup and hourly cleanup remove expired rows, not necessarily
at the instant of expiry. Storage retention and backup policies also apply.

The connection preview displays the requested search, list limit or lookup
handle only in its popup. The toolbar badge shows **1**, not the search.
Only **Allow once** releases matching sample links. Prompt details are not
saved to disk. No approval carries over to a reconnect.

During a sign-in, the worker remembers the time BrowserIQ last confirmed
an approved reply, including an empty result. The timestamp survives closing
the popup, but not disconnect, sign-in expiry or worker restart. Declining
does not update it. An absent confirmation does not prove that a response
was never delivered. No request history is kept.

Disconnect stops local reconnects and replaces the local key with a pending
device ID and expiry before contacting the server. Retry pending removal online
using the same account. Uninstalling alone does not revoke server access.
Another signed-in instance can revoke the device. Microsoft account consent is
separate from device registration.

## Separate server preview

The optional HTTPS listener has no access to real favorites. It contacts Microsoft for
identity metadata and signing keys and only searches invented links. The
opt-in relay mode uses Key Vault to sign a session digest and Web PubSub
for encrypted synthetic messages. The relay can observe direction, timing,
size, opaque session and request correlation, sequence and expiry, not the
plaintext query or links. The application keeps temporary routing metadata,
opaque result handles, session keys and request counts in memory. It does not
log tokens, queries or results, and marks MCP responses `no-store`. Use
synthetic queries only. The local automated tests use disposable credentials
and do not contact Microsoft.

## Before remote access ships

The planned service will process the query and selected results in memory,
not store bookmarks. The managed relay will see routing metadata, timing
and message sizes, not readable content. The application must decrypt selected
results, and Copilot will receive them. A saved URL can contain sensitive query
parameters or fragments. Require a review of disclosure and URL minimization
before remote release. Chat and organizational retention policies may apply
even after disconnecting. See the [trust model](security.md).
