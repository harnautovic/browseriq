import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import test from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import { chromium } from "playwright";

/** Reads a ZIP through its central directory, checking each entry's local header, size and CRC. */
function unzip(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, "ZIP has an end-of-central-directory record");
  const files = new Map<string, Buffer>();
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(at + 20)));
    assert.equal(data.length, zip.readUInt32LE(at + 24));
    assert.equal(crc32(data), zip.readUInt32LE(at + 16));
    files.set(zip.toString("utf8", at + 46, at + 46 + nameLength), data);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

test("the Edge Add-ons ZIP matches the unpacked extension and contains no nested archives", async () => {
  const dir = resolve("apps", "edge-extension");
  const dist = resolve(dir, "dist");
  const packaged = unzip(await readFile(resolve(dir, "BrowserIQ-Edge.zip")));
  const unpacked = new Map<string, Buffer>();
  for (const file of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = resolve(file.parentPath, file.name);
    unpacked.set(relative(dist, path).split(sep).join("/"), await readFile(path));
  }
  assert.ok(packaged.has("manifest.json"));
  for (const [name, data] of packaged) {
    assert.doesNotMatch(name, /\.zip$/i);
    assert.notEqual(data.readUInt32LE(0), 0x04034b50, `Nested ZIP: ${name}`);
  }
  assert.deepEqual(packaged, unpacked);
});

test("OneDrive copy writes filtered favorites, follows changes, fails closed and deletes on stop", async t => {
  const dist = resolve("apps", "edge-extension", "dist");
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  await page.goto("chrome://extensions/");
  const id = await page.locator("extensions-item").filter({ hasText: "BrowserIQ" }).getAttribute("id");
  assert.ok(id);
  const errors: string[] = [];
  const network: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  context.on("request", req => {
    if (/^(https?|wss?):/.test(req.url())) network.push(req.method());
  });
  await context.setOffline(true);
  // The native folder picker can't be automated; an origin-private folder stands in for OneDrive.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("OneDrive", { create: true });
  });
  await page.goto(`chrome-extension://${id}/settings.html`);

  assert.ok(await page.getByText("Have a BrowserIQ plugin link?").isVisible());
  assert.ok(await page.getByRole("link", { name: "Open Copilot Chat" }).isVisible());
  assert.ok(await page.locator("#plugin").isHidden());
  await page.getByText("No plugin link? Install manually").click();
  const [plugin] = await Promise.all([page.waitForEvent("download"), page.click("#plugin")]);
  assert.equal(plugin.suggestedFilename(), "BrowserIQ.zip");
  const packaged = unzip(await readFile(await plugin.path()));
  const skillPath = "skills/browseriq/SKILL.md";
  assert.deepEqual([...packaged.keys()].sort(), ["color.png", "manifest.json", "outline.png", skillPath]);
  const manifest = JSON.parse(packaged.get("manifest.json")!.toString("utf8"));
  assert.equal(manifest.name.short, "BrowserIQ");
  assert.match(manifest.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.deepEqual(manifest.agentSkills, [{ folder: "skills/browseriq" }]);
  for (const name of ["color.png", "outline.png", skillPath]) {
    assert.deepEqual(packaged.get(name), await readFile(resolve("apps", "copilot-plugin", "appPackage", name)), name);
  }
  const [skill] = await Promise.all([page.waitForEvent("download"), page.click("#skill")]);
  assert.equal(skill.suggestedFilename(), "SKILL.md");
  assert.deepEqual(await readFile(await skill.path()), packaged.get(skillPath));

  await page.evaluate(async () => {
    const work = await chrome.bookmarks.create({ title: "Work" });
    await chrome.bookmarks.create({
      parentId: work.id, title: "Expense *reports*", url: "https://contoso.example/expenses?view=mine&access_token=s3cret",
    });
    await chrome.bookmarks.create({
      parentId: work.id, title: "Single-use link",
      url: "https://contoso.example/sign-in/eyJhbGciOiJub25lIn0.eyJzdWIiOiJkZW1vIn0.temporary",
    });
    const hidden = await chrome.bookmarks.create({ title: "Private" });
    await chrome.bookmarks.create({ parentId: hidden.id, title: "Bank", url: "https://bank.example/" });
  });
  const file = () => page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("OneDrive");
    try {
      return await (await (await folder.getFileHandle("BrowserIQ Favorites.md")).getFile()).text();
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return "";
      throw error;
    }
  });
  const status = () => page.evaluate(async () => (await chrome.storage.local.get("sync")).sync);
  const led = () => page.locator("#copy-state").getAttribute("data-state");

  assert.equal(await page.getByRole("status").textContent(), "Off. BrowserIQ isn't updating a copy.");
  assert.equal(await led(), "off");
  const choose = page.getByRole("button", { name: "Choose OneDrive folder" });
  const hint = page.getByText("Tick at least one folder under OneDrive above first.");
  const selectAll = page.getByRole("checkbox", { name: "Select all folders for OneDrive" });
  const warning = page.getByText(/Tick only folders you want in OneDrive/);
  assert.ok(await warning.isVisible());
  const work = page.getByRole("checkbox", { name: /^OneDrive .*Work$/ });
  const bank = page.getByRole("checkbox", { name: /^OneDrive .*Private$/ });
  await bank.waitFor();
  assert.ok(await choose.isDisabled() && !await work.isChecked() && !await bank.isChecked());
  assert.ok(await hint.isVisible() && !await selectAll.isChecked());
  await selectAll.check();
  assert.ok(await work.isChecked() && await bank.isChecked() && await choose.isEnabled() && !await hint.isVisible());
  await work.uncheck();
  assert.ok(await selectAll.evaluate(box => (box as HTMLInputElement).indeterminate));
  await selectAll.check();
  assert.ok(await work.isChecked());
  await selectAll.uncheck();
  assert.ok(!await work.isChecked() && !await bank.isChecked() && await choose.isDisabled() && await hint.isVisible());
  assert.equal(await status(), undefined);
  await work.check();
  await bank.check();
  await page.evaluate(async () => {
    const folder = await window.showDirectoryPicker();
    const existing = await folder.getFileHandle("BrowserIQ Favorites.md", { create: true });
    const writer = await existing.createWritable();
    await writer.write("Existing notes");
    await writer.close();
  });
  await choose.click();
  await page.locator("#error").getByText(/already contains/).waitFor();
  assert.equal(await status(), undefined);
  assert.equal(await file(), "Existing notes");
  await page.evaluate(async () => (await window.showDirectoryPicker()).removeEntry("BrowserIQ Favorites.md"));
  await choose.click();
  await page.getByRole("status").getByText(/^On\. 2 favorites in “OneDrive”, updated /).waitFor();
  assert.ok(await warning.isHidden());
  assert.equal(await led(), "on");
  let text = await file();
  assert.ok(text.includes("\nFavorites: 2\n"));
  assert.ok(text.includes("- Expense \\*reports\\* — https://contoso.example/expenses?view=mine — Work"));
  assert.ok(text.includes("- Bank — https://bank.example/ — Private"));
  assert.ok(!text.includes("s3cret"));
  assert.ok(!text.includes("Single-use link") && !text.includes("eyJ"));
  assert.match(await page.getByRole("status").innerText(), /1 skipped · 1 modified/);
  await page.getByText("View skipped and modified favorites").click();
  const details = page.locator("#review-list");
  await details.getByText(/Skipped: Single-use link/).waitFor();
  assert.match(await details.innerText(), /Modified: Expense \*reports\* — contoso\.example/);
  assert.doesNotMatch(await details.innerText(), /s3cret|temporary|https:/);
  assert.doesNotMatch(JSON.stringify(await status()), /Single-use link|contoso|s3cret/);

  const first = await status();
  await page.evaluate(() => chrome.runtime.sendMessage({ target: "worker", type: "sync-now" }));
  assert.deepEqual(await status(), first, "unchanged favorites are not rewritten");

  await bank.uncheck();
  await page.getByRole("status").getByText(/^On\. 1 favorite in /).waitFor();
  text = await file();
  assert.ok(text.includes("\nFavorites: 1\n") && !text.includes("bank.example"));
  await page.reload();
  assert.ok(await work.isChecked() && !await bank.isChecked());
  assert.ok(await page.getByRole("checkbox", { name: /^Search .*Private$/ }).isChecked());

  await page.evaluate(async () => {
    const [match] = await chrome.bookmarks.search({ url: "https://bank.example/" });
    if (match) await chrome.bookmarks.update(match.id, { title: "Bank statements" });
    const [work] = await chrome.bookmarks.search({ title: "Work" });
    if (!work) throw new Error("Work folder missing");
    const child = await chrome.bookmarks.create({ parentId: work.id, title: "New folder" });
    await chrome.bookmarks.create({ parentId: child.id, title: "New private link", url: "https://new.example/" });
    await chrome.bookmarks.create({ parentId: work.id, title: "Timesheets", url: "https://contoso.example/time" });
  });
  await page.getByRole("status").getByText(/^On\. 2 favorites in /).waitFor();
  text = await file();
  assert.ok(text.includes("- Timesheets — https://contoso.example/time — Work"));
  assert.ok(!text.includes("bank.example") && !text.includes("new.example"));
  const child = page.getByRole("checkbox", { name: /^OneDrive .*Work \/ New folder$/ });
  assert.ok(!await child.isChecked());

  await page.evaluate(async () => {
    await chrome.storage.local.remove("syncFolderIds");
    await chrome.runtime.sendMessage({ target: "worker", type: "sync-now" });
  });
  await page.getByRole("status").getByText(/^Paused\. Choose OneDrive folders/).waitFor();
  assert.equal(await led(), "warn");
  const resume = page.getByRole("button", { name: "Resume syncing" });
  assert.ok(await resume.isDisabled() && !await work.isChecked());
  await page.evaluate(async () => {
    await chrome.storage.local.set({ syncFolderIds: "corrupt" });
    await chrome.runtime.sendMessage({ target: "worker", type: "sync-now" });
  });
  assert.equal(await file(), text, "invalid approvals must not overwrite the previous copy");
  await work.check();
  await child.check();
  await page.evaluate(() => chrome.runtime.sendMessage({ target: "worker", type: "sync-now" }));
  assert.equal(await file(), text, "older installations must confirm before any write");
  await resume.click();
  await page.getByRole("status").getByText(/^On\. 3 favorites in /).waitFor();
  assert.ok((await file()).includes("new.example"));

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.locator("#copy").getByText("Copilot copy is on · 3 favorites", { exact: true }).waitFor();
  assert.equal(await popup.locator("#copy-state").getAttribute("data-state"), "on");
  assert.equal(await popup.locator("#settings").textContent(), "Settings");
  await popup.close();

  await work.uncheck();
  await page.getByRole("status").getByText(/^On\. 1 favorite in /).waitFor();
  await child.uncheck();
  await page.getByRole("status").getByText(/^On\. 0 favorites in /).waitFor();
  assert.doesNotMatch(await file(), /https:/);
  assert.ok(await details.isHidden());

  await page.getByRole("button", { name: "Stop and delete the copy" }).click();
  await page.locator("#controls:not([disabled])").waitFor();
  await page.getByRole("button", { name: "Choose OneDrive folder" }).waitFor();
  assert.ok(await warning.isVisible());
  assert.equal(await file(), "");
  assert.equal(await led(), "off");
  assert.deepEqual(await page.evaluate(async () => ({
    keys: Object.keys(await chrome.storage.local.get(null)),
    offscreen: (await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] })).length,
    badge: await chrome.action.getBadgeText({}),
  })), { keys: [], offscreen: 0, badge: "" });
  assert.equal(await page.locator("#error").textContent(), "");
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
});
