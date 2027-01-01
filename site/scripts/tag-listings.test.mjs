import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";
import { enableTagFocus } from "../src/lib/archive-focus.mjs";

const site = join(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "tag-listings-"));
after(() => rmSync(root, { recursive: true, force: true }));

const origin = "https://fixture.invalid";
const base = "/preview/blog/";
const secondPage = "dependency-injection/2";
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
    const post = (day, tags, draft = false, slug = `post-${day}`) => {
      writeFileSync(join(dir, `${slug}.md`), [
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
    if (lang === "en" || lang === "de") {
      for (let day = 1; day <= 24; day++) {
        post(String(day).padStart(2, "0"), ["dependency-injection"], false, `example-${day}`);
      }
    }
  }
  const { build } = await import("astro");
  await build({
    root, site: origin, base, trailingSlash: "always", configFile: false, logLevel: "error",
    cacheDir: join(root, "cache"), vite: { cacheDir: join(root, "vite") },
    build: { concurrency: 2 },
  });
});

/** @type {[string, string[]][]} */
const listings = [
  ["shared", locales],
  ["shared/2", ["en"]],
  ["ef-core", ["en", "es", "pt-br", "de", "ru"]],
  ["ef-core/2", ["en", "es"]],
  ["ef-core-11", ["ja"]],
  ["local", ["ru", "ja"]],
  [secondPage, ["en", "de"]],
];
for (const [slug, available] of listings) {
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

function visit(t, { lang = "de", slug = secondPage, state = null, type = "navigate", prepare = null } = {}) {
  const url = origin + base + path(lang, slug) + "?filter=private";
  const { window } = new JSDOM(readFileSync(file(lang, slug), "utf8"), { url });
  t.after(() => window.close());
  const { document, history } = window;
  history.replaceState(state, "");
  window.performance.getEntriesByType = () => [{ type }];
  const titles = [...document.querySelectorAll(".post-card-title-link")];
  for (const link of titles) link.getClientRects = () => [{}]; // JSDOM has no layout.
  prepare?.(titles);
  enableTagFocus(window);
  function activate(link, options) {
    link.focus();
    // Let listeners see the activation without asking JSDOM to navigate.
    const click = Object.assign(new window.Event("click", { bubbles: true, cancelable: true }),
      { button: 0, detail: 0, ...options });
    link.dispatchEvent(click);
    return click;
  }
  function transition(name, persisted = false) {
    window.dispatchEvent(new window.PageTransitionEvent(name, { persisted }));
    return structuredClone(history.state);
  }
  const settle = () => new Promise(resolve => window.setTimeout(resolve, 0));
  return { document, history, titles, activate, transition, settle };
}

test("Back follows the chosen tag result across reordering and another Forward / Back", async t => {
  const original = { sdSearch: { untouched: true }, reader: 1 };
  for (const lang of ["en", "de"]) {
    const first = visit(t, { lang, state: original });
    assert.equal(first.titles.length, 10);
    assert.equal(first.activate(first.titles[7]).defaultPrevented, false);
    assert.deepEqual(first.history.state, original);
    const state = first.transition("pagehide");
    assert.deepEqual(state, {
      ...original,
      sdTag: { source: base + path(lang, secondPage), path: base + prefix(lang) + "2026/04/example-7/", wasNull: false },
    });
    assert.equal(first.history.length, 1);
    const back = visit(t, {
      lang, state, type: "back_forward",
      prepare(titles) {
        const card = titles[7].closest("article");
        card.parentElement.prepend(card);
      },
    });
    const focus = t.mock.method(back.titles[7], "focus");
    assert.deepEqual(back.transition("pageshow"), original);
    await back.settle();
    assert.equal(back.document.activeElement, back.titles[7]);
    assert.deepEqual(focus.mock.calls[0].arguments, [{ preventScroll: true }]);
    const again = visit(t, { lang, state: back.transition("pagehide"), type: "back_forward" });
    again.transition("pageshow");
    await again.settle();
    assert.equal(again.document.activeElement, again.titles[7]);
  }
});

test("separate visits to the same page can return to the first and last cards independently", async t => {
  const visits = [0, 9].map(index => {
    const listing = visit(t);
    listing.activate(listing.titles[index]);
    const state = listing.transition("pagehide");
    const { localStorage, sessionStorage } = listing.document.defaultView;
    assert.equal(localStorage.length + sessionStorage.length, 0);
    return { index, state };
  });
  for (const { index, state } of visits.reverse()) {
    const back = visit(t, { state, type: "back_forward" });
    assert.equal(back.transition("pageshow"), null);
    await back.settle();
    assert.equal(back.document.activeElement, back.titles[index]);
  }
});

test("missing titles, other listings, new visits and native focus take precedence", async t => {
  const first = visit(t);
  first.activate(first.titles[7]);
  const state = first.transition("pagehide", true);
  first.titles[0].focus();
  assert.equal(first.transition("pageshow", true), null);
  await first.settle();
  assert.equal(first.document.activeElement, first.titles[0]);
  for (const options of [
    { prepare: titles => titles[7].remove() },
    { slug: "dependency-injection", prepare: titles => { titles[0].href = first.titles[7].href; } },
    { lang: "en" }, { type: "navigate" }, { type: "reload" }, { state: null },
    { prepare: titles => titles[9].focus() },
  ]) {
    const back = visit(t, { state, type: "back_forward", ...options });
    const active = back.document.activeElement;
    assert.equal(back.transition("pageshow"), null);
    await back.settle();
    assert.equal(back.document.activeElement, active);
  }
});

test("only same-tab keyboard activation of a tag result title can mark the listing", t => {
  const { document, titles, activate, transition } = visit(t);
  for (const options of [{ detail: 1 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
    assert.equal(activate(titles[0], options).defaultPrevented, false);
    assert.equal(transition("pagehide"), null);
  }
  for (const link of document.querySelectorAll("main a.pill")) {
    activate(link);
    assert.equal(transition("pagehide"), null);
  }
  titles[0].target = "_blank";
  activate(titles[0]);
  assert.equal(transition("pagehide"), null);
  titles[9].href = titles[9].pathname.replace("/de/", "/es/");
  activate(titles[9]);
  assert.equal(transition("pagehide"), null);
});
