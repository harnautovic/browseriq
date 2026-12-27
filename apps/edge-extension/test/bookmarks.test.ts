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
  assert.equal(exportFavorites(tree, new Set(["b"])).body, "- Foundry — https://hidden.example/ — Private");
  const exported = exportFavorites(tree, new Set(["c"]));
  assert.equal(exported.count, 3);
  assert.equal(exported.body, [
    "- Learn — https://example.org/foundry — Docs",
    "- Foundry tips — https://example.org/tips — Docs",
    "- Foundry — https://example.org/ — Docs",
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
    { id: "2", title: "\u202ECallback", url: "https://app.example/cb#/done?id_token=xyz" },
    { id: "3", title: " ", url: "https://example.org/?api-key=1&Client_Secret=2&code=3" },
    { id: "4", title: "Signed in", url: "https://user:pass@example.org/" },
    { id: "5", title: "a".repeat(400), url: "javascript:alert(1)" },
    { id: "6", title: "b".repeat(400), url: "https://example.org/long" },
  ];
  const lines = exportWork(nodes).body.split("\n");
  assert.deepEqual(lines.slice(0, 3), [
    "- Line break \\<img src=x\\> \\[link\\](https://evil) \\*bold\\* — https://example.org/a?q=azure#frag — Work",
    "- Callback — https://app.example/cb — Work",
    "- Untitled favorite — https://example.org/?code=3 — Work",
  ]);
  assert.equal(lines.length, 4);
  assert.equal(lines[3], `- ${"b".repeat(299)}… — https://example.org/long — Work`);
});

test("ordinary work links are copied exactly as saved", () => {
  const id = "Example7".repeat(6);
  const guid = "12345678-1234-4234-8123-123456789abc";
  const urls = [
    `https://contoso.sharepoint.com/:p:/t/Team/${id}?e=demo&share=${id}`,
    `https://contoso-my.sharepoint.com/:w:/p/someone/${id}?xsdata=${id}%3D&sdata=${id}&clickparams=eyJBcHBOYW1lIjoiVGVhbXMifQ%3D%3D`,
    `https://contoso.sharepoint.com/sites/Hub/SitePages/Home.aspx?nav=${id}&previoussessionid=${guid}`,
    `https://app.powerbi.com/groups/me/reports/${guid}/ReportSection0123456789abcdef0123?experience=power-bi`,
    `https://engage.cloud.microsoft/main/threads/eyJfdHlwZSI6IlRocmVhZCIsImlkIjoiMTIzNDU2Nzg5MCJ9`,
    `https://contoso.seismic.com/Link/Content/${id}#/doccenter/${guid}/doc/%252F${id}?mode=view&parentId=${id}`,
    "https://contoso.service-now.com/sp?id=ticket&table=incident&sys_id=0123456789abcdef0123456789abcdef",
    `https://docs.google.com/document/d/${id}/edit`,
    `https://github.com/example/demo/commit/${"abcdef01".repeat(5)}`,
    "https://example.org/?author=demo&authuser=1&pageToken=next",
    "https://example.org/stores?code=US&state=WA",
  ];
  const exported = exportWork(urls.map((url, i) => ({ id: String(i + 1), title: "Document", url })));
  assert.deepEqual(exported.body.split("\n").map(line => line.split(" — ")[1]), urls);
  assert.deepEqual([exported.skipped, exported.modified], [[], []]);
});

test("webhooks, private feeds and sign-in tokens stay local; Teams passcodes are removed without stripping ordinary p", () => {
  const webhook = "https://hooks.slack.com/services/T00000000/B00000000/temporary";
  const jwt = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJkZW1vIn0.temporary";
  const exported = exportWork([
    { id: "1", title: webhook, url: webhook },
    { id: "2", title: "Calendar", url: "https://calendar.google.com/calendar/ical/demo/private-temporary/basic.ics" },
    { id: "3", title: "Sign in", url: `https://example.org/sign-in/${jwt}` },
    { id: "4", title: "Meeting", url: "https://teams.microsoft.com/meet/1234567890123?p=temporary&view=web" },
    { id: "5", title: "Page", url: "https://example.org/meet/123?p=2" },
    { id: "6", title: "Report", url: `https://example.org/report?state=Bearer%20${jwt}&page=2` },
  ]);
  assert.equal(exported.body, [
    "- Meeting — https://teams.microsoft.com/meet/1234567890123?view=web — Work",
    "- Page — https://example.org/meet/123?p=2 — Work",
    "- Report — https://example.org/report?page=2 — Work",
  ].join("\n"));
  assert.equal(exported.skipped.length, 3);
  assert.equal(exported.modified.length, 2);
  assert.doesNotMatch(JSON.stringify(exported), /temporary/);
  assert.doesNotMatch(favoritesDocument(exported, new Date()), /Slack|Calendar|webhook/);
});

test("session IDs, sign-in codes and encoded sign-in tokens never reach the copy", () => {
  const jwt = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJkZW1vIn0.temporary";
  const exported = exportWork([
    { id: "1", title: "Portal", url: "https://example.org/app/home;jsessionid=temporary?tab=2" },
    { id: "2", title: "List", url: "https://example.org/list?session_id=temporary&PHPSESSID=temporary&sort=new" },
    { id: "3", title: "Callback", url: "https://example.org/cb?code=temporary-temporary&state=xyz" },
    { id: "4", title: "Implicit", url: "https://example.org/cb#code=temporary-temporary&state=xyz" },
    { id: "5", title: "Encoded", url: `https://example.org/sign-in/${jwt.replaceAll(".", "%2E")}?bad=%E0%A4%A` },
  ]);
  assert.equal(exported.body, [
    "- Portal — https://example.org/app/home?tab=2 — Work",
    "- List — https://example.org/list?sort=new — Work",
    "- Callback — https://example.org/cb?state=xyz — Work",
    "- Implicit — https://example.org/cb — Work",
  ].join("\n"));
  assert.deepEqual(exported.skipped, ["Encoded — example.org — Sign-in token in link"]);
  assert.equal(exported.modified.length, 4);
  assert.doesNotMatch(JSON.stringify(exported), /temporary/);
});
