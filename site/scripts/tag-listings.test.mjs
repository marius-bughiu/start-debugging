import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";

const site = join(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "tag-listings-"));
after(() => rmSync(root, { recursive: true, force: true }));

const origin = "https://fixture.invalid";
const base = "/preview/blog/";
// The draft would give pt-br a second page and ja a first one.
const counts = { en: 11, es: 12, "pt-br": 10, de: 1, ru: 1, ja: 0 };
const locales = Object.keys(counts);
const prefix = (lang) => lang === "en" ? "" : lang + "/";
const hreflang = (lang) => lang === "pt-br" ? "pt-BR" : lang;
const path = (lang, slug) => `${prefix(lang)}tag/${slug}/`;
const file = (lang, slug) => join(root, "dist", path(lang, slug), "index.html");
const page = (lang, slug) => new JSDOM(readFileSync(file(lang, slug), "utf8")).window.document;

before(async () => {
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  symlinkSync(join(site, "node_modules"), join(root, "node_modules"), "dir");
  for (const dir of ["pages/tag", "pages/[lang]/tag", "lib", "i18n", "styles", "content/config.ts",
    "layouts/BaseLayout.astro", "components/ThemeInit.astro", "components/ThemePicker.astro"]) {
    cpSync(join(site, "src", dir), join(root, "src", dir), { recursive: true });
  }
  for (const lang of locales) {
    const dir = join(root, "src/content/blog", prefix(lang), "2026/04");
    mkdirSync(dir, { recursive: true });
    const post = (day, tags, draft = false) => {
      writeFileSync(join(dir, `post-${day}.md`), [
        "---", `title: ${lang} post ${day}`, `lang: ${lang}`, `pubDate: 2026-04-${day}`,
        `tags: ${JSON.stringify(tags)}`, `draft: ${draft}`, "---", "",
      ].join("\n"));
    };
    post(29, ["shared"]);
    if (lang === "ja") post(28, ["ef-core-11"]);
    if (lang === "ru" || lang === "ja") post(27, ["local"]);
    post(30, ["ef-core"], true);
    for (let i = 0; i < counts[lang]; i++) {
      const tags = lang === "de" ? ["efcore"] : ["ef-core", "efcore"];
      if (lang === "en") tags.push("shared");
      post(10 + i, tags);
    }
  }
  const { build } = await import("astro");
  await build({
    root, site: origin, base, trailingSlash: "always", configFile: false, logLevel: "error",
    cacheDir: join(root, "cache"), vite: { cacheDir: join(root, "vite") },
    build: { concurrency: 2 },
  });
});

for (const [slug, available] of [
  ["shared", locales],
  ["shared/2", ["en"]],
  ["ef-core", ["en", "es", "pt-br", "de", "ru"]],
  ["ef-core/2", ["en", "es"]],
  ["ef-core-11", ["ja"]],
  ["local", ["ru", "ja"]],
]) {
  test(`${slug} has reciprocal language links only for published equivalents`, () => {
    const url = (lang) => origin + base + path(lang, slug);
    for (const lang of locales) {
      if (!available.includes(lang)) {
        assert.ok(!existsSync(file(lang, slug)), path(lang, slug));
        continue;
      }
      const doc = page(lang, slug);
      assert.equal(doc.documentElement.lang, hreflang(lang));
      assert.deepEqual([...doc.querySelectorAll('link[rel="canonical"]')].map(a => a.href), [url(lang)]);
      const others = available.filter(l => l !== lang);
      const links = doc.querySelectorAll("header .header-lang-menu a");
      assert.deepEqual([...links].map(a => [a.hreflang, a.lang, a.href]),
        others.map(l => [hreflang(l), hreflang(l), url(l)]), path(lang, slug));
      const hints = doc.querySelectorAll('head link[rel="alternate"][hreflang]');
      if (!others.length) {
        assert.equal(doc.querySelector(".header-lang"), null);
        assert.equal(hints.length, 0);
        continue;
      }
      assert.equal(doc.querySelector(".header-lang-code").textContent, lang.toUpperCase());
      assert.deepEqual([...hints].map(a => [a.hreflang, a.href]).sort(), [
        ...available.map(l => [hreflang(l), url(l)]), ["x-default", url(available.includes("en") ? "en" : lang)],
      ].sort());
    }
  });
}

test("cards, pagination and navigation stay in the current locale under the base path", () => {
  for (const lang of locales) {
    const home = base + prefix(lang);
    const shared = page(lang, "shared");
    assert.ok(shared.querySelector(`nav.primary-nav a[href="${home}tags/"]`));
    assert.equal(shared.querySelector(".post-card-title-link").getAttribute("href"), `${home}2026/04/post-29/`);
    if (counts[lang] <= 10) continue;

    const first = page(lang, "ef-core");
    const second = page(lang, "ef-core/2");
    assert.ok(first.querySelector(`main a[href="${home}tag/ef-core/2/"]`));
    assert.ok(second.querySelector(`main > .row a[href="${home}tag/ef-core/"]`));
    const cards = [...first.querySelectorAll(".post-card-title-link"), ...second.querySelectorAll(".post-card-title-link")];
    assert.deepEqual(cards.map(a => [a.textContent.trim(), a.getAttribute("href")]),
      Array.from({ length: counts[lang] }, (_, i) => {
        const day = 9 + counts[lang] - i;
        return [`${lang} post ${day}`, `${home}2026/04/post-${day}/`];
      }));
  }
});

test("legacy alias pagination redirects in place, clamped to an existing canonical page", () => {
  for (const lang of ["en", "es", "pt-br"]) {
    for (const slug of ["efcore", "efcore/2"]) {
      const doc = page(lang, slug);
      const target = slug === "efcore/2" && counts[lang] > 10 ? "ef-core/2" : "ef-core";
      const href = base + path(lang, target);
      assert.equal(doc.querySelector("a").getAttribute("href"), href);
      assert.equal(doc.querySelector('link[rel="canonical"]').href, origin + href);
      assert.equal(doc.querySelector('meta[http-equiv="refresh"]').content, "0;url=" + href);
      assert.equal(doc.querySelector('meta[name="robots"]').content, "noindex");
      assert.equal(doc.querySelector(".header-lang, link[hreflang]"), null);
    }
    assert.ok(!existsSync(file(lang, "ef-core/1")));
  }
});
