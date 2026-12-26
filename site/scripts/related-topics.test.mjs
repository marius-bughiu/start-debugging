import assert from "node:assert/strict";
import test from "node:test";
import { rankRelatedPosts } from "../src/lib/related-posts.mjs";

const post = (name, tags, description, pubDate) => ({
  slug: `2026/01/${name}`,
  data: { title: "Missing context", tags, description, pubDate },
});

test("shared error text cannot bridge unrelated technologies", () => {
  const source = post("source", ["errors", "flutter-3"]);
  const other = post("other", ["errors", "github-copilot-cli"]);
  const dotnet = post("dotnet", ["errors", "efcore-11"]);
  const both = post("both", ["errors", "dart", "claude"]);
  const unknown = post("unknown", ["errors", "darts"]);
  const posts = [source, other, dotnet, both, unknown];
  assert.deepEqual(rankRelatedPosts(source, posts), [both, unknown]);
  assert.deepEqual(rankRelatedPosts(both, posts), [other, source, unknown]);
  source.data.relatedPosts = ["2026/01/other"];
  assert.deepEqual(rankRelatedPosts(source, posts), [other, both, unknown]);
});

test("rare words in localized descriptions break subject ties before recency", () => {
  const source = post("source", ["sql"], "Transacción conexión");
  const rare = post("rare", ["sql"], "transacción", "2026-01-01");
  const common = post("common", ["sql"], "conexión conexión conexión", "2026-01-03");
  const extra = post("extra", ["sql"], "conexión", "2026-01-02");
  const posts = [source, common, extra, rare];
  for (const p of posts) p.data.lang = "es";
  assert.deepEqual(rankRelatedPosts(source, posts), [rare, common, extra]);
});

test("title overlap favors a focused match and does not override stronger subjects", () => {
  const source = post("source", ["sql", "dapper"], "transaction");
  const focused = post("focused", ["sql"], "", "2026-01-01");
  const loose = post("loose", ["sql"], "deployment indexing", "2026-01-02");
  const strong = post("strong", ["sql", "dapper"]);
  focused.data.title = loose.data.title = "Transaction";
  assert.deepEqual(rankRelatedPosts(source, [source, loose, strong, focused]), [strong, focused, loose]);
});
