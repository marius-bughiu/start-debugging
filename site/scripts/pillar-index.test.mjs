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
const page = (path) => JSDOM.fragment(readFileSync(join(root, "dist", path, "index.html"), "utf8"));

before(async () => {
  // Render the actual pillars and routes against a small, isolated blog.
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  symlinkSync(join(site, "node_modules"), join(root, "node_modules"), "dir");
  for (const dir of ["components", "layouts", "styles", "lib", "i18n", "content/config.ts",
    "content/pillars", "pages/pillars", "pages/[lang]/pillars", "pages/[year]", "pages/[lang]/[year]"]) {
    cpSync(join(site, "src", dir), join(root, "src", dir), { recursive: true });
  }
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
    root, configFile: false, logLevel: "error", cacheDir: join(root, "cache"),
    vite: { cacheDir: join(root, "vite") },
  });
});

for (const lang of locales) {
  const labels = JSON.parse(readFileSync(join(site, "src/i18n", lang + ".json"), "utf8"));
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
