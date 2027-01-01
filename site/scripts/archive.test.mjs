import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { enableArchiveFocus } from "../src/lib/archive-focus.mjs";

const site = fileURLToPath(new URL("../", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "archive-"));
after(() => rmSync(root, { recursive: true, force: true }));

const origin = "https://fixture.invalid";
const builds = [
  { base: "/", outDir: join(root, "dist-root") },
  { base: "/preview/blog/", outDir: join(root, "dist-nested") },
];
const locales = {
  en: ["December", "May", "January"],
  es: ["Diciembre", "Mayo", "Enero"],
  "pt-br": ["Dezembro", "Maio", "Janeiro"],
  de: ["Dezember", "Mai", "Januar"],
  ru: ["Декабрь", "Май", "Январь"],
  ja: ["12月", "5月", "1月"],
};
const fullYear = Array.from({ length: 12 }, (_, i) => String(12 - i).padStart(2, "0"));
const prefix = (lang) => lang === "en" ? "" : lang + "/";
const longTitle = "System.Collections.Generic.Dictionary<System.String," +
  "System.Collections.Generic.IReadOnlyList<System.Int32>>.TryGetValue";

before(async () => {
  // Exercise the real routes and published-post filter with an isolated collection.
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  symlinkSync(join(site, "node_modules"), join(root, "node_modules"), "dir");
  for (const dir of ["pages/archive", "pages/[lang]/archive", "components", "layouts",
    "styles", "lib", "i18n", "content/config.ts"]) {
    cpSync(join(site, "src", dir), join(root, "src", dir), { recursive: true });
  }
  /** @type {[slug: string, day: number, draft?: boolean][]} */
  const posts = [
    ["2026/01/start", 1], ["2026/05/first", 2], ["2026/05/second", 3],
    ["2026/05/hidden", 4, true], ["2026/06/draft-only", 5, true],
    ["2026/12/end", 6], ["2025/03/only", 7], ["2024/01/unpublished", 8, true],
  ];
  for (const month of fullYear) posts.push([`2023/${month}/post`, 1]);
  for (const lang of Object.keys(locales)) {
    for (const [slug, day, draft = false] of posts) {
      const file = join(root, "src/content/blog", prefix(lang) + slug + ".md");
      mkdirSync(dirname(file), { recursive: true });
      const date = slug.slice(0, 7).replace("/", "-") + "-0" + day;
      const title = slug === "2026/05/second" ? longTitle : slug;
      writeFileSync(file, `---\ntitle: ${title}\nlang: ${lang}\npubDate: ${date}\ndraft: ${draft}\n---\n`);
    }
  }

  // Keep Astro's staging directory inside the fixture for both builds.
  const cwd = process.cwd();
  try {
    process.chdir(root);
    const { build } = await import("astro");
    for (const { base, outDir } of builds) {
      await build({
        root, site: origin, base, outDir, trailingSlash: "always", configFile: false, logLevel: "error",
        cacheDir: join(root, "cache"), vite: { cacheDir: join(root, "vite") }, build: { concurrency: 2 },
      });
    }
  } finally {
    process.chdir(cwd);
  }
});

const text = (element) => element.textContent.trim().replace(/\s+/g, " ");
const href = (link) => link.getAttribute("href");

const archive = origin + "/preview/blog/de/archive/#y-2026-m-05";
const story = "/preview/blog/de/2026/05/first/";

test("archive rows reserve space for enlarged dates and let long titles wrap", t => {
  const { outDir } = builds[0];
  const { window } = new JSDOM(readFileSync(join(outDir, "archive/index.html"), "utf8"));
  t.after(() => window.close());
  const { document } = window;
  for (const link of document.querySelectorAll('link[rel="stylesheet"][href^="/_astro/"]')) {
    const style = document.createElement("style");
    style.textContent = readFileSync(join(outDir, href(link)), "utf8");
    link.replaceWith(style);
  }

  // JSDOM has no layout engine. Check the sizing rules applied by the built CSS.
  const item = document.querySelector("#y-2026-m-05 .archive-item");
  const date = item.querySelector(".archive-date");
  const link = item.querySelector(".archive-link");
  assert.equal(text(date), "2026-05-03");
  assert.equal(text(link), longTitle);
  assert.equal(window.getComputedStyle(date).whiteSpace, "nowrap");
  assert.equal(window.getComputedStyle(link).overflowWrap, "anywhere");
  const row = window.getComputedStyle(item);
  assert.match(row.gridTemplateColumns, /^minmax\(112px,\s*max-content\) minmax\(0,\s*1fr\)$/);
  assert.equal(row.gap, "12px");
});

function visit(t, { state = null, type = "navigate", url = archive, prepare } = {}) {
  const html = readFileSync(join(builds[1].outDir, "de/archive/index.html"), "utf8");
  const { window } = new JSDOM(html, { url });
  t.after(() => window.close());
  const { document, history } = window;
  history.replaceState(state, "");
  window.performance.getEntriesByType = () => [{ type }];
  const link = document.querySelector(`.archive-link[href="${story}"]`);
  link.getClientRects = () => [{}]; // JSDOM has no layout.
  prepare?.(link);
  enableArchiveFocus(window);
  function activate(options) {
    link.focus();
    // Exercise the click listeners without JSDOM attempting a document navigation.
    const event = Object.assign(new window.Event("click", { bubbles: true, cancelable: true }),
      { button: 0, detail: 0, ...options });
    link.dispatchEvent(event);
    return event;
  }
  function transition(name, persisted = false) {
    window.dispatchEvent(new window.PageTransitionEvent(name, { persisted }));
    return structuredClone(history.state);
  }
  const settle = () => new Promise(resolve => window.setTimeout(resolve, 0));
  return { window, document, history, link, activate, transition, settle };
}

test("a keyboard return follows the same story across reordering and Forward / Back", async t => {
  const original = { reader: { sort: "recent" }, sdSearch: { untouched: true } };
  const first = visit(t, { state: original, url: archive.replace("#", "?filter=private#") });
  assert.equal(first.activate().defaultPrevented, false);
  assert.deepEqual(first.history.state, original);
  const state = first.transition("pagehide");
  assert.deepEqual(state, { ...original, sdArchive: { path: story, wasNull: false } });
  assert.equal(first.history.length, 1);
  assert.equal(first.window.localStorage.length + first.window.sessionStorage.length, 0);

  const back = visit(t, {
    state, type: "back_forward", url: first.window.location.href,
    prepare(link) {
      const item = link.closest("li");
      item.parentElement.prepend(item);
    },
  });
  const focus = t.mock.method(back.link, "focus");
  assert.deepEqual(back.transition("pageshow"), original);
  await back.settle();
  assert.equal(back.document.activeElement, back.link);
  assert.deepEqual(focus.mock.calls[0].arguments, [{ preventScroll: true }]);
  assert.equal(back.window.location.href, first.window.location.href);
  const again = visit(t, { state: back.transition("pagehide"), type: "back_forward" });
  again.transition("pageshow");
  await again.settle();
  assert.equal(again.document.activeElement, again.link);
  again.document.querySelector(".archive-back").focus();
  assert.deepEqual(again.transition("pagehide"), original);
});

test("a cached Back / Forward keeps live focus without rewriting state during Forward", t => {
  const page = visit(t);
  page.activate();
  page.transition("pagehide", true);
  const focus = t.mock.method(page.link, "focus");
  assert.equal(page.transition("pageshow", true), null);
  assert.equal(page.document.activeElement, page.link);
  assert.equal(page.transition("pagehide", true), null);
  page.link.blur();
  page.transition("pageshow", true);
  assert.equal(page.document.activeElement, page.document.body);
  assert.equal(focus.mock.callCount(), 0);
});

test("missing or translated stories, direct visits, reloads and early interaction are left alone", async t => {
  const first = visit(t);
  first.activate();
  const state = first.transition("pagehide");
  for (const action of ["removed", "translated", "navigate", "reload", "focus", "pointerdown", "keydown", "hashchange"]) {
    const type = ["navigate", "reload"].includes(action) ? action : "back_forward";
    const page = visit(t, {
      state, type,
      prepare(link) {
        if (action === "removed") link.remove();
        if (action === "translated") link.href = story.replace("/de/", "/es/");
      },
    });
    assert.equal(page.transition("pageshow"), null);
    if (action === "focus") page.document.querySelector("#y-2026-m-05").focus();
    if (["pointerdown", "keydown", "hashchange"].includes(action)) {
      page.window.dispatchEvent(new page.window.Event(action));
    }
    const initialFocus = page.document.activeElement;
    await page.settle();
    assert.equal(page.document.activeElement, initialFocus, action);
  }
});

test("only an uncancelled same-tab keyboard activation can mark the departing entry", t => {
  const page = visit(t);
  for (const options of [{ detail: 1 }, { button: 1 }, { ctrlKey: true }, { metaKey: true },
    { shiftKey: true }, { altKey: true }]) {
    assert.equal(page.activate(options).defaultPrevented, false);
    assert.equal(page.transition("pagehide"), null);
  }
  page.document.addEventListener("click", event => event.preventDefault(), { once: true });
  page.activate();
  assert.equal(page.transition("pagehide"), null);
  for (const [name, value] of [["target", "_blank"], ["download", ""], ["href", story + "?q=private"],
    ["href", story.replace("/de/", "/es/")], ["href", "https://other.invalid" + story]]) {
    page.link.setAttribute(name, value);
    page.activate();
    assert.equal(page.transition("pagehide"), null);
    page.link.removeAttribute(name);
  }
});

test("unavailable history or incompatible state does not interfere with navigation", t => {
  const page = visit(t);
  for (const state of ["opaque", [1], { sdArchive: "unrelated" }]) {
    page.history.replaceState(state, "");
    assert.equal(page.activate().defaultPrevented, false);
    assert.deepEqual(page.transition("pagehide"), state);
  }
  page.history.replaceState(null, "");
  page.history.replaceState = () => { throw new page.window.DOMException("blocked", "SecurityError"); };
  assert.equal(page.activate().defaultPrevented, false);
  assert.equal(page.transition("pagehide"), null);
});

for (const [lang, names] of Object.entries(locales)) {
  for (const { base, outDir } of builds) {
    const home = base + prefix(lang);
    test(`${home}archive/ links only to published months, newest first`, () => checkArchive(outDir, home));
  }

  function checkArchive(outDir, home) {
    const file = join(outDir, prefix(lang), "archive/index.html");
    const doc = new JSDOM(readFileSync(file, "utf8")).window.document;
    const labels = JSON.parse(readFileSync(join(site, "src/i18n", lang + ".json"), "utf8"));
    assert.equal(doc.documentElement.lang, lang === "pt-br" ? "pt-BR" : lang);
    assert.deepEqual([...doc.querySelectorAll('link[rel="canonical"]')].map(href), [origin + home + "archive/"]);
    assert.equal(doc.querySelector("link[hreflang]"), null);
    assert.equal(href(doc.querySelector('.primary-nav a[aria-current="page"]')), home + "archive/");
    assert.deepEqual([...doc.querySelectorAll("main > .row a")].map(href), [home, home + "tags/"]);

    const years = doc.querySelector("nav.archive-year-index");
    assert.equal(years.getAttribute("aria-label"), labels["archive.years"]);
    assert.deepEqual([...years.querySelectorAll("a")].map(text), ["2026 4", "2025 1", "2023 12"]);
    assert.deepEqual([...years.querySelectorAll("a")].map(href), ["#y-2026", "#y-2025", "#y-2023"]);
    const slugs = [
      "2026/12/end", "2026/05/second", "2026/05/first", "2026/01/start", "2025/03/only",
      ...fullYear.map(month => `2023/${month}/post`),
    ];
    assert.deepEqual([...doc.querySelectorAll(".archive-link")].map(href),
      slugs.map(slug => home + slug + "/"));
    assert.deepEqual([...doc.querySelectorAll("#y-2023 details a")].map(href),
      fullYear.map(month => `#y-2023-m-${month}`));

    const index = doc.querySelector("#y-2026 details");
    assert.ok(index, "multi-month year needs a month chooser");
    assert.equal(index.open, false);
    assert.equal(doc.querySelector("#y-2025 details"), null);
    const links = [...index.querySelectorAll("a")];
    assert.deepEqual(links.map(href), ["#y-2026-m-12", "#y-2026-m-05", "#y-2026-m-01"]);
    for (const [i, link] of links.entries()) {
      const month = doc.querySelector(href(link));
      const count = month.querySelectorAll(".archive-link").length;
      assert.equal(text(link), `${names[i]} (${count})`);
      const label = link.getAttribute("aria-label");
      assert.ok(label.includes(text(link)) && label.includes("2026"), label);
      assert.equal(text(month.querySelector("h3")), `${names[i]} 2026 · ${count}`);
    }

    const summary = index.querySelector("summary");
    assert.equal(text(summary), labels["archive.chooseMonth"].replace("{year}", "2026"));
    assert.equal(doc.getElementById(index.getAttribute("aria-labelledby")), summary);
    for (const month of doc.querySelectorAll(".archive-month")) {
      const back = month.querySelector('a[href^="#"]');
      assert.equal(text(back), labels["archive.backToYears"]);
      assert.equal(doc.querySelector(href(back)), years);
    }
    for (const link of doc.querySelectorAll('a[href^="#"]')) {
      const targets = doc.querySelectorAll(href(link));
      assert.equal(targets.length, 1, href(link));
      assert.equal(targets[0].getAttribute("tabindex"), "-1", href(link));
    }
  }
}
