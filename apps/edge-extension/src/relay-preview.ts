import { retrieve } from "@browseriq/shared/bookmarks";
import { HEARTBEAT_MS, LEASE_MS, incomingSchema, syntheticTree } from "@browseriq/security/preview";
import { open, seal, type Lease } from "@browseriq/security/session";
import { AccessDenied, UnverifiedSession } from "./device-api.ts";
import type { approvalGate } from "./approval.ts";

export type State = "connecting" | "connected" | "retrying" | "sign-in-required" | "unverified" | "stopped";
type Notify = (state: State) => void;
type Approve = ReturnType<typeof approvalGate>["ask"];

async function connect(lease: Lease, signal: AbortSignal, notify: Notify, approve: Approve, confirmed: () => void) {
  const { sessionId, deviceId, expiresAt } = lease;
  let tree: ReturnType<typeof syntheticTree> | undefined;
  const session = new AbortController();
  // Retain only IDs for replay protection and deadlines for approved replies awaiting confirmation.
  const seen = new Map<string, number | undefined>();
  const socket = new WebSocket(lease.url);
  const closed = Promise.withResolvers<void>();
  const stop = () => {
    session.abort();
    socket.close();
    closed.resolve();
  };
  let watchdog = setTimeout(stop, 10_000);
  const expiry = setTimeout(stop, expiresAt - Date.now());
  let pulse: ReturnType<typeof setInterval> | undefined;
  let sequence = 0;
  let acknowledged = -1;
  let connected = false;

  async function send(message: object, deadline = expiresAt) {
    const frame = await seal(lease.responseKey, { deviceId, sessionId, ...message });
    if (!session.signal.aborted && socket.readyState === WebSocket.OPEN && Date.now() < deadline) {
      socket.send(frame);
      return true;
    }
    return false;
  }
  async function respond(data: unknown) {
    if (typeof data !== "string") throw new Error("Expected an encrypted text frame.");
    const message = await open(lease.requestKey, data);
    if (message === undefined) return;
    const request = incomingSchema.parse(message);
    if (request.sessionId !== sessionId || request.deviceId !== deviceId) {
      throw new Error("Invalid device binding.");
    }
    if (session.signal.aborted || socket.readyState !== WebSocket.OPEN || Date.now() >= expiresAt) return;
    if ("heartbeat" in request) {
      if (request.heartbeat <= acknowledged || request.heartbeat >= sequence) return;
      acknowledged = request.heartbeat;
      clearTimeout(watchdog);
      watchdog = setTimeout(stop, HEARTBEAT_MS * 2.5);
      if (!connected) {
        connected = true;
        notify("connected");
      }
      return;
    }
    if (!connected || request.expiresAt > expiresAt || request.expiresAt <= Date.now()) return;
    if ("received" in request) {
      if (seen.get(request.requestId) === request.expiresAt) {
        seen.set(request.requestId, undefined);
        confirmed();
      }
      return;
    }
    if (seen.has(request.requestId)) return;
    seen.set(request.requestId, undefined);
    const allowed = await approve(request, session.signal);
    if (session.signal.aborted || socket.readyState !== WebSocket.OPEN || Date.now() >= request.expiresAt) return;
    const result = allowed ? retrieve(tree ??= syntheticTree(), new Set(), request.operation) : "denied";
    const sent = await send({ requestId: request.requestId, expiresAt: request.expiresAt, result }, request.expiresAt);
    if (sent && allowed) seen.set(request.requestId, request.expiresAt);
  }
  signal.addEventListener("abort", stop, { once: true });
  socket.onclose = stop;
  socket.onerror = stop;
  socket.onmessage = event => { void respond(event.data).catch(stop); };
  socket.onopen = () => {
    const heartbeat = () => { void send({ heartbeat: sequence++ }).catch(stop); };
    heartbeat();
    pulse = setInterval(heartbeat, HEARTBEAT_MS);
  };
  await closed.promise;
  signal.removeEventListener("abort", stop);
  clearTimeout(watchdog);
  clearTimeout(expiry);
  clearInterval(pulse);
  return connected;
}

// The isolated connection preview has no bookmarks permission.
export async function runPreview(
  negotiate: () => Promise<Lease>, signal: AbortSignal, notify: Notify, approve: Approve, confirmed: () => void,
) {
  let delay = 500;
  while (!signal.aborted) {
    notify("connecting");
    try {
      const lease = await negotiate();
      if (signal.aborted) break;
      if (lease.expiresAt <= Date.now() || lease.expiresAt > Date.now() + LEASE_MS) {
        throw new Error("Invalid lease lifetime.");
      }
      if (await connect(lease, signal, notify, approve, confirmed)) delay = 500;
    } catch (error) {
      // Do not log the socket URL, token, negotiation body or application data.
      if (signal.aborted) break;
      if (error instanceof AccessDenied || error instanceof UnverifiedSession) {
        notify(error instanceof AccessDenied ? "sign-in-required" : "unverified");
        return;
      }
    }
    if (signal.aborted) break;
    notify("retrying");
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, delay * (0.5 + Math.random() * 0.5));
      signal.addEventListener("abort", finish, { once: true });
    });
    delay = Math.min(delay * 2, 30_000);
  }
  notify("stopped");
}
