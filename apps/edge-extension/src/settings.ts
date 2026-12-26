import { folders } from "./bookmarks.ts";
import { del, get, set } from "idb-keyval";
import { readExclusions } from "./exclusions.ts";
import {
  copyExists, describe, FILE_NAME, FOLDER_KEY, light, READ_WRITE, readSync, type SyncStatus, type WorkerRequest,
} from "./sync-state.ts";

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing page control: ${id}`);
  return node as T;
}

const controls = element<HTMLFieldSetElement>("controls");
const copyState = element("copy-state");
const state = element("state");
const error = element("error");
const warning = element("copy-warning");
const choose = element<HTMLButtonElement>("choose");
const now = element<HTMLButtonElement>("now");
const stop = element<HTMLButtonElement>("stop");
const folderList = element("folders");
const folderError = element("folder-error");
let folder: FileSystemDirectoryHandle | undefined;

element("version").textContent = chrome.runtime.getManifest().version;

function render(status: SyncStatus | undefined) {
  state.textContent = describe(status);
  copyState.dataset.state = light(status);
  warning.hidden = choose.hidden = status !== undefined;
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
  if (await copyExists(picked)) {
    error.textContent = `This folder already contains ${FILE_NAME}. Choose a new, private folder to keep the existing file safe.`;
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
  if (!deleted) {
    error.textContent = `Syncing is off, but BrowserIQ couldn't delete the copy. Check OneDrive for ${FILE_NAME} and delete it there.`;
  }
}));

async function loadFolders() {
  folderError.textContent = "";
  folderList.replaceChildren();
  try {
    const excluded = await readExclusions();
    const name = (title: string) => title || "Untitled folder";
    const rows = folders(await chrome.bookmarks.getTree()).map(entry => {
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      const path = document.createElement("span");
      if (entry.parents.length > 0) {
        const parents = document.createElement("span");
        parents.className = "parents";
        parents.textContent = `${entry.parents.map(parent => name(parent.title)).join(" / ")} / `;
        path.append(parents);
      }
      path.append(name(entry.title));
      label.append(checkbox, path);
      folderList.append(label);
      return { entry, checkbox };
    });
    const refresh = () => {
      choose.disabled = false;
      for (const { entry, checkbox } of rows) {
        const inherited = entry.parents.some(parent => excluded.has(parent.id));
        checkbox.disabled = inherited;
        checkbox.checked = !inherited && !excluded.has(entry.id);
      }
    };
    refresh();
    for (const { entry, checkbox } of rows) {
      checkbox.addEventListener("change", async () => {
        choose.disabled = true;
        if (checkbox.checked) excluded.delete(entry.id);
        else excluded.add(entry.id);
        try {
          await chrome.storage.local.set({ excludedIds: [...excluded] });
          refresh();
        } catch {
          folderList.replaceChildren();
          folderError.textContent = "Couldn't save this change. Reload this page to review your folders.";
        }
      });
    }
  } catch {
    folderList.replaceChildren();
    folderError.textContent = "Couldn't load your folders. Reload this page to try again.";
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "sync" in changes) void readSync().then(render, () => {});
});

void loadFolders();
try {
  const stored: unknown = await get(FOLDER_KEY);
  if (stored instanceof FileSystemDirectoryHandle) folder = stored;
  render(await readSync());
  controls.disabled = false;
} catch {
  error.textContent = "Couldn't load BrowserIQ settings. Reload this page to try again.";
}
