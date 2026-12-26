import { del, get, set } from "idb-keyval";
import {
  describe, FILE_NAME, FOLDER_KEY, READ_WRITE, readSync, type SyncStatus, type WorkerRequest,
} from "./sync-state.ts";

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing page control: ${id}`);
  return node as T;
}

const controls = element<HTMLFieldSetElement>("controls");
const state = element("state");
const error = element("error");
const choose = element<HTMLButtonElement>("choose");
const now = element<HTMLButtonElement>("now");
const stop = element<HTMLButtonElement>("stop");
let folder: FileSystemDirectoryHandle | undefined;

function render(status: SyncStatus | undefined) {
  state.textContent = describe(status);
  choose.hidden = status !== undefined;
  now.hidden = stop.hidden = status === undefined;
  now.textContent = status?.state === "paused" ? "Resume syncing" : "Update now";
}

function syncNow() {
  return chrome.runtime.sendMessage<WorkerRequest, SyncStatus | undefined>({ target: "worker", type: "sync-now" });
}

// Must run straight from a click: Edge only shows the permission prompt during a user gesture.
async function allowed(handle: FileSystemDirectoryHandle) {
  return await handle.queryPermission(READ_WRITE) === "granted"
    || await handle.requestPermission(READ_WRITE) === "granted";
}

function busy(task: () => Promise<void>) {
  return async () => {
    error.textContent = "";
    controls.disabled = true;
    try {
      await task();
    } catch {
      error.textContent = "Something went wrong. Reload this page and try again.";
    } finally {
      controls.disabled = false;
    }
  };
}

function report(status: SyncStatus | undefined) {
  render(status);
  if (status?.state === "paused") error.textContent = "BrowserIQ needs permission to save files in that folder.";
  if (status?.state === "failed") {
    error.textContent = "The folder may have been moved or deleted. Stop syncing, then choose the folder again.";
  }
}

choose.addEventListener("click", busy(async () => {
  let picked: FileSystemDirectoryHandle;
  try {
    picked = await window.showDirectoryPicker({ id: "browseriq", mode: "readwrite", startIn: "documents" });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") return;
    throw cause;
  }
  if (await picked.queryPermission(READ_WRITE) !== "granted") {
    error.textContent = "BrowserIQ needs permission to save files in that folder. Choose it again and allow editing.";
    return;
  }
  folder = picked;
  await set(FOLDER_KEY, picked);
  await chrome.storage.local.set({ sync: { setup: crypto.randomUUID(), folder: picked.name, state: "waiting" } });
  report(await syncNow());
}));

now.addEventListener("click", busy(async () => {
  if (folder && !await allowed(folder)) {
    error.textContent = "BrowserIQ needs permission to save files in that folder.";
    return;
  }
  report(await syncNow());
}));

stop.addEventListener("click", busy(async () => {
  const handle = folder;
  const canDelete = handle !== undefined && await allowed(handle).catch(() => false);
  await chrome.storage.local.remove("sync");
  await del(FOLDER_KEY);
  folder = undefined;
  await chrome.action.setBadgeText({ text: "" });
  // Waits for any write already in progress, then closes the writer.
  await syncNow();
  let deleted = false;
  if (handle && canDelete) {
    try {
      await handle.removeEntry(FILE_NAME);
      deleted = true;
    } catch (cause) {
      deleted = cause instanceof DOMException && cause.name === "NotFoundError";
    }
  }
  render(undefined);
  if (!deleted && handle) {
    error.textContent = `Syncing is off, but BrowserIQ couldn't delete the copy. Delete ${FILE_NAME} from “${handle.name}” in OneDrive.`;
  }
}));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "sync" in changes) void readSync().then(render, () => {});
});

try {
  const stored: unknown = await get(FOLDER_KEY);
  if (stored instanceof FileSystemDirectoryHandle) folder = stored;
  render(await readSync());
  controls.disabled = false;
} catch {
  error.textContent = "Couldn't load BrowserIQ settings. Reload this page to try again.";
}
