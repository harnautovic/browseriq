# Changelog

## 1.1.3 — 2026-12-26

- The Edge extension warns before syncing, keeps likely private access links
  local and filters suspicious parameter values even under unfamiliar names.
  Existing users can reload the extension and choose **Update now**. The
  Copilot plugin hasn't changed.
- Updated the esbuild development dependency to 0.28.2 for
  [GHSA-g7r4-m6w7-qqqr](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr).

## 1.1.2 — 2026-12-26

- Clarified when Microsoft 365 search can find the OneDrive copy and what
  happens when syncing stops. The plugin now links to the project, privacy
  notice and license on GitHub.

## 1.1.1 — 2026-12-26

- The skill now asks Copilot to look up favorites only when you explicitly
  invoke BrowserIQ or ask to use your own Edge bookmarks in the current
  message. An opt-out overrides both. A passing mention, "my favorites" or
  "show more" alone isn't a request. Replace the old upload with the new
  `BrowserIQ.zip`.

## 1.1.0 — 2026-12-26

- **Save BrowserIQ plugin** replaces **Save skill file**. It saves
  `BrowserIQ.zip`, a Microsoft 365 app package with the BrowserIQ name, logo
  and skill. Upload it under **Plugins › Add › Upload**. In testing, Copilot
  Chat accepted it but listed it by its skill name, `browseriq`, without the
  logo.
- Skill renamed from `browseriq-favorites` to `browseriq`; its instructions are
  unchanged. Delete the old skill in Copilot before uploading the plugin.
- If Copilot won't take the plugin, the settings page still offers the bare
  `SKILL.md`.
- The extension build now creates `dist/copilot/BrowserIQ.zip` and
  `dist/copilot/SKILL.md` (previously `dist/skill/SKILL.md`), and the settings
  test unzips and checks the package.

## 1.0.0 — 2026-12-26

First version of BrowserIQ: an Edge extension that keeps a filtered copy of
your favorites in OneDrive, and a Microsoft 365 Copilot skill that answers
from it.

- New logo and early-2000s look: glossy buttons, chrome title bars, status
  lights and the #DADFF1 base colour, in light and dark mode.
- New settings page that opens on install. It holds the OneDrive copy controls,
  **Save skill file** with upload steps for Copilot, and the folder choices
  (tick the folders BrowserIQ can use).
- Popup simplified to search, **Show all** and a one-line copy status.
- Copilot skill renamed to `browseriq-favorites`, with more trigger phrases.
  Upload it as a personal skill; the skill-only plugin remains for
  organization-wide deployment.
- Tested with Microsoft Edge 159 on Windows 11 (ARM64) and OneDrive for work
  or school. Other browsers, operating systems and personal OneDrive accounts
  haven't been tested.
