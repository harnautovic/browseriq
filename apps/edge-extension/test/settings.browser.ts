import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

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

  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#skill")]);
  assert.equal(download.suggestedFilename(), "SKILL.md");
  const skill = resolve("apps", "copilot-plugin", "appPackage", "skills", "browseriq-favorites", "SKILL.md");
  assert.equal(await readFile(await download.path(), "utf8"), await readFile(skill, "utf8"));

  const privateId = await page.evaluate(async () => {
    const work = await chrome.bookmarks.create({ title: "Work" });
    await chrome.bookmarks.create({
      parentId: work.id, title: "Expense *reports*", url: "https://contoso.example/expenses?view=mine&access_token=s3cret",
    });
    const hidden = await chrome.bookmarks.create({ title: "Private" });
    await chrome.bookmarks.create({ parentId: hidden.id, title: "Bank", url: "https://bank.example/" });
    return hidden.id;
  });
  const file = () => page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("OneDrive");
    try {
      return await (await (await folder.getFileHandle("BrowserIQ Favorites.md")).getFile()).text();
    } catch {
      return "";
    }
  });
  const status = () => page.evaluate(async () => (await chrome.storage.local.get("sync")).sync);
  const led = () => page.locator("#copy-state").getAttribute("data-state");

  assert.equal(await page.getByRole("status").textContent(), "Off. Copilot can't see your favorites.");
  assert.equal(await led(), "off");
  await page.getByRole("button", { name: "Choose OneDrive folder" }).click();
  await page.getByRole("status").getByText(/^On\. 2 favorites in “OneDrive”, updated /).waitFor();
  assert.equal(await led(), "on");
  let text = await file();
  assert.ok(text.includes("\nFavorites: 2\n"));
  assert.ok(text.includes("- Expense \\*reports\\* — <https://contoso.example/expenses?view=mine> — Other bookmarks / Work"));
  assert.ok(text.includes("- Bank — <https://bank.example/> — Other bookmarks / Private"));
  assert.ok(!text.includes("s3cret"));

  const first = await status();
  await page.evaluate(() => chrome.runtime.sendMessage({ target: "worker", type: "sync-now" }));
  assert.deepEqual(await status(), first, "unchanged favorites are not rewritten");

  await page.evaluate(id => chrome.storage.local.set({ excludedIds: [id] }), privateId);
  await page.getByRole("status").getByText(/^On\. 1 favorite in /).waitFor();
  text = await file();
  assert.ok(text.includes("\nFavorites: 1\n") && !text.includes("bank.example"));

  await page.evaluate(async () => {
    const [match] = await chrome.bookmarks.search({ url: "https://bank.example/" });
    if (match) await chrome.bookmarks.update(match.id, { title: "Bank statements" });
    const [work] = await chrome.bookmarks.search({ title: "Work" });
    if (work) await chrome.bookmarks.create({ parentId: work.id, title: "Timesheets", url: "https://contoso.example/time" });
  });
  await page.getByRole("status").getByText(/^On\. 2 favorites in /).waitFor();
  text = await file();
  assert.ok(text.includes("- Timesheets — <https://contoso.example/time> — Other bookmarks / Work"));
  assert.ok(!text.includes("bank.example"));

  await page.evaluate(() => chrome.storage.local.set({ excludedIds: "corrupt" }));
  await page.getByRole("status").getByText("Couldn't update the copy in “OneDrive”.").waitFor();
  assert.equal(await led(), "warn");
  assert.equal(await file(), text, "corrupt exclusions never overwrite the copy");
  await page.evaluate(() => chrome.storage.local.remove("excludedIds"));
  await page.getByRole("button", { name: "Update now" }).click();
  await page.getByRole("status").getByText(/^On\. 3 favorites in /).waitFor();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.locator("#copy").getByText("Copilot copy is on · 3 favorites", { exact: true }).waitFor();
  assert.equal(await popup.locator("#copy-state").getAttribute("data-state"), "on");
  assert.equal(await popup.locator("#settings").textContent(), "Settings");
  await popup.close();

  await page.getByRole("button", { name: "Stop and delete the copy" }).click();
  await page.getByRole("button", { name: "Choose OneDrive folder" }).waitFor();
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
