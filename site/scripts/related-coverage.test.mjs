import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { relatedCoverage } from "./related-coverage.mjs";

test("coverage separates recommendations from same-language article and guide links", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "related-coverage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function page(slug, body = "", metadata = "") {
    const file = path.join(root, `${slug}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `---\ntitle: Example\n${metadata}\n---\n${body}`);
  }
  page("blog/2026/01/source", [
    "[reference][id]", "", "[id]: ../reference/#section", "",
    "![image](/2026/01/alone/)", "`[code](/2026/01/alone/)`",
    "[external](https://other.example/2026/01/alone/)",
  ].join("\n"), "relatedPosts: [2026/01/pick]");
  page("blog/2026/01/pick");
  page("blog/2026/01/alone", "[self](/2026/01/alone/)");
  page("blog/2026/01/reference");
  page("blog/2026/01/draft", "[ignored](/2026/01/alone/)", "draft: true");
  page("pillars/guide", '<a href="https://startdebugging.net/2026/01/source/?a=b">Source</a>');
  page("pillars/es/guide", "[ignored](/2026/01/alone/)", "lang: es");
  page("blog/es/2026/01/source", "", "lang: es");

  assert.deepEqual(relatedCoverage(root, "en"), {
    articles: 4,
    never: ["/2026/01/alone/", "/2026/01/reference/", "/2026/01/source/"],
    unlinked: ["/2026/01/alone/"],
  });
  assert.deepEqual(relatedCoverage(root, "es").unlinked, ["/es/2026/01/source/"]);
});
