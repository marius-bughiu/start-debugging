import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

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
      writeFileSync(file, `---\ntitle: ${slug}\nlang: ${lang}\npubDate: ${date}\ndraft: ${draft}\n---\n`);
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
