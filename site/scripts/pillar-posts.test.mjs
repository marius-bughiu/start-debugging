import test from "node:test";
import assert from "node:assert/strict";
import { rankTopicGuides, selectPillarPosts } from "../src/lib/pillar-posts.mjs";

const post = (slug, tags) => ({ slug, data: { tags } });
test("a scoped async guide keeps .NET concurrency and excludes another language's async API", () => {
  const posts = [post("csharp", ["async", "csharp"]), post("dart", ["async", "dart"]), post("ef", ["concurrency", "ef-core"])];
  assert.deepEqual(selectPillarPosts(posts, ["async", "concurrency"], ["csharp", "ef-core"]).map((p) => p.slug), ["csharp", "ef"]);
});
test("technology scope cannot admit an unrelated subject", () => {
  assert.deepEqual(selectPillarPosts([post("json", ["json", "csharp"])], ["async"], ["csharp"]), []);
});
test("matching either required technology is sufficient and cross-stack posts remain eligible", () => {
  const posts = [post("mixed", ["async", "csharp", "flutter"]), post("runtime", ["threading", "dotnet"])];
  assert.deepEqual(selectPillarPosts(posts, ["async", "threading"], ["csharp", "dotnet"]), posts);
});
test("unscoped pillars retain existing any-topic matching, input order and object identity", () => {
  const posts = [post("second", ["async"]), post("first", ["concurrency"]), post("untagged", undefined)];
  const selected = selectPillarPosts(posts, ["async", "concurrency"]);
  assert.deepEqual(selected, posts.slice(0, 2));
  assert.equal(selected[0], posts[0]);
  assert.equal(posts.length, 3);
});
test("reviewed aliases and tag casing match in both topic and required scope", () => {
  const posts = [post("ef", ["Concurrency", "efcore"])];
  assert.deepEqual(selectPillarPosts(posts, ["CONCURRENCY"], ["ef-core"]), posts);
});

test("ranking counts each canonical topic once and keeps title ties in input order", () => {
  const source = post("mixed", ["EFCORE", "ef-core", "efcore", "async", "VSCode"]);
  const repeated = { data: { title: "A", indexTags: ["EF-Core", "efcore", "EFCORE"] } };
  const first = { data: { title: "A", indexTags: ["async"], indexRequireAnyTags: ["vs-code"] } };
  const strong = { data: { title: "Z", indexTags: ["async", "vs-code"] } };
  const other = { data: { title: "B", indexTags: ["async"] } };
  const guides = Object.freeze([other, first, repeated, strong]);
  assert.deepEqual(rankTopicGuides(source, guides), [strong, first, repeated]);
  assert.deepEqual(rankTopicGuides(source, guides, 1), [strong]);
  assert.deepEqual(rankTopicGuides(source, guides, 4), [strong, first, repeated, other]);
  for (const limit of [0, -1, 1.5]) assert.deepEqual(rankTopicGuides(source, guides, limit), []);
  assert.deepEqual(rankTopicGuides(post("untagged"), guides), []);
});
