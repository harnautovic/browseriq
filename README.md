# BrowserIQ

Search Microsoft Edge favorites on your device. BrowserIQ is working toward
explicit bookmark retrieval in ordinary Microsoft 365 Copilot Chat, without a
dedicated agent or a central bookmark database.

**Local preview:** the unpacked Manifest V3 extension works offline. No
subscription or account is needed to try the popup.

**[Connection preview](apps/mcp-server/README.md#separate-edge-connection-preview):**
a second, opt-in extension tests Microsoft sign-in, registered devices,
authenticated encryption and approval for each remote request. It has
**no bookmarks permission**. Only synthetic links are available remotely.
Live Entra consent, Azure routing and Key Vault signing have not been verified.

**[Copilot plugin](apps/copilot-plugin/README.md):** the standalone Work IQ
project packages one OAuth-protected connector and three read-only tool
definitions. Its offline ZIP uses a non-routable endpoint and a placeholder
OAuth reference. It is not ready to install or verified in Copilot Chat.

**Server preview:** a separate [MCP server](apps/mcp-server/README.md)
supports authenticated search, list and lookup against synthetic devices.
The [Web PubSub preview](apps/mcp-server/README.md#web-pubsub-preview) is
tested with an offline Azure SDK transport and a separate Chromium client.
It is not part of the installed popup. No Azure account is needed for tests.

## Try it in Edge

Use Node.js 24 or later with npm. From the repository root:

```powershell
npm ci
npm run build
```

1. Open `edge://extensions`, enable **Developer mode**, choose **Load unpacked**
   and select [apps/edge-extension/dist](./apps/edge-extension/dist) generated
   by the build. See [Microsoft's sideloading guide](https://learn.microsoft.com/microsoft-edge/extensions/getting-started/extension-sideloading).
2. Open **BrowserIQ** from Extensions. Enter a title, domain or folder keyword
   and choose **Search**, or explicitly choose **List favorites**. Results default
   to 10 and are capped at 25. Blank searches do not list favorites.
3. Under **Excluded folders**, check any folders to hide. Their subfolders are
   hidden too. Settings stay in this browser profile. Click a result to visit it.

Search requires every word, ignoring case. It favors exact and prefix title
matches, then other title, URL and folder matches. Ties and lists follow
browser tree order. Only HTTP(S) links without embedded credentials appear.
No bookmark editing, background scanning, account access or website permissions.

## Project guide

- [Architecture, dependencies, milestones and blockers](docs/architecture.md)
- [Trust boundaries and encryption proposal](docs/security.md) and [privacy](docs/privacy.md)
- [Development and testing](CONTRIBUTING.md)
- [Deployment and self-hosting prerequisites](infra/azure/README.md)
- [Reporting security issues](SECURITY.md) and [MIT license](LICENSE)
