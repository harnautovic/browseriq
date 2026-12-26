import { MAX_LIMIT, MAX_QUERY_LENGTH, type BookmarkRequest } from "@browseriq/shared";
import { retrieve } from "@browseriq/shared/bookmarks";
import { readExclusions } from "./exclusions.ts";
import { brief, light, readSync } from "./sync-state.ts";

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing popup control: ${id}`);
  return node as T;
}

const controls = element<HTMLFieldSetElement>("controls");
const query = element<HTMLInputElement>("query");
const status = element("status");
const error = element("error");
const results = element("results");
const copyState = element("copy-state");
const copy = element("copy");
const settings = element<HTMLButtonElement>("settings");
query.maxLength = MAX_QUERY_LENGTH;

function clearResults() {
  results.replaceChildren();
  status.textContent = "";
}

// A stable colour per website, so repeat visitors recognise their sites at a glance.
function hue(host: string) {
  return String([...host].reduce((sum, char) => (sum * 31 + (char.codePointAt(0) ?? 0)) % 6, 0));
}

function result(title: string, url: string) {
  const host = new URL(url).hostname;
  const orb = document.createElement("span");
  orb.className = "orb";
  orb.dataset.hue = hue(host);
  orb.ariaHidden = "true";
  orb.textContent = host.replace(/^www\./, "").charAt(0).toUpperCase();
  const name = document.createElement("span");
  name.textContent = title || "Untitled favorite";
  const site = document.createElement("small");
  site.textContent = host;
  name.append(site);
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.append(orb, name);
  const item = document.createElement("li");
  item.append(link);
  return item;
}

async function request(input: BookmarkRequest) {
  clearResults();
  error.textContent = "";
  controls.disabled = true;
  try {
    const { bookmarks, truncated } = retrieve(await chrome.bookmarks.getTree(), await readExclusions(), input);
    results.append(...bookmarks.map(bookmark => result(bookmark.title, bookmark.url)));
    const count = bookmarks.length;
    status.textContent = count === 0 ? "No favorites found."
      : truncated ? `Showing the first ${count}. Add words to narrow it down.`
      : `${count} ${count === 1 ? "result" : "results"}`;
  } catch {
    clearResults();
    error.textContent = "Couldn't read favorites or saved settings. Reopen BrowserIQ and try again.";
  } finally {
    controls.disabled = false;
    query.focus();
  }
}

element("search").addEventListener("submit", event => {
  event.preventDefault();
  if (!query.value.trim()) {
    clearResults();
    error.textContent = "Type something to search, or choose Show all.";
    return;
  }
  void request({ tool: "search_bookmarks", query: query.value, limit: MAX_LIMIT });
});
query.addEventListener("input", clearResults);
element("list").addEventListener("click", () => {
  query.value = "";
  void request({ tool: "list_bookmarks", limit: MAX_LIMIT });
});
settings.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage().then(() => window.close());
});

async function showCopy() {
  try {
    const sync = await readSync();
    copy.textContent = brief(sync);
    copyState.dataset.state = light(sync);
    settings.textContent = !sync ? "Set up" : sync.state === "paused" || sync.state === "failed" ? "Fix" : "Settings";
  } catch {
    copy.textContent = "Couldn't read the Copilot copy settings.";
    copyState.dataset.state = "warn";
    settings.textContent = "Fix";
  }
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "sync" in changes) void showCopy();
});
void showCopy();
controls.disabled = false;
query.focus();
