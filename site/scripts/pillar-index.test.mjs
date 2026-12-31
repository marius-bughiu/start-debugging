import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";

const site = join(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "pillar-index-"));
after(() => rmSync(root, { recursive: true, force: true }));

const locales = ["en", "es", "pt-br", "de", "ru", "ja"];
const prefix = (lang) => lang === "en" ? "" : lang + "/";
const origin = "https://fixture.invalid";
const indexUrl = (lang) => `${origin}/${prefix(lang)}pillars/`;
const hreflang = (lang) => lang === "pt-br" ? "pt-BR" : lang;
const names = {
  en: "English", es: "Español", "pt-br": "Português (BR)", de: "Deutsch", ru: "Русский", ja: "日本語",
};
const html = (path) => readFileSync(join(root, "dist", path, "index.html"), "utf8");
const page = (path) => JSDOM.fragment(html(path));

before(async () => {
  // Render the actual pillars and routes against a small, isolated blog.
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  symlinkSync(join(site, "node_modules"), join(root, "node_modules"), "dir");
  for (const dir of ["components", "layouts", "styles", "lib", "i18n", "content/config.ts",
    "content/pillars", "pages/pillars", "pages/[lang]/pillars", "pages/[year]", "pages/[lang]/[year]",
    "pages/start-here.astro", "pages/[lang]/start-here.astro"]) {
    cpSync(join(site, "src", dir), join(root, "src", dir), { recursive: true });
  }
  mkdirSync(join(root, "src/data"));
  writeFileSync(join(root, "src/data/start-here.json"), JSON.stringify({ intro: "", sections: [] }));
  for (const lang of locales) {
    const dir = join(root, "src/content/blog", prefix(lang), "2026/04");
    mkdirSync(dir, { recursive: true });
    for (const [slug, day, tags] of [
      ["json", 20, ["ef-core-11", "sql-server", "json"]],
      ["tools", 19, ["entity-framework"]],
      ["csv", 18, ["csharp-14"]],
      ["migration", 17, ["efcore-11", "ef-core-11", "csharp-14", "dotnet-11"]],
      ["existing", 16, ["ef-core", "csharp"]],
      ["unrelated", 15, ["dotnet-11", "json"]],
      [`only-${lang}`, 13, []],
      ["draft", 21, ["ef-core-11", "csharp-14"]],
      ...(lang === "en" ? [] : [["local", 14, ["ef core 11", "c# 14"]]]),
    ]) {
      writeFileSync(join(dir, slug + ".md"), [
        "---", `title: ${lang} ${slug}`, `lang: ${lang}`, `pubDate: 2026-04-${day}`,
        `tags: ${JSON.stringify(tags)}`, `draft: ${slug === "draft"}`, "---", "",
      ].join("\n"));
    }
  }
  const { build } = await import("astro");
  await build({
    root, site: origin, trailingSlash: "always", configFile: false, logLevel: "error",
    cacheDir: join(root, "cache"),
    vite: { cacheDir: join(root, "vite") },
  });
});

function styledPage(path) {
  const { window } = new JSDOM(html(path));
  const { document } = window;
  for (const link of document.querySelectorAll('link[rel="stylesheet"][href^="/_astro/"]')) {
    const style = document.createElement("style");
    style.textContent = readFileSync(join(root, "dist", link.getAttribute("href")), "utf8");
    link.replaceWith(style);
  }
  return window;
}

for (const lang of locales) {
  const labels = JSON.parse(readFileSync(join(site, "src/i18n", lang + ".json"), "utf8"));
  test(`${lang} wrapped language picker stays end-aligned on shared headers`, () => {
    // JSDOM has no layout engine. Check the flex margins on both possible wrap lines.
    for (const path of ["start-here/", "pillars/", "2026/04/json/"]) {
      const window = styledPage(prefix(lang) + path);
      const actions = window.document.querySelector(".header-actions");
      const picker = actions.querySelector("details.header-lang");
      assert.equal(window.getComputedStyle(actions).marginInlineStart, "auto", path);
      window.document.documentElement.dataset.theme = "light";
      assert.notEqual(window.getComputedStyle(actions).marginInlineStart, "auto", path);
      assert.equal(window.getComputedStyle(picker).marginInlineStart, "auto", path);
    }

    const window = styledPage(`${prefix(lang)}2026/04/only-${lang}/`);
    const actions = window.document.querySelector(".header-actions");
    assert.equal(actions.querySelector(".header-lang"), null);
    assert.notEqual(window.getComputedStyle(actions).marginInlineStart, "auto");
  });

  test(`${lang} topic index has a localized picker and correct canonical and alternate URLs`, () => {
    const { document } = new JSDOM(html(`${prefix(lang)}pillars/`)).window;
    assert.equal(document.documentElement.lang, hreflang(lang));
    const pickers = document.querySelectorAll("header details.header-lang");
    assert.equal(pickers.length, 1, "expected one native language picker");
    const picker = pickers[0];
    const trigger = picker.querySelector("summary");
    assert.equal(trigger.getAttribute("aria-label"), `${labels["nav.language"]}: ${names[lang]}`);
    assert.equal(picker.querySelector(".header-lang-code").textContent, lang.toUpperCase());
    const links = [...picker.querySelectorAll("a")];
    assert.equal(links.length, locales.length - 1);
    for (const other of locales.filter((l) => l !== lang)) {
      const link = links.find((a) => a.hreflang === hreflang(other));
      assert.equal(link?.href, indexUrl(other));
      assert.equal(link.lang, hreflang(other));
      assert.equal(link.getAttribute("aria-label"), names[other]);
    }

    const canonical = document.head.querySelectorAll('link[rel="canonical"]');
    assert.deepEqual([...canonical].map((link) => link.href), [indexUrl(lang)]);
    const alternates = document.head.querySelectorAll('link[rel="alternate"][hreflang]');
    assert.equal(alternates.length, locales.length + 1);
    const urls = new Map([...alternates].map((link) => [link.hreflang, link.href]));
    for (const locale of locales) assert.equal(urls.get(hreflang(locale)), indexUrl(locale));
    assert.equal(urls.get("x-default"), indexUrl("en"));
  });

  for (const [slug, posts] of [
    ["efcore-11-cheat-sheet", ["json", "tools", "migration", "existing"]],
    ["csharp-14-features", ["csv", "migration", "existing"]],
  ]) {
    test(`${lang} ${slug} shows the published count, ordered articles and return links`, () => {
      const index = `/${prefix(lang)}pillars/`;
      const path = index + slug + "/";
      const expected = [...posts, ...(lang === "en" ? [] : ["local"])]
        .map((post) => `/${prefix(lang)}2026/04/${post}/`);
      const card = page(index).querySelector(`.post-card-title-link[href="${path}"]`).closest("article");
      const detail = page(path);
      const title = detail.querySelector("h1").textContent;
      const count = `${expected.length} ${labels["postCount.plural"]}`;
      const links = detail.querySelectorAll(".pillar-index-list a");
      assert.deepEqual([...links].map((link) => link.getAttribute("href")), expected);
      assert.equal(card.querySelector("h2").textContent, title);
      assert.equal(card.lastElementChild.textContent, `${count} ${labels["pillars.indexed"]}`);
      assert.equal(detail.querySelector(".pillar-index h2").textContent, `${labels["pillars.index"]} (${count})`);
      for (const url of expected) {
        const back = page(url).querySelector(`.topic-guides a[href="${path}"]`);
        assert.equal(back?.textContent, title, url);
      }
    });
  }
}
