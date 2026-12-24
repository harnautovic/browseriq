import { randomUUID } from "node:crypto";
import type { WebPubSubServiceClient } from "@azure/web-pubsub";
import type { Registration } from "@browseriq/security/devices";
import { HEARTBEAT_MS, LEASE_MS, eventSchema } from "@browseriq/security/preview";
import { FRAME_LIMIT, issueLease, open, seal, type Signer, type Traffic } from "@browseriq/security/session";
import type { Principal } from "./auth.ts";
import type { DeviceRequest, DeviceSession, ResolveDevice } from "./device.ts";

type Service = Pick<WebPubSubServiceClient, "getClientAccessToken" | "sendToConnection" | "closeConnection">;

interface Route extends DeviceSession {
  controller: AbortController;
  connection?: string;
  traffic?: Traffic;
  heartbeat: number;
  liveUntil: number;
  handles: Set<string>;
  pending: Map<string, { expiresAt: number; resolve: (value: unknown) => void }>;
}

function ownedBy(route: Route, user: Principal) {
  return route.tenantId === user.tenantId && route.objectId === user.objectId;
}

export class PreviewRelay {
  private readonly service: Service;
  private readonly signer: Signer;
  private readonly audience: string;
  private readonly routes = new Map<string, Route>();

  constructor(service: Service, audience: string, signer: Signer) {
    this.service = service;
    this.audience = audience;
    this.signer = signer;
  }

  revoke(user: Principal, deviceId: string) {
    for (const route of this.routes.values()) {
      if (route.deviceId === deviceId && ownedBy(route, user)) this.retire(route);
    }
  }

  async negotiate(user: Principal, device: Registration, client: string) {
    const now = Date.now();
    const expiresAt = Math.min(user.expiresAt, device.expiresAt, now + LEASE_MS);
    const { deviceId } = device;
    this.revoke(user, deviceId);
    if (expiresAt - now < 60_000 || this.routes.size >= 1000 ||
        [...this.routes.values()].filter(route => ownedBy(route, user)).length >= 8) return undefined;

    const sessionId = randomUUID();
    const controller = new AbortController();
    const route: Route = {
      tenantId: user.tenantId, objectId: user.objectId, sessionId, deviceId,
      expiresAt, controller, disconnected: controller.signal,
      heartbeat: -1, liveUntil: now + 60_000, handles: new Set(), pending: new Map(),
      request: (input, signal) => this.dispatch(route, input, signal),
    };
    // Reserve capacity before awaiting Azure; a negotiated route cannot receive work yet.
    this.routes.set(sessionId, route);
    try {
      const { url } = await this.service.getClientAccessToken({
        userId: sessionId, expirationTimeInMinutes: 1, roles: [], groups: [],
        abortSignal: AbortSignal.timeout(5000),
      });
      if (route.disconnected.aborted) return undefined;
      const { wire, traffic } = await issueLease({ sessionId, deviceId, expiresAt, url },
        this.audience, `${user.tenantId}:${user.objectId}`, client, this.signer);
      if (route.disconnected.aborted || route.liveUntil <= Date.now()) {
        this.retire(route);
        return undefined;
      }
      route.traffic = traffic;
      this.scheduleExpiry(route);
      return wire;
    } catch (error) {
      this.retire(route);
      throw error;
    }
  }

  private scheduleExpiry(route: Route) {
    const check = () => {
      const remaining = route.liveUntil - Date.now();
      if (remaining <= 0) this.retire(route);
      else if (!route.disconnected.aborted) timer = setTimeout(check, remaining).unref();
    };
    let timer = setTimeout(check, route.liveUntil - Date.now()).unref();
    route.disconnected.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }

  private retire(route: Route, alreadyClosed = false) {
    if (!this.routes.delete(route.sessionId)) return;
    route.controller.abort();
    delete route.traffic;
    route.pending.clear();
    route.handles.clear();
    if (route.connection && !alreadyClosed) {
      void this.service.closeConnection(route.connection, { abortSignal: AbortSignal.timeout(5000) })
        .catch(() => console.error("BrowserIQ: relay connection close failed."));
    }
  }

  disconnect(sessionId: string, connection: string) {
    const route = this.routes.get(sessionId);
    if (route?.connection === connection) this.retire(route, true);
  }

  readonly resolve: ResolveDevice = (user, handle) => {
    let selected: Route | undefined;
    for (const route of this.routes.values()) {
      if (route.liveUntil <= Date.now()) this.retire(route);
      else if (route.connection && ownedBy(route, user) && (!handle || route.handles.has(handle))) {
        selected = route;
      }
    }
    return selected;
  };

  async receive(sessionId: string, connection: string, frame: string) {
    const route = this.routes.get(sessionId);
    if (!route?.traffic || (route.connection && route.connection !== connection)) return false;
    const message = await open(route.traffic.responseKey, frame);
    if (message === undefined) return route.connection === connection && !route.disconnected.aborted;
    const event = eventSchema.parse(message);
    if (event.sessionId !== sessionId || event.deviceId !== route.deviceId ||
        route.liveUntil <= Date.now() || route.disconnected.aborted ||
        (route.connection && route.connection !== connection)) return false;
    if ("heartbeat" in event) {
      if (!route.connection && event.heartbeat !== 0) return false;
      if (event.heartbeat <= route.heartbeat) return route.connection === connection;
      route.connection = connection;
      route.heartbeat = event.heartbeat;
      route.liveUntil = Math.min(route.expiresAt, Date.now() + 3 * HEARTBEAT_MS);
      return this.encrypt(route, event);
    }
    if (route.connection !== connection) return false;
    const pending = route.pending.get(event.requestId);
    // CloudEvents delivery can repeat. Acknowledge stale replies without releasing them.
    if (!pending || pending.expiresAt <= Date.now() || event.expiresAt !== pending.expiresAt) return true;
    route.pending.delete(event.requestId);
    if (event.result !== "denied") {
      for (const bookmark of event.result.bookmarks) route.handles.add(bookmark.id);
    }
    pending.resolve({ sessionId, deviceId: event.deviceId, requestId: event.requestId, result: event.result });
    // Acknowledge both decisions identically. A receipt is not proof of delivery to Chat.
    if (route.traffic.requestKey.next >= FRAME_LIMIT || event.expiresAt <= Date.now()) return true;
    return this.encrypt(route, {
      sessionId, deviceId: event.deviceId, requestId: event.requestId, expiresAt: event.expiresAt, received: true,
    });
  }

  private encrypt(route: Route, message: object) {
    if (!route.traffic || route.traffic.requestKey.next >= FRAME_LIMIT) {
      this.retire(route);
      throw new RangeError("Session rotation required.");
    }
    return seal(route.traffic.requestKey, message);
  }

  private async dispatch(route: Route, input: DeviceRequest, signal: AbortSignal) {
    const { requestId, expiresAt } = input;
    const { sessionId, deviceId, connection, pending } = route;
    const frame = await this.encrypt(route, { sessionId, deviceId, ...input });
    if (!connection || pending.has(requestId) || pending.size >= 16) throw new Error("Relay unavailable.");
    signal.throwIfAborted();
    const now = Date.now();
    const remaining = Math.min(expiresAt, route.liveUntil) - now;
    if (route.disconnected.aborted || remaining <= 0) {
      throw new Error("Relay session expired.");
    }
    const reply = Promise.withResolvers<unknown>();
    const cancel = () => reply.reject(new Error("Relay request cancelled."));
    const stop = AbortSignal.any([signal, route.disconnected, AbortSignal.timeout(expiresAt - now)]);
    stop.addEventListener("abort", cancel, { once: true });
    pending.set(requestId, { expiresAt, resolve: reply.resolve });
    try {
      const sent = this.service.sendToConnection(connection, frame, {
        contentType: "text/plain", abortSignal: stop, messageTtlSeconds: Math.ceil(remaining / 1000),
      }).catch(error => {
        if (!stop.aborted) this.retire(route);
        throw error;
      });
      const [, result] = await Promise.all([sent, reply.promise]);
      return result;
    } finally {
      stop.removeEventListener("abort", cancel);
      pending.delete(requestId);
    }
  }
}
