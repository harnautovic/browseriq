import { del, get, set } from "idb-keyval";
import { generateDeviceKey, type DeviceKey, type Registration } from "@browseriq/security/devices";
import type { Pins } from "@browseriq/security/session";
import { deviceApi } from "./device-api.ts";
import { runPreview, type State } from "./relay-preview.ts";
import { signIn } from "./sign-in.ts";
import { approvalGate, type Prompt } from "./approval.ts";

declare const BROWSERIQ: {
  ENTRA_TENANT_ID: string; EDGE_CLIENT_ID: string; ENTRA_API_AUDIENCE: string; API_ORIGIN: string;
  pins: Pins;
};
const { ENTRA_TENANT_ID, EDGE_CLIENT_ID, ENTRA_API_AUDIENCE, API_ORIGIN } = BROWSERIQ;
const recordId = `${API_ORIGIN}:${ENTRA_TENANT_ID}:${ENTRA_API_AUDIENCE}:${EDGE_CLIENT_ID}`;
type RecordState = { key: DeviceKey; device?: Registration } | { pending: Registration };
type Api = ReturnType<typeof deviceApi>;
export interface Snapshot {
  state: State | "signing-in" | "pending" | "revoking" | "failed";
  current: string | undefined;
  other: string[];
  message: string;
  prompt?: Prompt;
  lastConfirmed?: number;
}
const snapshot: Snapshot = { state: "stopped", current: undefined, other: [], message: "" };
const ports = new Set<chrome.runtime.Port>();
let active: { api: Api; device: Registration; stop: () => void } | undefined;
let busy = false;

function update(state: Snapshot["state"], message = "") {
  snapshot.state = state;
  snapshot.message = message;
  for (const port of ports) port.postMessage(snapshot);
}

function badge(text: string) {
  void chrome.action.setBadgeText({ text }).catch(() => console.error("BrowserIQ: badge unavailable."));
}
badge("");
const approvals = approvalGate(prompt => {
  if (prompt) snapshot.prompt = prompt;
  else delete snapshot.prompt;
  badge(prompt ? "1" : "");
  update(snapshot.state, snapshot.message);
});

async function readRecord() {
  const record = await get<RecordState>(recordId);
  if (!record) return;
  const device = "pending" in record ? record.pending : record.device;
  if (device && device.expiresAt <= Date.now()) {
    await del(recordId);
    snapshot.current = undefined;
    return;
  }
  snapshot.current = device?.deviceId;
  return record;
}
const ready = readRecord().then(record => {
  if (record) update("pending" in record ? "pending" : "sign-in-required");
}).catch(() => update("failed", "Could not open device storage. Reopen BrowserIQ."));

async function login() {
  const { token, expiresAt } = await signIn(ENTRA_TENANT_ID, EDGE_CLIENT_ID, ENTRA_API_AUDIENCE);
  return { api: deviceApi(API_ORIGIN, ENTRA_API_AUDIENCE, token, BROWSERIQ.pins), expiresAt };
}

async function connect(record: RecordState | undefined) {
  if (record && "pending" in record) return update("pending");
  update("signing-in");
  const { api, expiresAt } = await login();
  const key = record?.key ?? await generateDeviceKey();
  if (!record) await set(recordId, { key });
  const device = record?.device ?? await api.register(key);
  if (!record?.device) await set(recordId, { key, device });
  snapshot.current = device.deviceId;
  const controller = new AbortController();
  const expire = (state: "sign-in-required" | "unverified" = "sign-in-required") => {
    active?.stop();
    active = undefined;
    snapshot.other = [];
    delete snapshot.lastConfirmed;
    update(state);
  };
  const timer = setTimeout(expire, Math.min(expiresAt, device.expiresAt) - Date.now());
  active = { api, device, stop: () => { clearTimeout(timer); controller.abort(); } };
  void runPreview(() => api.negotiate(key.privateKey, device, controller.signal), controller.signal, state => {
    if (controller.signal.aborted) return;
    if (state === "sign-in-required" || state === "unverified") expire(state);
    else update(state);
  }, approvals.ask, () => {
    if (controller.signal.aborted) return;
    snapshot.lastConfirmed = Date.now();
    update(snapshot.state, snapshot.message);
  });
}

async function disconnect() {
  const session = active;
  active?.stop();
  active = undefined;
  snapshot.other = [];
  delete snapshot.lastConfirmed;
  update("revoking");
  let device = session?.device;
  if (!device) {
    const record = await readRecord();
    if (!record) return update("stopped");
    device = "pending" in record ? record.pending : record.device;
    if (!device) throw new Error("No registered device.");
  }
  // Delete the signing key before attempting the network. A retry can only revoke.
  await set(recordId, { pending: device });
  if (device.expiresAt > Date.now()) {
    const client = session?.api ?? (await login()).api;
    await client.revoke(device.deviceId);
  }
  await del(recordId);
  snapshot.current = undefined;
  update("stopped");
}

async function handle({ action, deviceId, promptId }: { action: string; deviceId?: string; promptId?: string }) {
  await ready;
  if (promptId && (action === "allow" || action === "deny")) {
    approvals.decide(promptId, action === "allow");
    return;
  }
  if (active && (action === "manage" || action === "revoke")) {
    const { api } = active;
    try {
      if (action === "revoke" && deviceId && snapshot.other.includes(deviceId)) await api.revoke(deviceId);
      const devices = await api.list();
      if (api !== active?.api) return;
      snapshot.other = devices.map(item => item.deviceId).filter(id => id !== snapshot.current);
      update(snapshot.state, snapshot.other.length ? "" : "No other devices registered.");
    } catch {
      if (api === active?.api) update(snapshot.state, "Could not manage devices. Try again when online.");
    }
    return;
  }
  if (busy) return;
  busy = true;
  try {
    if (action === "connect" && !active) {
      await connect(await readRecord());
    } else if (action === "disconnect" || action === "retry") {
      await disconnect();
    }
  } catch {
    // Provider and network errors can contain codes, user information and token URLs.
    if (action === "disconnect" || action === "retry") update("pending");
    else update("failed", "Try again with the same account. Your organization may require approval.");
  } finally {
    busy = false;
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "connection" || port.sender?.url !== chrome.runtime.getURL("connection.html")) return;
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port));
  port.onMessage.addListener(message => { void handle(message); });
  void ready.then(() => { if (ports.has(port)) port.postMessage(snapshot); });
});
