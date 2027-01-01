import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import { JSDOM } from "jsdom";
import rehypeRaw from "rehype-raw";
import { rehypeHeadingGenerics } from "../src/lib/rehype-heading-generics.mjs";
import { rehypeHeadingTargets } from "../src/lib/rehype-heading-targets.mjs";

const site = join(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "heading-generics-"));
const original = await createMarkdownProcessor({ syntaxHighlight: false, rehypePlugins: [rehypeRaw] });
const processor = await createMarkdownProcessor({
  syntaxHighlight: false, rehypePlugins: [rehypeRaw, rehypeHeadingTargets, rehypeHeadingGenerics],
});
const labels = {
  en: "On this page", es: "En esta página", "pt-br": "Nesta página",
  de: "Auf dieser Seite", ru: "На этой странице", ja: "このページの内容",
};
const fixtures = new Map();
for (const lang of Object.keys(labels)) {
  const post = join(site, "src/content/blog", lang === "en" ? "" : lang,
    "2026/06/what-is-valuetask-and-when-is-it-worth-it.md");
  // Exercise the translated headings in source order without building the articles.
  fixtures.set(lang, readFileSync(post, "utf8").match(/^## .+$/gm).join("\n\n"));
}
fixtures.set("cases", [
  "## Task", "### Task<T>", "## Task<string>", "## Task", "## `Task<T>`", "## Task&lt;T&gt;",
  "## Validate<TValidator>() and *IAsyncEnumerable<string>* after",
  "### Why GetFieldValue<T> and not `as int?`",
  "### DbContextOptions<IhrKontext> and DbContextOptions<SeuContexto>",
  "## DbContextOptions<ВашКонтекст>",
  '<h2 id="kept-id">Explicit</h2>',
].join("\n\n"));
fixtures.set("targets", [
  "## Coverage", "### Coverage (%)", "## Coverage", "## Coverage (%)", "#### Coverage 2",
  "## `??`", "### `??`", "## Section", "## Section", "## 確認", "### 確認",
  "## Task<T>", "### Task<T> (%)", "## Task&lt;T&gt;",
  "## Custom", '<h2 id="custom">Legacy</h2>', '<span id="custom-1"></span>',
  '<a name="old"></a>', "## Old", '<h3 id="Kept.ID">Explicit</h3>',
].join("\n\n"));
const pageIds = [
  "main-content", "search-overlay-title", "search-status", "pagefind-search",
  "related-heading", "topic-guides-heading", "comments-heading",
  "inline-subscribe-heading", "footer-newsletter-heading", "footer-newsletter-email",
];
fixtures.set("page", [
  ...pageIds.map(id => "## " + id.replaceAll("-", " ")), "### Main content",
].join("\n\n"));

after(() => rmSync(root, { recursive: true, force: true }));
before(async () => {
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  symlinkSync(join(site, "node_modules"), join(root, "node_modules"), "dir");
  for (const part of ["astro.config.mjs", "src/lib", "src/components/TableOfContents.astro"]) {
    cpSync(join(site, part), join(root, part), { recursive: true });
  }
  mkdirSync(join(root, "src/pages"));
  for (const [name, markdown] of fixtures) {
    writeFileSync(join(root, "src", name + ".md"), markdown);
    writeFileSync(join(root, "src/pages", name + ".astro"), `---
import TableOfContents from "../components/TableOfContents.astro";
import { Content, getHeadings } from "../${name}.md";
---
<TableOfContents headings={getHeadings()} lang="${name in labels ? name : "en"}" collapsed />
<article data-headings={JSON.stringify(getHeadings())}><Content /></article>`);
  }
  const cwd = process.cwd();
  try {
    process.chdir(root);
    const { build } = await import("astro");
    await build({
      root, logLevel: "error", site: "https://fixture.invalid", build: { concurrency: 2 },
      cacheDir: join(root, "cache"), vite: { cacheDir: join(root, "vite") },
    });
  } finally {
    process.chdir(cwd);
  }
});

function checkTargets(name, expected) {
  const page = JSDOM.fragment(readFileSync(join(root, "dist", name, "index.html"), "utf8"));
  const article = page.querySelector("article");
  const headings = [...article.querySelectorAll("h1,h2,h3,h4,h5,h6")];
  assert.deepEqual(headings.map(h => h.id), expected);
  assert.deepEqual(JSON.parse(article.dataset.headings), headings.map(h => ({
    depth: Number(h.localName[1]), slug: h.id, text: h.textContent,
  })));
  const ids = [...page.querySelectorAll("[id]")].map(node => node.id);
  assert.ok(ids.every(id => id && !/\s/.test(id)));
  assert.equal(new Set(ids).size, ids.length);
  const sections = headings.filter(h => h.matches("h2,h3"));
  const links = [...page.querySelectorAll("nav a")];
  assert.deepEqual(links.map(a => a.getAttribute("href")), sections.map(h => "#" + h.id));
  assert.deepEqual(links.map(a => a.textContent), sections.map(h => h.textContent));
  return page;
}

async function checkContents(name, expected) {
  const { metadata } = await original.render(fixtures.get(name));
  const page = checkTargets(name, metadata.headings.map(h => h.slug));
  const headings = [...page.querySelectorAll("article h2, article h3")];
  assert.deepEqual(headings.map(h => h.textContent), expected);
  return page;
}

for (const [lang, label] of Object.entries(labels)) {
  test(`${lang} ValueTask headings and contents retain type arguments and original IDs`, async () => {
    const expected = fixtures.get(lang).split("\n\n").map(line => line.slice(3));
    const page = await checkContents(lang, expected);
    assert.equal(page.querySelector("nav summary").textContent, label);
    assert.equal(page.querySelectorAll("article h2 *").length, 0);
    if (lang === "en") {
      const generics = [...page.querySelectorAll("h2")].filter(h => h.textContent.includes("<T>"));
      assert.deepEqual(generics.map(h => h.id), [
        "what-valuetask-actually-is", "ivaluetasksource-the-pooling-that-makes-it-really-pay", "when-to-stay-on-task",
      ]);
    }
  });
}

test("duplicate names, nested sections and inline formatting keep their original targets", async () => {
  const page = await checkContents("cases", [
    "Task", "Task<T>", "Task<string>", "Task", "Task<T>", "Task<T>",
    "Validate<TValidator>() and IAsyncEnumerable<string> after",
    "Why GetFieldValue<T> and not as int?",
    "DbContextOptions<IhrKontext> and DbContextOptions<SeuContexto>",
    "DbContextOptions<ВашКонтекст>", "Explicit",
  ]);
  assert.equal(page.querySelector("h2 code").textContent, "Task<T>");
  assert.equal(page.querySelector("h2 em").textContent, "IAsyncEnumerable<string>");
  assert.equal(page.querySelector("h3 code").textContent, "as int?");
});

test("repairs reserve later suffixes, explicit targets and old named anchors", () => {
  checkTargets("targets", [
    "coverage", "coverage-3", "coverage-1", "coverage--1", "coverage-2",
    "section-2", "-1", "section", "section-1", "確認", "確認-1",
    "task", "task-1", "taskt", "custom-2", "custom", "old-1", "Kept.ID",
  ]);
});

test("generated headings leave skip, search, landmark and form targets alone", () => {
  checkTargets("page", ["main-content-2", ...pageIds.slice(1).map(id => id + "-1"), "main-content-1"]);
});

test("only reserve article controls on pages that can render them", async () => {
  const id = "inline-subscribe-2026-01-example";
  const markdown = "## Inline subscribe 2026 01 example\n\n## Related heading";
  for (const [path, lang, expected] of [
    ["blog/2026/01/example", "en", [id + "-1", "related-heading-1"]],
    ["blog/2026/01/another", "en", [id, "related-heading-1"]],
    ["blog/ja/2026/01/example", "ja", [id, "related-heading-1"]],
    ["pillars/example", "en", [id, "related-heading"]],
  ]) {
    const fileURL = new URL(`../src/content/${path}.md`, import.meta.url);
    const options = { fileURL, frontmatter: { lang } };
    const { code, metadata } = await processor.render(markdown, options);
    assert.deepEqual([...JSDOM.fragment(code).querySelectorAll("h2")].map(h => h.id), expected);
    assert.deepEqual(metadata.headings.map(h => h.slug), expected);
  }
});

test("markup, prose, code and already escaped type arguments render unchanged", async () => {
  const markdown = [
    '## API<BR>Next<em>word</em> <a name="old">link</a> <my-tag>custom</my-tag>',
    "### Text<Mark>highlight</Mark > and Label<Widget>paired</Widget>",
    "## `Task<T>` and Task&lt;T&gt; and List\\<T\\>",
    "## [Link](#old) and **bold**",
    "Body <strong>markup</strong> and Task<T>.",
    "#### Task<T>",
    "```text\n## Task<T>\n```",
  ].join("\n\n");
  assert.deepEqual(await processor.render(markdown), await original.render(markdown));
});
