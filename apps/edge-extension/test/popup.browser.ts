import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

test("unpacked popup reads only on request and applies persistent exclusions offline", async t => {
  const dist = resolve("apps", "edge-extension", "dist");
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  await page.goto("chrome://extensions/");
  const id = await page.locator("extensions-item").filter({ hasText: "BrowserIQ" }).getAttribute("id");
  assert.ok(id);
  const errors: string[] = [];
  const network: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", req => {
    if (/^(https?|wss?):/.test(req.url())) network.push(req.method());
  });
  await context.setOffline(true);
  await page.addInitScript(() => {
    const getTree = chrome.bookmarks.getTree.bind(chrome.bookmarks);
    Object.defineProperty(chrome.bookmarks, "getTree", {
      value: () => {
        document.documentElement.dataset.treeRead = "yes";
        return getTree();
      },
    });
  });
  await page.goto(`chrome-extension://${id}/popup.html`);
  const folderId = await page.evaluate(async () => {
    const folder = await chrome.bookmarks.create({ title: "Hidden" });
    const child = await chrome.bookmarks.create({ title: "Child", parentId: folder.id });
    await chrome.bookmarks.create({
      parentId: child.id, title: "Foundry hidden", url: "https://hidden.example/",
    });
    await chrome.bookmarks.create({ title: "Foundry <img>", url: "https://visible.example/" });
    return folder.id;
  });
  const query = page.getByRole("searchbox");
  await query.fill("Foundry");
  assert.equal(await page.locator("html").getAttribute("data-tree-read"), null);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByText("2 results", { exact: true }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-tree-read"), "yes");
  assert.equal(await page.locator("img").count(), 0);
  await page.getByText("Excluded folders").click();
  await page.getByRole("checkbox", { name: /Hidden$/ }).check();
  await page.getByRole("checkbox", { name: /Hidden \/ Child$/ }).and(
    page.locator("input[disabled]:checked"),
  ).waitFor();
  assert.equal(await page.getByRole("link").count(), 0);
  await page.reload();
  await query.fill("Foundry");
  await query.press("Enter");
  await page.getByText("1 result", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link").getAttribute("href"), "https://visible.example/");
  await page.getByText("List favorites").click();
  await page.getByText("1 result", { exact: true }).waitFor();
  const stored = await page.evaluate(() => chrome.storage.local.get(null));
  assert.deepEqual(Object.keys(stored).sort(), ["excludedIds", "lastRequest"]);
  assert.deepEqual(stored.excludedIds, [folderId]);
  assert.equal(typeof stored.lastRequest, "number");

  await page.evaluate(() => chrome.storage.local.set({ excludedIds: "corrupt" }));
  await page.getByText("List favorites").click();
  await page.getByRole("alert").waitFor();
  assert.equal(await page.getByRole("link").count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
});
