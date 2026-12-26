import { exportFavorites, favoritesDocument } from "@browseriq/shared/bookmarks";
import { readExclusions } from "./exclusions.ts";
import { readSync, type SyncStatus, type WorkerRequest, type WriteRequest, type WriteResult } from "./sync-state.ts";

const OFFSCREEN = "offscreen.html";
let timer: ReturnType<typeof setTimeout> | undefined;
let queue = Promise.resolve();
let creating: Promise<void> | undefined;

function run() {
  clearTimeout(timer);
  const next = queue.then(sync);
  queue = next.catch(() => {});
  return next;
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => void run(), 2000);
}

async function offscreenOpen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN)],
  });
  return contexts.length > 0;
}

async function ensureOffscreen() {
  if (await offscreenOpen()) return;
  creating ??= chrome.offscreen.createDocument({
    url: OFFSCREEN,
    // Holding the folder handle in a live page keeps Edge's folder permission for this session.
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: "Save the favorites copy to the folder you chose",
  }).finally(() => { creating = undefined; });
  await creating;
}

async function write(request: WriteRequest): Promise<WriteResult> {
  await ensureOffscreen();
  for (let attempt = 0; ; attempt++) {
    try {
      const result: unknown = await chrome.runtime.sendMessage(request);
      if (typeof result === "object" && result !== null && "ok" in result) return result as WriteResult;
      throw new Error("No answer from the offscreen document");
    } catch (error) {
      if (attempt > 0) throw error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}

async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function sync() {
  const status = await readSync().catch(() => undefined);
  if (!status) {
    if (await offscreenOpen()) await chrome.offscreen.closeDocument();
    return;
  }
  let next: SyncStatus;
  try {
    const exported = exportFavorites(await chrome.bookmarks.getTree(), await readExclusions());
    const hash = await sha256(exported.body);
    const result = await write({
      target: "offscreen",
      type: "write",
      text: favoritesDocument(exported, new Date()),
      unchanged: hash === status.hash,
    });
    next = result.ok
      ? { ...status, state: "synced", at: result.written ? Date.now() : status.at ?? Date.now(), count: exported.count, hash }
      : { ...status, state: result.reason === "permission" ? "paused" : "failed" };
  } catch {
    next = { ...status, state: "failed" };
  }
  // The user may have stopped syncing or picked another folder while this copy was being written.
  const current = await readSync().catch(() => undefined);
  if (current?.setup !== status.setup) return;
  await chrome.storage.local.set({ sync: next });
  await chrome.action.setBadgeText({ text: next.state === "synced" ? "" : "!" });
}

chrome.action.setBadgeBackgroundColor({ color: "#c0136f" }).catch(() => {});
chrome.bookmarks.onCreated.addListener(schedule);
chrome.bookmarks.onRemoved.addListener(schedule);
chrome.bookmarks.onChanged.addListener(schedule);
chrome.bookmarks.onMoved.addListener(schedule);
chrome.bookmarks.onChildrenReordered.addListener(schedule);
chrome.bookmarks.onImportEnded.addListener(schedule);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "excludedIds" in changes) schedule();
});
chrome.runtime.onStartup.addListener(() => void run());
chrome.runtime.onInstalled.addListener(({ reason }) => {
  void run();
  // Opens setup once so new users see how to connect Copilot.
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) chrome.runtime.openOptionsPage().catch(() => {});
});
chrome.runtime.onMessage.addListener((message: Partial<WorkerRequest> | undefined, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== "worker" || message.type !== "sync-now") return;
  void run().then(readSync).then(respond, () => respond(undefined));
  return true;
});
