import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

test("popup searches only on request; settings folders and onboarding work offline", async t => {
  const dist = resolve("apps", "edge-extension", "dist");
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  // Install opens settings once; Chromium may reuse the start tab, so check before opening our own page.
  for (let tries = 0; !context.pages().some(open => open.url().endsWith("/settings.html")); tries++) {
    assert.ok(tries < 50, "settings open once after install");
    await new Promise(done => setTimeout(done, 100));
  }
  const page = await context.newPage();
  await page.goto("chrome://extensions/");
  const id = await page.locator("extensions-item").filter({ hasText: "BrowserIQ" }).getAttribute("id");
  assert.ok(id);
  const errors: string[] = [];
  const network: string[] = [];
  context.on("page", opened => opened.on("pageerror", e => errors.push(e.message)));
  page.on("pageerror", e => errors.push(e.message));
  context.on("request", req => {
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
  assert.equal(await page.locator("#copy").textContent(), "Copilot copy is off");
  assert.equal(await page.locator("#copy-state").getAttribute("data-state"), "off");
  assert.equal(await page.locator("#settings").textContent(), "Set up");
  const folderId = await page.evaluate(async () => {
    const folder = await chrome.bookmarks.create({ title: "Hidden" });
    const child = await chrome.bookmarks.create({ title: "Child", parentId: folder.id });
    await chrome.bookmarks.create({
      parentId: child.id, title: "Foundry hidden", url: "https://hidden.example/",
    });
    await chrome.bookmarks.create({ title: "Foundry <img>", url: "https://www.visible.example/" });
    return folder.id;
  });

  const query = page.getByRole("searchbox", { name: "Search your Edge favorites" });
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("alert").getByText("Type something to search, or choose Show all.").waitFor();
  await query.fill("Foundry");
  assert.equal(await page.locator("html").getAttribute("data-tree-read"), null);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByText("2 results", { exact: true }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-tree-read"), "yes");
  assert.equal(await page.locator("img").count(), 0);
  const visible = page.getByRole("link", { name: "Foundry <img> www.visible.example", exact: true });
  assert.equal(await visible.locator(".orb").textContent(), "V");
  assert.equal(await page.locator("#error").textContent(), "");

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${id}/settings.html`);
  const version = await settings.evaluate(() => chrome.runtime.getManifest().version);
  assert.equal(await settings.locator("#version").textContent(), version);
  const hidden = settings.getByRole("checkbox", { name: /^Search .*Hidden$/ });
  const child = settings.getByRole("checkbox", { name: /^Search .*Hidden \/ Child$/ });
  const copy = settings.getByRole("checkbox", { name: /^OneDrive .*Hidden \/ Child$/ });
  assert.ok(await hidden.isChecked() && await child.isChecked() && await child.isEnabled());
  assert.ok(!await copy.isChecked());
  await hidden.uncheck();
  await child.and(settings.locator("input[disabled]:not(:checked)")).waitFor();
  assert.ok(await copy.isEnabled() && !await copy.isChecked());

  await page.reload();
  await query.fill("Foundry");
  await query.press("Enter");
  await page.getByText("1 result", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link").getAttribute("href"), "https://www.visible.example/");
  await page.getByRole("button", { name: "Show all" }).click();
  await page.getByText("1 result", { exact: true }).waitFor();
  const stored = await page.evaluate(() => chrome.storage.local.get(null));
  assert.deepEqual(stored, { excludedIds: [folderId] });

  await hidden.check();
  await child.and(settings.locator("input:not([disabled]):checked")).waitFor();
  await page.getByRole("button", { name: "Show all" }).click();
  await page.getByText("2 results", { exact: true }).waitFor();

  await page.evaluate(() => chrome.storage.local.set({ excludedIds: "corrupt" }));
  await page.getByRole("button", { name: "Show all" }).click();
  await page.getByRole("alert").getByText(/^Couldn't read favorites/).waitFor();
  assert.equal(await page.getByRole("link").count(), 0);
  await settings.reload();
  await settings.locator("#folder-error").getByText(/^Couldn't load your folders/).waitFor();
  assert.equal(await settings.getByRole("checkbox").count(), 0);
  assert.ok(await settings.getByRole("button", { name: "Choose OneDrive folder" }).isDisabled());
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
});
