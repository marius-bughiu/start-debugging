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
const page = (path) => JSDOM.fragment(readFileSync(join(root, "dist", path, "index.html"), "utf8"));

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
    const write = (collection, slug, data) => {
      const dir = join(root, "src/content", collection, prefix(lang), collection === "blog" ? "2026/01" : "");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, slug + ".md"), [
        "---", `title: ${lang} ${slug}`, `lang: ${lang}`, "pubDate: 2026-01-01", "description: Fixture",
        ...Object.entries(data).map(([key, value]) => `${key}: ${JSON.stringify(value)}`), "---", "",
      ].join("\n"));
    };
    for (const [slug, data] of Object.entries(guides)) write("pillars", slug, data);
    for (const [slug, tags] of articles) write("blog", slug, { tags });
  }
  const cwd = process.cwd();
  try {
    process.chdir(root);
    const { build } = await import("astro");
    await build({
      root, site: "https://fixture.invalid", configFile: false, logLevel: "error", trailingSlash: "always",
      cacheDir: join(root, "cache"), vite: { cacheDir: join(root, "vite") }, build: { concurrency: 2 },
    });
  } finally {
    process.chdir(cwd);
  }
});

for (const lang of locales) {
  for (const [slug, , expected] of articles) {
    test(`${lang} ${slug} recommends only local guides that index the article`, () => {
      const path = `/${prefix(lang)}2026/01/${slug}/`;
      const article = page(path);
      const links = [...article.querySelectorAll(".topic-guides a")];
      assert.deepEqual(links.map((a) => a.getAttribute("href")),
        expected.map((guide) => `/${prefix(lang)}pillars/${guide}/`));
      if (!expected.length) assert.equal(article.querySelector(".topic-guides"), null);
      for (const link of links) {
        const guide = page(link.getAttribute("href"));
        assert.equal(link.textContent, guide.querySelector("h1").textContent);
        assert.equal(guide.querySelectorAll(`.pillar-index-list a[href="${path}"]`).length, 1);
      }
    });
  }
}
