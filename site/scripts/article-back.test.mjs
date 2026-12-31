import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";
import { enableArticleBack } from "../src/lib/article-back.mjs";

const site = join(import.meta.dirname, "..");
const root = mkdtempSync(join(tmpdir(), "article-back-"));
const origin = "https://fixture.invalid";
const base = "/preview/blog/";
const slug = "2026/01/example/";
const locales = ["en", "es", "pt-br", "de", "ru", "ja"];
const prefix = lang => lang === "en" ? "" : lang + "/";
const listing = origin + base + "es/tag/example/2/?sort=old#item";

after(() => rmSync(root, { recursive: true, force: true }));
before(async () => {
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  symlinkSync(join(site, "node_modules"), join(root, "node_modules"), "dir");
  for (const part of ["pages/[year]", "pages/[lang]/[year]", "components", "lib", "i18n", "content/config.ts"]) {
    cpSync(join(site, "src", part), join(root, "src", part), { recursive: true });
  }
  mkdirSync(join(root, "src/layouts"));
  writeFileSync(join(root, "src/layouts/BaseLayout.astro"), "<html><body><slot /></body></html>");
  for (const lang of locales) {
    const dir = join(root, "src/content/blog", prefix(lang), "2026/01");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "example.md"),
      `---\ntitle: Example\nlang: ${lang}\npubDate: 2026-01-01\ncomments: false\n---\n\nExample\n`);
  }
  // Astro otherwise stages out-of-tree builds in the working directory's .astro.
  const cwd = process.cwd();
  try {
    process.chdir(root);
    const { build } = await import("astro");
    await build({
      root, site: origin, base, trailingSlash: "always", configFile: false, logLevel: "error",
      cacheDir: join(root, "cache"), vite: { cacheDir: join(root, "vite") }, build: { concurrency: 2 },
    });
  } finally {
    process.chdir(cwd);
  }
});

function article(lang = "es") {
  const path = prefix(lang) + slug;
  const html = readFileSync(join(root, "dist", path, "index.html"), "utf8");
  const { window } = new JSDOM(html, { url: origin + base + path, referrer: listing });
  const link = window.document.querySelector(".article-after > .row > a.pill");
  return { window, link };
}

test("both article templates serve a working localized Home link without JavaScript", () => {
  for (const lang of locales) {
    const { link } = article(lang);
    const labels = JSON.parse(readFileSync(join(site, "src/i18n", lang + ".json"), "utf8"));
    assert.equal(link.href, origin + base + prefix(lang));
    assert.equal(link.textContent, labels["nav.home"]);
    assert.equal(link.dataset.articleBack, labels["nav.back"]);
  }
});

function withHistory(...urls) {
  const { window, link } = article();
  const entries = [...urls, window.location.href].map((url, index) => ({
    url, index, key: String(index), sameDocument: url?.split("#")[0] === window.location.href,
  }));
  const traversals = [];
  window.navigation = Object.assign(new window.EventTarget(), {
    canGoBack: true, entries: () => entries, currentEntry: entries.at(-1),
    traverseTo(key) {
      traversals.push(key);
      return { committed: Promise.resolve() };
    },
  });
  enableArticleBack(link);
  return { window, link, entries, traversals };
}

test("Back traverses to the exact listing across section jumps and respects modified clicks", () => {
  const current = origin + base + "es/" + slug;
  const { window, link, traversals } = withHistory(listing, current + "#one", current + "#two");
  assert.equal(link.textContent, "< Volver");
  assert.equal(link.href, listing);
  const activate = options => {
    const event = new window.MouseEvent("click", { cancelable: true, ...options });
    let intercepted;
    link.addEventListener("click", e => {
      intercepted = e.defaultPrevented;
      e.preventDefault(); // JSDOM doesn't implement link navigation.
    }, { once: true });
    link.dispatchEvent(event);
    return intercepted;
  };
  for (const key of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) assert.equal(activate({ [key]: true }), false);
  assert.equal(activate({ button: 1 }), false);
  assert.deepEqual(traversals, []);
  assert.equal(activate(), true);
  assert.deepEqual(traversals, ["0"]);
});

test("an unverified previous entry is a boundary, even with an internal referrer", () => {
  for (const previous of [null, "invalid", "https://other.invalid" + base, origin + "/preview/blogger/",
    origin + base + "../other/", "blob:" + origin + base + "file", "https://user@fixture.invalid" + base]) {
    const { link } = withHistory(listing, previous);
    assert.equal(link.textContent, "Inicio", previous);
    assert.equal(link.href, origin + base + "es/");
  }
  const { window, link } = article();
  window.history.pushState(null, "", "#section");
  enableArticleBack(link);
  assert.equal(link.textContent, "Inicio");
  assert.equal(link.href, origin + base + "es/");
});

test("cache restoration and activation recheck the entry without replacing the focused link", () => {
  const { window, link, entries, traversals } = withHistory(listing);
  link.focus();
  window.navigation.canGoBack = false;
  window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
  assert.equal(link.textContent, "Inicio");
  window.navigation.canGoBack = true;
  window.navigation.dispatchEvent(new window.Event("currententrychange"));
  assert.equal(link.href, listing);
  entries[0].url = null;
  link.addEventListener("click", event => event.preventDefault(), { once: true });
  link.click();
  assert.deepEqual(traversals, []);
  assert.equal(link.href, origin + base + "es/");
  assert.equal(window.document.activeElement, link);
});
