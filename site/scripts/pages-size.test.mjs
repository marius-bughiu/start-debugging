import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./pages-size.mjs", import.meta.url));

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "pages-size-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = path.join(root, "dist");
  const report = path.join(root, "report.json");
  const summary = path.join(root, "summary.md");
  const add = (name, bytes) => {
    const file = path.join(dist, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.alloc(bytes));
  };
  const run = (env = {}) => spawnSync(process.execPath, [script, dist, report], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: summary, PAGES_SIZE_WARNING_BYTES: undefined, ...env },
  });
  return { add, run, report, summary };
}

test("counts all published bytes and summarizes the five largest groups", (t) => {
  const { add, run, report, summary } = fixture(t);
  add("pt-br/2026/01/post/index.html", 50);
  add("ja/2026/01/post/index.html", 35);
  add("og/default.png", 65);
  add("2026/01/post/index.html", 55);
  add("tag/csharp/index.html", 30);
  add("wp-content/uploads/photo.jpg", 20);
  add("pagefind/fragment.bin", 10);
  add("CNAME", 7);
  add(".nojekyll", 1);
  add("og/.cache/test.png", 500);

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /::warning::/);
  const data = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(data.bytes, 272);
  assert.equal(data.files, 8);
  assert.equal(data.warningBytes, 850_000_000);
  assert.deepEqual(data.largest.map((g) => [g.name, g.bytes, g.files]), [
    ["Translated articles", 85, 2],
    ["Social previews", 65, 1],
    ["English articles", 55, 1],
    ["Tag pages", 30, 1],
    ["Article media", 20, 1],
  ]);
  const markdown = readFileSync(summary, "utf8");
  assert.match(markdown, /272 bytes in 8 files/);
  for (const group of data.largest) assert.ok(markdown.includes(group.name));
  assert.doesNotMatch(markdown, /Search index/);
});

test("warns at the threshold without failing the build", (t) => {
  const { add, run, summary } = fixture(t);
  add("index.html", 10_000);
  const result = run({ PAGES_SIZE_WARNING_BYTES: "10000" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::warning::/);
  assert.match(readFileSync(summary, "utf8"), /Warning.*0\.01 MB/);
});

test("reports a missing build as a failure instead of claiming zero bytes", (t) => {
  const { run } = fixture(t);
  assert.notEqual(run().status, 0);
});
