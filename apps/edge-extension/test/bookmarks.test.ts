import assert from "node:assert/strict";
import test from "node:test";
import { exportFavorites, favoritesDocument, folders, retrieve } from "@browseriq/shared/bookmarks";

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
  assert.deepEqual(retrieve(tree, exclude, { tool: "get_bookmark", id: "1" }),
    { bookmarks: [], truncated: false });
  assert.deepEqual(retrieve(tree, exclude, { tool: "get_bookmark", id: "4" }).bookmarks,
    [{ id: "4", title: "Foundry", url: "https://example.org/" }]);
  assert.deepEqual(retrieve(tree, exclude, { tool: "list_bookmarks" }).bookmarks.map(b => b.id),
    ["2", "3", "4"]);
  assert.deepEqual(retrieve(tree, exclude, { tool: "search_bookmarks", query: "foundry" })
    .bookmarks.map(b => b.id), ["4", "3", "2"]);
});

test("matches all keywords across the path, title and URL; preserves ties", () => {
  const search = (query: string) => retrieve(tree, new Set(), { tool: "search_bookmarks", query })
    .bookmarks.map(b => b.id);
  assert.deepEqual(search("  ＦＯＵＮＤＲＹ  "), ["1", "4", "3", "2"]);
  assert.deepEqual(search("dOcS example.org   LEARN"), ["2"]);
  assert.deepEqual(search("foundry missing"), []);
});

test("rejects blank or oversized searches and invalid limits instead of listing everything", () => {
  assert.throws(() => retrieve(tree, new Set(), { tool: "get_bookmark", id: " " }), RangeError);
  for (const query of ["", " \t ", "a".repeat(201)]) {
    assert.throws(() => retrieve(tree, new Set(), { tool: "search_bookmarks", query }), RangeError);
  }
  for (const limit of [-1, 0, 0.5, 26, NaN]) {
    assert.throws(() => retrieve(tree, new Set(), { tool: "list_bookmarks", limit }), RangeError);
  }
});

test("caps results after ranking and reports whether more exist", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    id: `${i + 1}`, title: i === 24 ? "Azure" : "About Azure", url: "https://example.org/",
  }));
  const top = retrieve(many, new Set(), { tool: "search_bookmarks", query: "azure" });
  assert.equal(top.bookmarks.length, 10);
  assert.equal(top.bookmarks[0]?.id, "25");
  assert.equal(top.truncated, true);
  const all = retrieve(many, new Set(), { tool: "list_bookmarks", limit: 25 });
  assert.equal(all.bookmarks.length, 25);
  assert.equal(all.truncated, false);
});

test("omits malformed, non-web and embedded-credential URLs", () => {
  const urls = ["invalid", "edge://favorites", "javascript:void(0)", "file:///example",
    "https://user@example.org", "https://example.org/"];
  const nodes = urls.map((url, i) => ({ id: `${i + 1}`, title: "Site", url }));
  assert.deepEqual(retrieve(nodes, new Set(), { tool: "list_bookmarks" }).bookmarks,
    [{ id: "6", title: "Site", url: "https://example.org/" }]);
});

test("OneDrive export writes one self-contained line per web favorite and honours exclusions", () => {
  const exported = exportFavorites(tree, new Set(["a"]));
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
  const lines = exportFavorites([{ id: "f", title: "Work", children: nodes }], new Set()).body.split("\n");
  assert.deepEqual(lines.slice(0, 3), [
    "- Line break \\<img src=x\\> \\[link\\](https://evil) \\*bold\\* — <https://example.org/a?q=azure#frag> — Work",
    "- Callback — <https://app.example/cb> — Work",
    "- Untitled favorite — <https://example.org/?keyword=ok> — Work",
  ]);
  assert.equal(lines.length, 4);
  assert.equal(lines[3], `- ${"b".repeat(299)}… — <https://example.org/long> — Work`);
});
