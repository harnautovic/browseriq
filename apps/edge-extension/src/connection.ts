import type { Snapshot } from "./worker.ts";
import { renderApproval } from "./render-approval.ts";

const port = chrome.runtime.connect({ name: "connection" });
const button = (id: string) => document.querySelector<HTMLButtonElement>(`#${id}`)!;
const status = document.querySelector("#status")!;
const detail = document.querySelector("#detail")!;
const hint = document.querySelector<HTMLElement>("#hint")!;
const confirmed = document.querySelector("#confirmed")!;
const error = document.querySelector("#error")!;
const devices = document.querySelector("#devices")!;
const labels: Record<Snapshot["state"], string> = {
  stopped: "This device is disconnected",
  "signing-in": "Signing in with Microsoft...",
  connecting: "Connecting this device...",
  connected: "This device is connected",
  retrying: "Offline. Trying to reconnect...",
  "sign-in-required": "Sign in again to connect",
  unverified: "Cannot verify this connection. Check for a BrowserIQ update.",
  failed: "Could not connect",
  revoking: "Disconnected. Revoking access...",
  pending: "Disconnected. Revocation pending",
};

for (const action of ["connect", "disconnect", "retry", "manage"]) {
  button(action).onclick = () => port.postMessage({ action });
}

port.onMessage.addListener((snapshot: Snapshot) => {
  const { state, current, other, message, lastConfirmed } = snapshot;
  status.textContent = labels[state];
  renderApproval(snapshot.prompt, (promptId, action) => port.postMessage({ promptId, action }));
  hint.hidden = state !== "connected" || !!snapshot.prompt;
  confirmed.textContent = lastConfirmed ? `Last request confirmed by BrowserIQ: ${new Date(lastConfirmed).toLocaleString()}` : "";
  detail.textContent = state === "pending" ? "Use the same account when online to finish removing this device."
    : state === "retrying" ? "BrowserIQ cannot answer requests until Edge reconnects."
    : current ? `This device: ${current.slice(0, 8)}` : "";
  error.textContent = message;
  button("connect").hidden = !["stopped", "sign-in-required", "unverified", "failed"].includes(state);
  button("disconnect").hidden = !current || ["signing-in", "pending", "revoking"].includes(state);
  button("retry").hidden = state !== "pending";
  button("manage").hidden = !["connected", "connecting", "retrying"].includes(state);
  devices.replaceChildren();
  for (const id of other) {
    const item = document.createElement("li");
    const revoke = document.createElement("button");
    revoke.className = "text";
    revoke.textContent = `Revoke device ${id.slice(0, 8)}`;
    revoke.onclick = () => {
      if (confirm("Disconnect this other browser and revoke its access?")) {
        port.postMessage({ action: "revoke", deviceId: id });
      }
    };
    item.append(revoke);
    devices.append(item);
  }
});
port.onDisconnect.addListener(() => {
  renderApproval(undefined, () => {});
  hint.hidden = true;
  confirmed.textContent = "";
  status.textContent = "Reopen BrowserIQ to check your connection.";
  for (const element of document.querySelectorAll("button")) element.disabled = true;
});
