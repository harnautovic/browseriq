import { exportFavorites, folders } from "./bookmarks.ts";
import { strToU8, zipSync } from "fflate";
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
const folderControls = element<HTMLFieldSetElement>("folder-controls");
const folderList = element("folder-rows");
const folderError = element("folder-error");
const syncAll = element<HTMLInputElement>("sync-all");
const syncAllRow = element("sync-all-row");
const chooseHint = element("choose-hint");
const review = element<HTMLDetailsElement>("review");
const reviewList = element("review-list");
const syncBoxes = new Map<string, HTMLInputElement>();
let folder: FileSystemDirectoryHandle | undefined;
let current: SyncStatus | undefined;

element("version").textContent = chrome.runtime.getManifest().version;

// The build supplies the manifest and skill as text and the two PNGs as base64.
declare const COPILOT_FILES: Readonly<Record<string, string>>;

element("plugin").addEventListener("click", () => {
  const message = element("plugin-error");
  message.textContent = "";
  try {
    const files: Record<string, Uint8Array> = {};
    for (const [name, content] of Object.entries(COPILOT_FILES)) {
      files[name] = name.endsWith(".png") ? strToU8(atob(content), true) : strToU8(content);
    }
    const link = document.createElement("a");
    link.download = "BrowserIQ.zip";
    link.href = URL.createObjectURL(new Blob([zipSync(files)], { type: "application/zip" }));
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    link.click();
  } catch {
    message.textContent = "Couldn't create the plugin ZIP. Reload this page or save just the skill file below.";
  }
});

function selectedIds() {
  return [...syncBoxes].filter(([, box]) => box.checked).map(([id]) => id);
}

function updateButtons() {
  const ticked = selectedIds().length;
  choose.disabled = ticked === 0;
  now.disabled = current?.state === "review" && choose.disabled;
  chooseHint.hidden = ticked > 0 || (current !== undefined && current.state !== "review");
  syncAllRow.hidden = syncBoxes.size === 0;
  syncAll.checked = ticked > 0 && ticked === syncBoxes.size;
  syncAll.indeterminate = ticked > 0 && ticked < syncBoxes.size;
}

async function showReview() {
  reviewList.replaceChildren();
  const status = current;
  if (!review.open || review.hidden || !status) return;
  try {
    const { skipped, modified } = exportFavorites(await chrome.bookmarks.getTree(), new Set(status.folderIds));
    if (status !== current || !review.open) return;
    for (const [action, items] of [["Skipped", skipped], ["Modified", modified]] as const) {
      for (const item of items) {
        const line = document.createElement("li");
        line.textContent = `${action}: ${item}`;
        reviewList.append(line);
      }
    }
  } catch {
    reviewList.textContent = "Couldn't review favorites. Close and reopen these details to try again.";
  }
}

review.addEventListener("toggle", showReview);

function render(status: SyncStatus | undefined) {
  if (current?.setup !== status?.setup || (status?.state === "review" && current?.state !== "review")) {
    const approved = new Set(status?.folderIds);
    for (const [id, box] of syncBoxes) box.checked = approved.has(id);
  }
  current = status;
  state.textContent = describe(status);
  copyState.dataset.state = light(status);
  choose.hidden = status !== undefined;
  warning.hidden = status !== undefined && status.state !== "review";
  now.hidden = stop.hidden = status === undefined;
  now.textContent = status?.state === "paused" || status?.state === "review" ? "Resume syncing" : "Update now";
  updateButtons();
  review.hidden = status?.state !== "synced" || (!status.skipped && !status.modified);
  if (review.hidden) review.open = false;
  void showReview();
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
    folderControls.disabled = controls.disabled = true;
    try {
      await task();
    } catch {
      error.textContent = "Something went wrong. Reload this page and try again.";
    } finally {
      folderControls.disabled = controls.disabled = false;
    }
  };
}

function report(status: SyncStatus | undefined) {
  if (!status) throw new Error("Missing sync status");
  render(status);
  if (status.state === "paused") error.textContent = "BrowserIQ needs permission to save files in that folder.";
  if (status.state === "failed") {
    error.textContent = "The folder may have been moved or deleted. Stop syncing, then choose the folder again.";
  }
}

async function saveSelection(name: string) {
  await chrome.storage.local.set({
    sync: { setup: crypto.randomUUID(), folder: name, state: "waiting" },
    syncFolderIds: selectedIds(),
  });
  report(await syncNow());
}

async function selectionChanged() {
  updateButtons();
  if (!current || current.state === "review") return;
  try {
    await saveSelection(current.folder);
  } catch (cause) {
    const approved = new Set(current?.folderIds);
    for (const [id, box] of syncBoxes) box.checked = approved.has(id);
    updateButtons();
    throw cause;
  }
}

syncAll.addEventListener("change", busy(async () => {
  for (const box of syncBoxes.values()) box.checked = syncAll.checked;
  await selectionChanged();
}));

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
  await saveSelection(picked.name);
}));

now.addEventListener("click", busy(async () => {
  if (folder && !await allowed(folder)) {
    error.textContent = "BrowserIQ needs permission to save files in that folder.";
    return;
  }
  if (current?.state === "review") await saveSelection(current.folder);
  else report(await syncNow());
}));

stop.addEventListener("click", busy(async () => {
  const handle = folder;
  const canDelete = handle !== undefined && await allowed(handle).catch(() => false);
  await chrome.storage.local.remove(["sync", "syncFolderIds"]);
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
  try {
    const excluded = await readExclusions();
    const tree = await chrome.bookmarks.getTree();
    const approved = new Set(current && current.state !== "review" ? current.folderIds : selectedIds());
    syncBoxes.clear();
    folderList.replaceChildren();
    const name = (title: string) => title || "Untitled folder";
    const rows = folders(tree).map(entry => {
      const row = document.createElement("div");
      row.className = "folder-row";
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
      checkbox.setAttribute("aria-label", `Search ${path.textContent}`);
      const copy = document.createElement("input");
      copy.type = "checkbox";
      copy.setAttribute("aria-label", `OneDrive ${path.textContent}`);
      copy.checked = approved.has(entry.id);
      syncBoxes.set(entry.id, copy);
      copy.addEventListener("change", busy(selectionChanged));
      row.append(path, checkbox, copy);
      folderList.append(row);
      return { entry, checkbox };
    });
    const refresh = () => {
      updateButtons();
      for (const { entry, checkbox } of rows) {
        const inherited = entry.parents.some(parent => excluded.has(parent.id));
        checkbox.disabled = inherited;
        checkbox.checked = !inherited && !excluded.has(entry.id);
      }
    };
    refresh();
    for (const { entry, checkbox } of rows) {
      checkbox.addEventListener("change", async () => {
        if (checkbox.checked) excluded.delete(entry.id);
        else excluded.add(entry.id);
        try {
          await chrome.storage.local.set({ excludedIds: [...excluded] });
          refresh();
        } catch {
          folderList.replaceChildren();
          syncBoxes.clear();
          updateButtons();
          folderError.textContent = "Couldn't save this change. Reload this page to review your folders.";
        }
      });
    }
  } catch {
    folderList.replaceChildren();
    syncBoxes.clear();
    updateButtons();
    folderError.textContent = "Couldn't load your folders. Reload this page to try again.";
  }
}

chrome.bookmarks.onCreated.addListener((_, node) => { if (!node.url) void loadFolders(); });
chrome.bookmarks.onRemoved.addListener((_, { node }) => { if (!node.url) void loadFolders(); });
chrome.bookmarks.onMoved.addListener(id => { if (syncBoxes.has(id)) void loadFolders(); });
chrome.bookmarks.onChanged.addListener(id => { if (syncBoxes.has(id)) void loadFolders(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !("sync" in changes || "syncFolderIds" in changes)) return;
  void readSync().then(render, () => {
    controls.disabled = folderControls.disabled = true;
    error.textContent = "Couldn't read sync settings. Reload this page to try again.";
  });
});

try {
  const stored: unknown = await get(FOLDER_KEY);
  if (stored instanceof FileSystemDirectoryHandle) folder = stored;
  render(await readSync());
  await loadFolders();
  controls.disabled = false;
} catch {
  error.textContent = "Couldn't load BrowserIQ settings. Reload this page to try again.";
}
