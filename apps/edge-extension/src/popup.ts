import { MAX_QUERY_LENGTH, type BookmarkRequest } from "@browseriq/shared";
import { folders, retrieve } from "@browseriq/shared/bookmarks";
import { readExclusions } from "./exclusions.ts";
import { describe, readSync } from "./sync-state.ts";

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing popup control: ${id}`);
  return node as T;
}

const controls = element<HTMLFieldSetElement>("controls");
const query = element<HTMLInputElement>("query");
const limit = element<HTMLSelectElement>("limit");
const status = element("status");
const error = element("error");
const results = element("results");
const exclusions = element<HTMLDetailsElement>("exclusions");
const folderList = element("folders");
const last = element("last");
const scope = element("scope");
const copy = element("copy");
const copySettings = element<HTMLButtonElement>("copy-settings");
query.maxLength = MAX_QUERY_LENGTH;

function clearResults() {
  results.replaceChildren();
  status.textContent = "";
}

async function request(input: BookmarkRequest) {
  clearResults();
  error.textContent = "";
  controls.disabled = true;
  exclusions.open = false;
  try {
    const excluded = await readExclusions();
    const { bookmarks, truncated } = retrieve(await chrome.bookmarks.getTree(), excluded, input);
    const lastRequest = Date.now();
    await chrome.storage.local.set({ lastRequest });
    last.textContent = new Date(lastRequest).toLocaleString();
    for (const bookmark of bookmarks) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = bookmark.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = bookmark.title || "Untitled favorite";
      const site = document.createElement("small");
      site.textContent = new URL(bookmark.url).hostname;
      link.append(site);
      item.append(link);
      results.append(item);
    }
    status.textContent = bookmarks.length === 0 ? "No favorites found."
      : truncated ? `Showing the first ${bookmarks.length} results.`
      : `${bookmarks.length} ${bookmarks.length === 1 ? "result" : "results"}`;
  } catch {
    clearResults();
    error.textContent = "Couldn't read favorites or saved settings. Reopen BrowserIQ and try again.";
  } finally {
    controls.disabled = false;
    query.focus();
  }
}

async function loadFolders() {
  clearResults();
  error.textContent = "";
  folderList.replaceChildren();
  controls.disabled = true;
  try {
    const excluded = await readExclusions();
    const rows = folders(await chrome.bookmarks.getTree()).map(folder => {
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      const path = [...folder.parents, folder].map(part => part.title || "Untitled folder");
      label.append(checkbox, path.join(" / "));
      folderList.append(label);
      return { folder, checkbox };
    });
    function refresh() {
      for (const { folder, checkbox } of rows) {
        const inherited = folder.parents.some(parent => excluded.has(parent.id));
        checkbox.disabled = inherited;
        checkbox.checked = inherited || excluded.has(folder.id);
      }
    }
    refresh();
    for (const { folder, checkbox } of rows) {
      checkbox.addEventListener("change", async () => {
        controls.disabled = true;
        if (checkbox.checked) excluded.add(folder.id);
        else excluded.delete(folder.id);
        try {
          await chrome.storage.local.set({ excludedIds: [...excluded] });
          refresh();
          controls.disabled = false;
          checkbox.focus();
        } catch {
          folderList.replaceChildren();
          error.textContent = "Couldn't save this change. Reopen BrowserIQ to review your exclusions.";
        }
      });
    }
  } catch {
    error.textContent = "Couldn't load folders. Check that BrowserIQ can read your favorites.";
  } finally {
    controls.disabled = false;
  }
}

element("search").addEventListener("submit", event => {
  event.preventDefault();
  if (!query.value.trim()) {
    clearResults();
    error.textContent = "Enter a search term or choose List favorites.";
    return;
  }
  void request({ tool: "search_bookmarks", query: query.value, limit: Number(limit.value) });
});
query.addEventListener("input", clearResults);
element("list").addEventListener("click", () => {
  query.value = "";
  void request({ tool: "list_bookmarks", limit: Number(limit.value) });
});
exclusions.addEventListener("toggle", () => {
  if (exclusions.open) void loadFolders();
  else folderList.replaceChildren();
});
copySettings.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage().then(() => window.close());
});

async function showCopy() {
  try {
    const status = await readSync();
    copy.textContent = describe(status);
    copySettings.textContent = !status ? "Set up" : status.state === "synced" ? "Settings" : "Fix";
    scope.textContent = status ? "Copy in OneDrive" : "This device only";
  } catch {
    copy.textContent = "Couldn't read the copy settings.";
    copySettings.textContent = "Fix";
  }
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "sync" in changes) void showCopy();
});
void showCopy();

try {
  const { lastRequest } = await chrome.storage.local.get("lastRequest");
  if (typeof lastRequest === "number") last.textContent = new Date(lastRequest).toLocaleString();
  controls.disabled = false;
  query.focus();
} catch {
  error.textContent = "Couldn't load local settings. Reopen BrowserIQ to try again.";
}
