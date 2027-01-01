import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";

const site = join(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "topic-guides-"));
after(() => rmSync(root, { recursive: true, force: true }));
const locales = ["en", "es", "pt-br", "de", "ru", "ja"];
const prefix = (lang) => lang === "en" ? "" : lang + "/";
const hreflang = (lang) => lang === "pt-br" ? "pt-BR" : lang;
const origin = "https://fixture.invalid";
const builds = [
  { base: "/", outDir: join(root, "dist-root") },
  { base: "/preview/blog/", outDir: join(root, "dist-nested") },
];
const identifier = "Get" + "PendingOperation".repeat(4); // 67 unbroken characters
const articleTitle = (lang, slug) => `${lang} ${slug} ${identifier}`;

// Three scoped guides sort before Flutter when only one topic matches.
const guides = {
  alpha: { indexTags: ["async", "ASYNC", "async"], indexRequireAnyTags: ["csharp"] },
  beta: { indexTags: ["async"], indexRequireAnyTags: ["dotnet", "csharp"] },
  gamma: { indexTags: ["async", "concurrency"], indexRequireAnyTags: ["csharp"] },
  mobile: { indexTags: ["flutter", "dart"] },
  tools: { indexTags: ["vs-code"], indexRequireAnyTags: ["dotnet", "ef-core"] },
  draft: { indexTags: ["async", "flutter"], draft: true },
};
/** @type {[slug: string, tags: string[], expected: string[]][]} */
const articles = [
  ["flutter", ["async", "flutter"], ["mobile"]],
  ["dotnet", ["async", "csharp"], ["alpha", "beta", "gamma"]],
  ["concurrent", ["async", "csharp", "concurrency"], ["gamma", "alpha", "beta"]],
  ["mixed", ["async", "csharp", "flutter", "dart", "concurrency"], ["gamma", "mobile", "alpha"]],
  ["aliases", ["VSCODE", "EFCORE"], ["tools"]],
  ["missing-scope", ["async"], []],
  ["scope-only", ["csharp"], []],
];

before(async () => {
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  symlinkSync(join(site, "node_modules"), join(root, "node_modules"), "dir");
  for (const part of ["components", "layouts", "styles", "lib", "i18n", "content/config.ts",
    "pages/pillars/[slug].astro", "pages/[lang]/pillars/[slug].astro", "pages/[year]", "pages/[lang]/[year]"]) {
    cpSync(join(site, "src", part), join(root, "src", part), { recursive: true });
  }
  for (const lang of locales) {
    const write = (collection, slug, data, day = 1) => {
      const dir = join(root, "src/content", collection, prefix(lang), collection === "blog" ? "2026/01" : "");
      mkdirSync(dir, { recursive: true });
      const title = collection === "blog" ? articleTitle(lang, slug) : `${lang} ${slug}`;
      writeFileSync(join(dir, slug + ".md"), [
        "---", `title: ${title}`, `lang: ${lang}`, `pubDate: 2026-01-${String(day).padStart(2, "0")}`,
        "description: Fixture",
        ...Object.entries(data).map(([key, value]) => `${key}: ${JSON.stringify(value)}`), "---", "",
      ].join("\n"));
    };
    for (const [slug, data] of Object.entries(guides)) write("pillars", slug, data);
    for (const [i, [slug, tags]] of articles.entries()) write("blog", slug, { tags }, i + 1);
    if (["de", "pt-br", "ja"].includes(lang)) {
      write("blog", "local", { draft: lang === "ja" }, 4);
      write("pillars", "local", { indexTags: ["local"], draft: lang === "ja" });
    }
    if (lang === "en") write("blog", "solo", {}, 4);
  }
  const cwd = process.cwd();
  try {
    process.chdir(root);
    const { build } = await import("astro");
    for (const { base, outDir } of builds) {
      await build({
        root, base, outDir, site: origin, configFile: false, logLevel: "error", trailingSlash: "always",
        cacheDir: join(root, "cache"), vite: { cacheDir: join(root, "vite") },
        build: { concurrency: 2, inlineStylesheets: "always" },
      });
    }
  } finally {
    process.chdir(cwd);
  }
});

// JSDOM can check the built wrapping rules and keyboard targets, but doesn't lay out text.
function checkTitle(title, expected) {
  const link = title.closest("a");
  const window = title.ownerDocument.defaultView;
  assert.equal(title.textContent, expected);
  assert.equal(link.tabIndex, 0);
  link.focus();
  assert.equal(window.document.activeElement, link);
  const style = window.getComputedStyle(title);
  assert.equal(style.overflowWrap, "anywhere");
  assert.notEqual(style.whiteSpace, "nowrap");
}

for (const build of builds) {
  for (const lang of locales) testNavigation(lang, build);
  testTranslations(build, "2026/01/aliases/", locales);
  testTranslations(build, "pillars/tools/", locales);
  testTranslations(build, "2026/01/local/", ["de", "pt-br"]);
  testTranslations(build, "pillars/local/", ["de", "pt-br"]);
  testTranslations(build, "2026/01/solo/", ["en"]);
}

function testTranslations({ base, outDir }, path, available) {
  const url = (lang) => origin + base + prefix(lang) + path;
  for (const lang of available) {
    test(`${base}${prefix(lang)}${path} language menu and alternates match published translations`, (t) => {
      const file = join(outDir, prefix(lang), path, "index.html");
      const { window } = new JSDOM(readFileSync(file, "utf8"));
      t.after(() => window.close());
      const doc = window.document;
      assert.equal(doc.documentElement.lang, hreflang(lang));
      assert.equal(doc.querySelector('link[rel="canonical"]').href, url(lang));

      const others = available.filter(l => l !== lang);
      const menu = doc.querySelectorAll("header .header-lang-menu a");
      assert.deepEqual([...menu].map(a => [a.hreflang, a.lang, a.href]).sort(),
        others.map(l => [hreflang(l), hreflang(l), url(l)]).sort());
      const alternates = doc.querySelectorAll('head link[rel="alternate"][hreflang]');
      if (!others.length) {
        assert.equal(doc.querySelector(".header-lang"), null);
        assert.equal(alternates.length, 0);
        return;
      }
      assert.deepEqual([...alternates].map(a => [a.hreflang, a.href]).sort(), [
        ...available.map(l => [hreflang(l), url(l)]),
        ["x-default", url(available.includes("en") ? "en" : lang)],
      ].sort());
    });
  }
}

function testNavigation(lang, { base, outDir }) {
  const home = base + prefix(lang);
  const articlePath = (slug) => `${home}2026/01/${slug}/`;
  const html = (path) => {
    assert.ok(path.startsWith(home), path);
    return readFileSync(join(outDir, path.slice(base.length), "index.html"), "utf8");
  };
  const page = (path) => JSDOM.fragment(html(path));

  test(`${home} related titles and topic tags stay in the same locale`, () => {
    const { window } = new JSDOM(html(articlePath("flutter")));
    const links = [...window.document.querySelectorAll(".related-article-title")];
    assert.deepEqual(links.map((a) => a.getAttribute("href")).sort(),
      [articlePath("missing-scope"), articlePath("mixed")]);
    for (const link of links) {
      checkTitle(link, page(link.getAttribute("href")).querySelector("h1").textContent);
      const tag = link.closest("li").querySelector(".related-article-meta a");
      assert.equal(tag.getAttribute("href"), home + "tag/async/");
    }
    window.close();
  });

  test(`${home} previous and next links allow long titles to wrap with one or both neighbors`, () => {
    const labels = JSON.parse(readFileSync(join(site, "src/i18n", lang + ".json"), "utf8"));
    for (const [slug, prev, next] of [
      ["flutter", null, "dotnet"],
      ["dotnet", "flutter", "concurrent"],
      ["scope-only", "missing-scope", null],
    ]) {
      const { window } = new JSDOM(html(articlePath(slug)));
      const nav = window.document.querySelector(".prev-next");
      assert.equal(window.getComputedStyle(nav).gridTemplateColumns, "1fr 1fr");
      assert.equal(nav.querySelectorAll("a").length, prev && next ? 2 : 1);
      for (const [rel, target] of Object.entries({ prev, next })) {
        if (!target) continue;
        const link = nav.querySelector(`a[rel="${rel}"]`);
        assert.equal(link.getAttribute("href"), articlePath(target));
        assert.equal(link.querySelector(".prev-next-label").textContent, labels[`post.${rel}`]);
        checkTitle(link.querySelector(".prev-next-title"), articleTitle(lang, target));
      }
      window.close();
    }
  });

  test(`${home} guide rows keep full, focusable article titles with a long identifier`, () => {
    const { window } = new JSDOM(html(`${home}pillars/alpha/`));
    const link = window.document.querySelector(`.pillar-index-item a[href="${articlePath("dotnet")}"]`);
    assert.ok(link, articlePath("dotnet"));
    checkTitle(link, articleTitle(lang, "dotnet"));
    window.close();
  });

  for (const [slug, , expected] of articles) {
    test(`${home} ${slug} recommends only local guides that index the article`, () => {
      const path = articlePath(slug);
      const article = page(path);
      const links = [...article.querySelectorAll(".topic-guides a")];
      assert.deepEqual(links.map((a) => a.getAttribute("href")),
        expected.map((guide) => `${home}pillars/${guide}/`));
      if (!expected.length) assert.equal(article.querySelector(".topic-guides"), null);
      for (const link of links) {
        const guide = page(link.getAttribute("href"));
        assert.equal(link.textContent, guide.querySelector("h1").textContent);
        assert.equal(guide.querySelectorAll(`.pillar-index-list a[href="${path}"]`).length, 1);
      }
    });
  }
}
