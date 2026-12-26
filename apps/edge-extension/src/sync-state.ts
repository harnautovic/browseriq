export const FILE_NAME = "BrowserIQ Favorites.md";
// IndexedDB key for the folder handle; chrome.storage can't hold handles.
export const FOLDER_KEY = "syncFolder";
export const READ_WRITE = { mode: "readwrite" } as const;

export type SyncState = "waiting" | "synced" | "paused" | "failed";

export interface SyncStatus {
  setup: string;
  folder: string;
  state: SyncState;
  at?: number;
  count?: number;
  hash?: string;
}

export interface WriteRequest {
  target: "offscreen";
  type: "write";
  text: string;
  unchanged: boolean;
}

export type WriteResult =
  | { ok: true; written: boolean }
  | { ok: false; reason: "permission" | "missing" | "error" };

export interface WorkerRequest {
  target: "worker";
  type: "sync-now";
}

const STATES: readonly unknown[] = ["waiting", "synced", "paused", "failed"];

export async function readSync(): Promise<SyncStatus | undefined> {
  const { sync } = await chrome.storage.local.get("sync");
  if (sync === undefined) return;
  if (typeof sync !== "object" || sync === null) throw new Error("Invalid sync status");
  const status = sync as Record<string, unknown>;
  const optional = (key: string, type: string) => status[key] === undefined || typeof status[key] === type;
  if (typeof status.setup !== "string" || typeof status.folder !== "string" || !STATES.includes(status.state)
    || !optional("at", "number") || !optional("count", "number") || !optional("hash", "string")) {
    throw new Error("Invalid sync status");
  }
  return sync as SyncStatus;
}

export function describe(status: SyncStatus | undefined) {
  if (!status) return "Off. Copilot can't see your favorites.";
  const folder = `“${status.folder}”`;
  switch (status.state) {
    case "waiting": return `Starting the copy in ${folder}…`;
    case "paused": return `Paused. Edge needs your permission again to update ${folder}.`;
    case "failed": return `Couldn't update the copy in ${folder}.`;
    case "synced": {
      const count = status.count === 1 ? "1 favorite" : `${status.count ?? 0} favorites`;
      const at = status.at ? `, updated ${new Date(status.at).toLocaleString()}` : "";
      return `On. ${count} in ${folder}${at}.`;
    }
  }
}
