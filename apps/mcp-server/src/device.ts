import { randomUUID } from "node:crypto";
import { syntheticTree } from "@browseriq/security/preview";
import { retrieve } from "@browseriq/shared/bookmarks";
import type { BookmarkRequest } from "@browseriq/shared";
import type { Principal } from "./auth.ts";

export interface DeviceRequest {
  readonly requestId: string;
  readonly operation: BookmarkRequest;
  readonly expiresAt: number;
}

export interface DeviceSession {
  readonly tenantId: string;
  readonly objectId: string;
  readonly deviceId: string;
  readonly sessionId: string;
  readonly expiresAt: number;
  readonly disconnected: AbortSignal;
  request(input: DeviceRequest, signal: AbortSignal): Promise<unknown>;
}

export type ResolveDevice = (principal: Principal, handle?: string) => DeviceSession | undefined;

// A synthetic device owns the demo tree and its opaque IDs, not the MCP transport.
export function syntheticDevice(tenantId: string, objectId: string): ResolveDevice {
  const deviceId = randomUUID();
  let session: DeviceSession | undefined;
  return principal => {
    if (principal.tenantId !== tenantId || principal.objectId !== objectId) return undefined;
    if (session && session.expiresAt > Date.now()) return session;

    const sessionId = randomUUID();
    const expiresAt = Math.min(Date.now() + 300_000, principal.expiresAt);
    const tree = syntheticTree();
    session = {
      tenantId, objectId, deviceId, sessionId, expiresAt,
      disconnected: AbortSignal.timeout(Math.max(0, expiresAt - Date.now())),
      async request({ requestId, operation }, signal) {
        signal.throwIfAborted();
        return { requestId, deviceId, sessionId, result: retrieve(tree, new Set(), operation) };
      },
    };
    return session;
  };
}
