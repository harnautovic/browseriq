import assert from "node:assert/strict";
import test from "node:test";
import { exportFavorites, favoritesDocument, folders, retrieve } from "../src/bookmarks.ts";

const tree = [{
  id: "0", title: "", children: [
    { id: "a", title: "Docs", children: [
      { id: "b", title: "Private", children: [
        { id: "1", title: "Foundry", url: "https://hidden.example/", dateLastUsed: 123 },
      ] },
    ] },
    { id: "c", title: "Docs", children: [
      { id: "2", title: "Learn", url: "https://example.org/foundry" },
      { id: "3", title: "Foundry tips", url: "https://example.org/tips" },
      { id: "4", title: "Foundry", url: "https://example.org/", dateLastUsed: 456 },
    ] },
  ],
}];

test("folder IDs disambiguate duplicate names; exclusions prune all operations", () => {
  assert.deepEqual(folders(tree).map(f => [f.id, f.parents.map(p => p.id)]),
    [["a", []], ["b", ["a"]], ["c", []]]);
  const exclude = new Set(["a"]);
  assert.deepEqual(retrieve(tree, exclude, null).bookmarks.map(b => b.id), ["2", "3", "4"]);
  assert.deepEqual(retrieve(tree, exclude, "foundry").bookmarks.map(b => b.id), ["4", "3", "2"]);
});

test("matches all keywords across the path, title and URL; preserves ties", () => {
  const search = (query: string) => retrieve(tree, new Set(), query).bookmarks.map(b => b.id);
  assert.deepEqual(search("  ＦＯＵＮＤＲＹ  "), ["1", "4", "3", "2"]);
  assert.deepEqual(search("dOcS example.org   LEARN"), ["2"]);
  assert.deepEqual(search("foundry missing"), []);
});

test("rejects blank or oversized searches and invalid limits instead of listing everything", () => {
  for (const query of ["", " \t ", "a".repeat(201)]) {
    assert.throws(() => retrieve(tree, new Set(), query), RangeError);
  }
  for (const limit of [-1, 0, 0.5, 26, NaN]) {
    assert.throws(() => retrieve(tree, new Set(), null, limit), RangeError);
  }
});

test("caps results after ranking and reports whether more exist", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    id: `${i + 1}`, title: i === 24 ? "Azure" : "About Azure", url: "https://example.org/",
  }));
  const top = retrieve(many, new Set(), "azure");
  assert.equal(top.bookmarks.length, 10);
  assert.equal(top.bookmarks[0]?.id, "25");
  assert.equal(top.truncated, true);
  const all = retrieve(many, new Set(), null, 25);
  assert.equal(all.bookmarks.length, 25);
  assert.equal(all.truncated, false);
});

test("omits malformed, non-web and embedded-credential URLs", () => {
  const urls = ["invalid", "edge://favorites", "javascript:void(0)", "file:///example",
    "https://user@example.org", "https://example.org/"];
  const nodes = urls.map((url, i) => ({ id: `${i + 1}`, title: "Site", url }));
  assert.deepEqual(retrieve(nodes, new Set(), null).bookmarks,
    [{ id: "6", title: "Site", url: "https://example.org/" }]);
});

test("OneDrive exports only direct children of approved folders, never inferred descendants", () => {
  assert.equal(exportFavorites(tree, new Set()).count, 0);
  assert.equal(exportFavorites(tree, new Set(["a"])).count, 0);
  assert.equal(exportFavorites(tree, new Set(["b"])).body, "- Foundry — <https://hidden.example/> — Private");
  const exported = exportFavorites(tree, new Set(["c"]));
  assert.equal(exported.count, 3);
  assert.equal(exported.body, [
    "- Learn — <https://example.org/foundry> — Docs",
    "- Foundry tips — <https://example.org/tips> — Docs",
    "- Foundry — <https://example.org/> — Docs",
  ].join("\n"));
  const document = favoritesDocument(exported, new Date(Date.UTC(2026, 11, 26, 16)));
  assert.match(document, /^# BrowserIQ favorites\n/);
  assert.ok(document.includes("\nUpdated: 2026-12-26T16:00:00.000Z\nFavorites: 3\n\n- Learn"));
  assert.ok(document.endsWith("— Docs\n"));
});

function exportWork(nodes: { id: string; title: string; url: string }[]) {
  return exportFavorites([{ id: "f", title: "Work", children: nodes }], new Set(["f"]));
}

test("OneDrive export drops secret link parts and neutralises titles", () => {
  const nodes = [
    { id: "1", title: "Line\nbreak <img src=x> [link](https://evil) *bold*",
      url: "https://example.org/a?q=azure&access_token=abc&sig=def&X-Amz-Signature=1#frag" },
    { id: "2", title: "\u202ECallback", url: "https://app.example/cb#id_token=xyz" },
    { id: "3", title: " ", url: "https://example.org/?api_key=1&code=2&keyword=ok" },
    { id: "4", title: "Signed in", url: "https://user:pass@example.org/" },
    { id: "5", title: "a".repeat(400), url: "javascript:alert(1)" },
    { id: "6", title: "b".repeat(400), url: "https://example.org/long" },
  ];
  const lines = exportWork(nodes).body.split("\n");
  assert.deepEqual(lines.slice(0, 3), [
    "- Line break \\<img src=x\\> \\[link\\](https://evil) \\*bold\\* — <https://example.org/a?q=azure#frag> — Work",
    "- Callback — <https://app.example/cb> — Work",
    "- Untitled favorite — <https://example.org/?keyword=ok> — Work",
  ]);
  assert.equal(lines.length, 4);
  assert.equal(lines[3], `- ${"b".repeat(299)}… — <https://example.org/long> — Work`);
});

test("private access paths stay local without changing the original bookmarks", () => {
  const urls = [
    "https://example.org/reset-password/temporary",
    "https://example.org/a/%74oken%2Ftemporary",
    "https://example.org/open/Bearer%20temporary",
    "https://example.org/app;jsessionid=temporary",
    "https://example.org/open/0123456789abcdef0123456789abcdef",
    "https://example.org/malformed/%ZZ",
  ];
  const nodes = urls.map((url, i) => ({ id: String(i + 1), title: "Private", url }));
  const exported = exportWork(nodes);
  assert.equal(exported.body, "");
  assert.equal(exported.skipped.length, nodes.length);
  const local = retrieve(nodes, new Set(), "Private");
  assert.deepEqual(local.bookmarks.map(b => b.url), urls);
});

test("export filters sensitive values under unfamiliar names but keeps ordinary deep links", () => {
  const doc = "https://example.org/sites/HR/12345678-1234-4234-8123-123456789aBc";
  const office = "https://example.org/Doc.aspx?d=w0123456789abcdef0123456789abcdef&web=1";
  const url = `${doc}?view=mine&custom=0123456789abcdef0123456789abcdef&custom=public&otp=123456#overview`;
  const clean = `${doc}?view=mine&custom=public#overview`;
  const exported = exportWork([
    { id: "1", title: url, url },
    { id: "2", title: "Report", url: "https://example.org/report?ref=Bearer%20temporary&page=2#token%3Dtemporary" },
    { id: "3", title: "Guide", url: "https://example.org/docs/authentication/setup?sort=title#intro" },
    { id: "4", title: "Office", url: `${office}&extra=${"Example7".repeat(4)}#eyJtest.payload.sample` },
  ]);
  assert.equal(exported.body, [
    `- ${clean} — <${clean}> — Work`,
    "- Report — <https://example.org/report?page=2> — Work",
    "- Guide — <https://example.org/docs/authentication/setup?sort=title#intro> — Work",
    `- Office — <${office}> — Work`,
  ].join("\n"));
  assert.equal(exported.modified.length, 3);
  assert.doesNotMatch(exported.modified.join(" "), /https:|temporary|123456/);
});

test("document and commit IDs survive only on recognized routes; author is not auth", () => {
  const id = "Example7".repeat(5);
  const urls = [
    `https://contoso.sharepoint.com/:w:/s/Team/${id}?e=demo`,
    `https://contoso-my.sharepoint.com/:x:/g/personal/demo/${id}`,
    `https://1drv.ms/w/c/abcdef0123456789/${id}?e=demo`,
    `https://docs.google.com/document/d/${id}/edit`,
    `https://github.com/example/demo/commit/${"abcdef01".repeat(5)}`,
    "https://example.org/?author=demo&page=2",
  ];
  const exported = exportWork([
    ...urls.map((url, i) => ({ id: String(i + 1), title: "Document", url })),
    { id: "7", title: "Filtered", url: `${urls[0]}&auth=temporary&authorization=temporary` },
    { id: "8", title: "Unknown site", url: `https://docs.google.com.example/document/d/${id}/edit` },
    { id: "9", title: "Unknown route", url: `https://docs.google.com/other/${id}` },
  ]);
  assert.equal(exported.count, 7);
  for (const url of urls) assert.ok(exported.body.includes(`<${url}>`), url);
  assert.equal(exported.skipped.length, 2);
  assert.equal(exported.modified.length, 1);
  assert.doesNotMatch(exported.body, /temporary/);
});

test("webhooks and private feeds stay local; Teams passcodes are removed without stripping ordinary p", () => {
  const webhook = "https://hooks.slack.com/services/T00000000/B00000000/temporary";
  const exported = exportWork([
    { id: "1", title: webhook, url: webhook },
    { id: "2", title: "Calendar", url: "https://calendar.google.com/calendar/ical/demo/private-temporary/basic.ics" },
    { id: "3", title: "Meeting", url: "https://teams.microsoft.com/meet/1234567890123?p=temporary&view=web" },
    { id: "4", title: "Page", url: "https://example.org/meet/123?p=2" },
  ]);
  assert.equal(exported.body, [
    "- Meeting — <https://teams.microsoft.com/meet/1234567890123?view=web> — Work",
    "- Page — <https://example.org/meet/123?p=2> — Work",
  ].join("\n"));
  assert.equal(exported.skipped.length, 2);
  assert.equal(exported.modified.length, 1);
  assert.doesNotMatch(JSON.stringify(exported), /temporary/);
  assert.doesNotMatch(favoritesDocument(exported, new Date()), /Slack|Calendar|webhook/);
});
