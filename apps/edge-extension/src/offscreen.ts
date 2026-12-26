import { get } from "idb-keyval";
import { FILE_NAME, FOLDER_KEY, READ_WRITE, type WriteRequest, type WriteResult } from "./sync-state.ts";

// Kept alive with this document so Edge doesn't drop the session's folder permission.
let folder: FileSystemDirectoryHandle | undefined;

async function exists(directory: FileSystemDirectoryHandle) {
  try {
    await directory.getFileHandle(FILE_NAME);
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return false;
    throw error;
  }
}

async function write({ text, unchanged }: WriteRequest): Promise<WriteResult> {
  try {
    const stored: unknown = await get(FOLDER_KEY);
    if (!(stored instanceof FileSystemDirectoryHandle)) return { ok: false, reason: "missing" };
    folder = stored;
    if (await folder.queryPermission(READ_WRITE) !== "granted") return { ok: false, reason: "permission" };
    if (unchanged && await exists(folder)) return { ok: true, written: false };
    const writable = await (await folder.getFileHandle(FILE_NAME, { create: true })).createWritable();
    try {
      await writable.write(text);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
    return { ok: true, written: true };
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") return { ok: false, reason: "permission" };
    if (error instanceof DOMException && error.name === "NotFoundError") return { ok: false, reason: "missing" };
    return { ok: false, reason: "error" };
  }
}

chrome.runtime.onMessage.addListener((message: Partial<WriteRequest> | undefined, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== "offscreen" || message.type !== "write"
    || typeof message.text !== "string" || typeof message.unchanged !== "boolean") return;
  void write(message as WriteRequest).then(respond);
  return true;
});
