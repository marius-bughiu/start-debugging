import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import * as pagefind from "pagefind";
import { enableSearch } from "../src/lib/search-dialog.js";

// Build a post with all five translations and a newer English post. Tests never
// submit a form or load external resources.
const site = fileURLToPath(new URL("../", import.meta.url));
const article = "2026/10/yield-return-iterator-vs-returning-a-list-in-csharp";
const recent = "2026/12/why-xmlwriter-changes-n-to-r-n-in-csharp";
const origin = "https://startdebugging.net";
const locales = {
  en: [/English/, /haven’t sent|hasn’t started/i, /five posts.*short summary/i],
  es: [/inglés/, /aún no/i, /cinco artículos.*breve resumen/i],
  "pt-br": [/inglês/, /ainda não/i, /cinco artigos.*breve resumo/i],
  de: [/Englisch/, /noch nicht/, /fünf Beiträge.*kurzen Zusammenfassung/i],
  ru: [/английск/, /ещё не/, /пять статей.*краткое описание/i],
  ja: [/英語/, /まだ.*ません/, /5\s*本.*短い要約/],
};

const prefixFor = lang => lang === "en" ? "/" : "/" + lang + "/";
const copyFor = lang => JSON.parse(readFileSync(path.join(site, "src/i18n", lang + ".json"), "utf8"));
const rssUrls = Object.keys(locales).map(lang => origin + prefixFor(lang) + "rss.xml");

const tmp = mkdtempSync(path.join(site, "node_modules/signup-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
before(async () => {
  process.env.BUILD_ONLY = JSON.stringify({ blog: [article + ".md", "*/" + article + ".md", recent + ".md"] });
  process.env.VITE_CACHE_DIR = path.join(tmp, "vite");
  process.env.ASTRO_TELEMETRY_DISABLED = "1";
  const { build } = await import("astro");
  await build({
    root: site, outDir: path.join(tmp, "dist"), cacheDir: path.join(tmp, "cache"),
    publicDir: path.join(tmp, "empty"), logLevel: "error",
  });
});

const read = (file) => readFileSync(path.join(tmp, "dist", file), "utf8");
const page = (url) => new JSDOM(read(url + "index.html"), { url: origin + url }).window.document;

test("site search includes guides and downloadable examples alongside posts", async () => {
  // A body marker anywhere limits the whole index, so test these pages together.
  const { index, errors } = await pagefind.createIndex();
  assert.deepEqual(errors, []);
  try {
    const urls = ["/examples/"];
    for (const lang of Object.keys(locales)) {
      const prefix = prefixFor(lang);
      urls.push(prefix, prefix + article + "/", prefix + "pillars/dotnet-11-tracker/");
    }
    for (const url of urls) {
      const result = await index.addHTMLFile({ url, content: read(url + "index.html") });
      assert.deepEqual(result.errors, [], url);
    }
    const { files } = await index.getFiles();
    const entry = files.find(file => file.path === "pagefind-entry.json");
    const { languages } = JSON.parse(new TextDecoder().decode(entry.content));
    for (const lang of Object.keys(locales)) {
      // One article and one guide per locale, plus the English examples page.
      assert.equal(languages[lang].page_count, lang === "en" ? 3 : 2, lang);
    }
  } finally {
    await pagefind.close();
  }
});

test("search skips repeated controls and generated lists while keeping named sections", () => {
  for (const lang of Object.keys(locales)) {
    const prefix = prefixFor(lang);
    const post = page(prefix + article + "/");
    for (const selector of [".share-row", ".post-edit-link", ".adslot-label"]) {
      const controls = post.querySelectorAll(selector);
      assert.ok(controls.length, selector);
      for (const control of controls) assert.ok(control.closest("[data-pagefind-ignore]"), selector);
    }
    const guide = page(prefix + "pillars/dotnet-11-tracker/");
    assert.ok(guide.querySelector("[data-pagefind-body] .prose"));
    assert.ok(guide.querySelector(".pillar-index[data-pagefind-ignore]"));
  }
  const examples = page("/examples/");
  assert.ok(examples.querySelector("[data-pagefind-body] h2#process-wait"));
  for (const download of examples.querySelectorAll("a[download]")) {
    assert.ok(download.closest("[data-pagefind-ignore]"));
  }
});

test("the header works without the dialog module and search cannot queue ahead of article Back", () => {
  for (const lang of Object.keys(locales)) {
    const doc = page(prefixFor(lang) + article + "/");
    const copy = copyFor(lang);
    const archive = doc.querySelector(".header-search a");
    assert.equal(archive?.getAttribute("href"), prefixFor(lang) + "archive/");
    assert.equal(archive.textContent.trim(), copy["nav.archive"]);
    assert.equal(archive.getAttribute("aria-label"), copy["nav.archive"]);
    assert.ok(archive.querySelector('svg[aria-hidden="true"]'));
    assert.equal(doc.querySelector("[data-search-open]"), null, "no inert button");
    assert.equal(doc.querySelector("script[src][data-search-dialog]"), null);
    assert.ok(doc.querySelector("[data-article-back]"));
  }
});

// Execute just the rendered search dialog. Supply the asset events ourselves
// so the failure and recovery cases never need a browser, network or index.
function searchDialog(context, lang, reload) {
  const route = prefixFor(lang) + "subscribe/";
  const { window } = new JSDOM(read(route + "index.html"), {
    url: origin + route,
  });
  context.after(() => window.close());
  const { document } = window;
  const find = (selector) => document.querySelector(selector);
  const script = find("script[data-search-dialog]");
  assert.match(script.textContent, /import\(/);
  const src = new URL(script.dataset.searchDialog, document.baseURI);
  assert.equal(src.origin, origin);
  assert.match(src.pathname, /^\/_astro\/search-dialog\.[\w-]+\.m?js$/);
  window.PagefindUI = class {
    constructor({ element }) {
      find(element).appendChild(document.createElement("input"));
    }
  };
  find(".header-search a").focus();
  assert.equal(read(src.pathname), readFileSync(path.join(site, "src/lib/search-dialog.js"), "utf8"));
  const imports = [];
  const view = reload ? Object.create(window, { location: { value: { reload } } }) : window;
  enableSearch(view, url => new Promise((resolve, reject) => {
    imports.push({ url, resolve, reject });
  }));
  assert.equal(document.activeElement, find("[data-search-open]"));
  assert.equal(find(".header-search a"), null);
  const open = () => find("[data-search-open]").click();
  const escape = () => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  const takeEngine = () => {
    assert.equal(imports.length, 1);
    const engine = imports.shift();
    assert.equal(engine.url, "/pagefind/pagefind.js");
    return engine;
  };
  const finish = async (failure) => {
    const engine = takeEngine();
    if (failure instanceof Error) engine.reject(failure);
    else if (failure === "engine") engine.reject(new Error("Missing module"));
    else engine.resolve(failure === "empty" ? {} : { search() {}, options() {} });
    for (const [type, selector] of [
      ["js", 'script[src$="/pagefind/pagefind-ui.js"]'],
      ["css", 'link[rel="stylesheet"][href$="/pagefind/pagefind-ui.css"]'],
    ]) {
      assert.equal(document.querySelectorAll(selector).length, 1, selector);
      find(selector).dispatchEvent(new window.Event(failure === type ? "error" : "load"));
    }
    await setImmediate();
  };
  return { window, document, find, open, escape, finish, takeEngine };
}

test("the archive covers the same localized pill that sizes the ready search control", () => {
  for (const lang of Object.keys(locales)) {
    const doc = page(prefixFor(lang) + article + "/");
    const window = doc.defaultView;
    for (const link of doc.querySelectorAll('link[rel="stylesheet"][href^="/_astro/"]')) {
      const style = doc.createElement("style");
      style.textContent = read(link.getAttribute("href"));
      link.replaceWith(style);
    }
    const header = doc.querySelector(".header-search");
    const archive = header.querySelector("a");
    const sizing = header.querySelector('[aria-hidden="true"].header-search-trigger');
    assert.ok(sizing);
    assert.equal(window.getComputedStyle(sizing).visibility, "hidden");
    assert.notEqual(window.getComputedStyle(sizing).display, "none");
    assert.equal(window.getComputedStyle(archive).position, "absolute");
    const label = sizing.querySelector(".header-search-label");
    assert.equal(label.textContent, copyFor(lang)["search.label"]);
    enableSearch(window);
    const button = header.querySelector("button");
    assert.equal(button.className, sizing.className);
    assert.equal(button.querySelector(".header-search-label"), label);
    assert.equal(button.getAttribute("aria-label"), copyFor(lang)["search.openAria"]);
    assert.equal(window.getComputedStyle(button).visibility, "visible");
    window.close();
  }
});

test("only an unhandled slash outside editing controls opens search", context => {
  const { window, document, find } = searchDialog(context, "en");
  const slash = (options = {}, handled = false) => {
    const event = new window.KeyboardEvent("keydown", { key: "/", cancelable: true, ...options });
    if (handled) event.preventDefault();
    document.dispatchEvent(event);
    return event.defaultPrevented;
  };
  for (const key of ["ctrlKey", "metaKey", "altKey", "isComposing", "repeat"]) {
    assert.equal(slash({ [key]: true }), false, key);
  }
  slash({}, true);
  assert.ok(find("[data-search-overlay]").hidden);
  for (const selector of ["select", "input[type=email]"]) {
    find(selector).focus();
    assert.equal(slash(), false);
  }
  find("[data-search-open]").focus();
  assert.ok(slash());
  assert.equal(document.activeElement, find('[data-search-overlay] input[type="search"]'));
  assert.equal(slash(), false);
});

test("a stalled search times out and late assets cannot mount a second UI or steal focus", async context => {
  const { window, document, find, open, escape, finish, takeEngine } = searchDialog(context, "en");
  const deadlines = new Map();
  window.setTimeout = (callback, ms) => {
    deadlines.set(callback, ms);
    return callback;
  };
  window.clearTimeout = callback => deadlines.delete(callback);
  open();
  const engine = takeEngine();
  const stalled = [...document.querySelectorAll('script[src$="/pagefind-ui.js"],link[href$="/pagefind-ui.css"]')];
  assert.equal(stalled.length, 2);
  assert.equal(deadlines.size, 1);
  const [[expire, ms]] = deadlines;
  assert.equal(ms, 12_000);
  expire();
  await setImmediate();
  assert.equal(deadlines.size, 0);
  const retry = find("[data-search-retry]");
  assert.equal(document.activeElement, retry);
  retry.click();
  await finish();
  assert.equal(deadlines.size, 0);
  escape();
  engine.resolve({ search() {}, options() {} });
  for (const asset of stalled) asset.dispatchEvent(new window.Event("load"));
  await setImmediate();
  assert.equal(document.querySelectorAll("#pagefind-search input").length, 1);
  assert.equal(document.activeElement, find("[data-search-open]"));
});

for (const lang of Object.keys(locales)) {
  test(`${lang} a cached engine failure offers an explicit page reload after retry`, async context => {
    let reloads = 0;
    const { document, find, open, escape, finish } = searchDialog(context, lang, () => reloads++);
    const copy = copyFor(lang);
    const cached = new Error("Pagefind threw during module evaluation");
    open();
    await finish(cached);
    const retry = find("[data-search-retry]");
    const reload = find("[data-search-reload]");
    assert.ok(reload?.hidden);
    retry.click();
    await finish(cached);
    assert.equal(find("#pagefind-search input"), null);
    assert.equal(find("#search-status").textContent, copy["search.reloadHint"]);
    assert.equal(reload.hidden, false);
    assert.equal(reload.type, "button");
    assert.equal(reload.textContent, copy["search.reload"]);
    assert.equal(reload.getAttribute("aria-describedby"), "search-status");
    assert.equal(find("[data-search-recovery] a").pathname, prefixFor(lang) + "archive/");
    assert.equal(document.activeElement, retry);
    assert.equal(reloads, 0);
    reload.click();
    assert.equal(reloads, 1);
    escape();
    assert.equal(document.activeElement, find("[data-search-open]"));
  });

  for (const asset of ["js", "css", "engine"]) {
    test(`${lang} search recovers from a failed ${asset} request without reloading`, async context => {
      const { document, find, open, escape, finish } = searchDialog(context, lang);
      const copy = copyFor(lang);
      open();
      const draft = find('[data-search-overlay] input[type="search"]');
      assert.equal(document.activeElement, draft);
      assert.equal(document.getElementById(draft.getAttribute("aria-labelledby")).textContent, copy["search.heading"]);
      await finish(asset);
      const dialog = find("[data-search-overlay]");
      assert.doesNotMatch(dialog.textContent, /npm run build/);
      assert.equal(dialog.querySelector('[role="status"]').textContent, copy["search.unavailable"]);
      assert.equal(dialog.querySelector("a").pathname, prefixFor(lang) + "archive/");
      assert.equal(find("#pagefind-search input"), null);
      const retry = find("[data-search-retry]");
      assert.equal(document.activeElement, retry);
      if (asset === "js") {
        escape();
        open();
      } else {
        retry.click();
      }
      await finish();
      assert.ok(dialog.querySelector("a").closest("[hidden]"));
      assert.ok(document.activeElement.matches("#pagefind-search input"));
    });
  }
}

test("a missing engine API or incomplete UI leaves a keyboard retry and no broken input", async context => {
  const { window, document, find, open, finish } = searchDialog(context, "en");
  const UI = window.PagefindUI;
  open();
  await finish("empty");
  const retry = find("[data-search-retry]");
  assert.equal(document.activeElement, retry);
  window.PagefindUI = class {};
  retry.click();
  await finish();
  assert.equal(document.activeElement, retry);
  assert.equal(find("#pagefind-search input"), null);
  window.PagefindUI = UI;
  retry.click();
  await finish();
  assert.equal(document.activeElement, find("#pagefind-search input"));
});

for (const failure of [null, "js", "css", "engine"]) {
  test(`pending search shares requests and respects Escape on ${failure ?? "success"}`, async context => {
    const { document, find, open, escape, finish } = searchDialog(context, "en");
    open();
    document.activeElement.value = "first draft";
    escape();
    open();
    assert.equal(document.activeElement.value, "");
    document.activeElement.value = "second draft";
    escape();
    await finish(failure);
    assert.ok(find("[data-search-overlay]").hidden);
    assert.equal(document.activeElement, find("[data-search-open]"));
    open();
    if (failure) await finish();
    assert.equal(document.querySelectorAll("#pagefind-search input").length, 1);
    assert.equal(document.activeElement, find("#pagefind-search input"));
    assert.equal(document.activeElement.value, "");
  });
}

test("newsletter intent counts one rapid attempt and permits corrections and retries", () => {
  const route = "/" + article + "/";
  const { window } = new JSDOM(read(route + "index.html"), {
    url: origin + route, runScripts: "outside-only",
  });
  try {
    const { document } = window;
    const events = [];
    window.gtag = (_, name, params) => {
      if (name === "newsletter_submit") events.push({ ...params });
    };
    let now = 0;
    window.performance.now = () => now;
    // Run only the site's inline listener. dispatchEvent exercises cancellation
    // without invoking a browser's form submission or popup behavior.
    const script = [...document.head.querySelectorAll("script:not([src])")]
      .find(s => s.textContent.includes("'newsletter_submit'"));
    assert.ok(script, "missing newsletter listener");
    window.eval(script.textContent);
    const [inline, footer] = document.forms;
    const submit = form => form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    footer.elements.email.value = "reader@example.invalid";
    inline.elements.email.value = "reader@example.invalid";
    inline.addEventListener("submit", event => event.preventDefault(), { once: true });
    assert.equal(submit(inline), false);
    assert.equal(events.length, 0);
    assert.equal(submit(inline), true);
    now += 100;
    assert.equal(submit(inline), false);
    assert.deepEqual(events, [{ placement: "post:" + article, page_path: route }]);
    assert.equal(submit(footer), true);
    assert.equal(submit(inline), false);
    inline.elements.email.value = "corrected@example.invalid";
    inline.elements.email.dispatchEvent(new window.Event("input", { bubbles: true }));
    assert.equal(submit(inline), true);
    now += 1500;
    assert.equal(submit(inline), true);
    assert.deepEqual(events.map(e => e.placement), [
      "post:" + article, "footer", "post:" + article, "post:" + article,
    ]);
  } finally {
    window.close();
  }
});

for (const [lang, [english, pending, plan]] of Object.entries(locales)) {
  const prefix = prefixFor(lang);
  const copy = copyFor(lang);

  test(lang + " readers can support the maintainer from the footer without a widget", () => {
    const destination = "https://github.com/sponsors/marius-bughiu";
    for (const route of [prefix + article + "/", prefix + "about/"]) {
      const doc = page(route);
      const links = doc.querySelectorAll(`footer a[href="${destination}"]`);
      assert.equal(links.length, 1, route);
      assert.equal(links[0].textContent.trim(), copy["footer.sponsor"]);
      assert.match(links[0].textContent, /Marius Bughiu/);
      assert.equal(links[0].closest("form, nav"), null);
      assert.equal(links[0].hasAttribute("onclick"), false);
      assert.ok(doc.querySelector('footer nav a[href="/rss.xml"]'));
      assert.equal(doc.querySelector('iframe[src*="github.com/sponsors"]'), null);
    }
  });

  test(lang + " signup describes a future digest and preserves opt-ins and privacy", () => {
    const subscribe = page(prefix + "subscribe/");
    const post = page(prefix + article + "/");
    const main = subscribe.querySelector("main");
    for (const text of [
      main.textContent,
      subscribe.querySelector('meta[name="description"]').content,
      post.querySelector(".footer-newsletter").textContent,
      post.querySelector(".inline-subscribe")?.textContent,
    ]) {
      assert.match(text, pending);
      assert.match(text, english);
      assert.ok(text.includes(copy["subscribe.status"]));
      assert.doesNotMatch(text, /Monday|lunes|segunda-feira|Montag|понедельник|月曜日/i);
      assert.doesNotMatch(text, /weekly|semanal|wöchentlich|еженедельн|週次|週 1 回/i);
      assert.doesNotMatch(text, /subscribers first|primero directamente|assinantes primeiro|zuerst direkt|сначала отправляю|まず購読者/i);
    }
    assert.match(main.textContent, plan);
    assert.ok(post.querySelector(`.inline-subscribe a[href="${prefix}subscribe/"]`));
    assert.ok(subscribe.querySelector(".subscribe-fine-print a[href='https://buttondown.com/refer/startdebugging']"));
    assert.match(copy["subscribe.privacy.body"], /Buttondown.*UTM/);
    assert.ok(main.textContent.includes(copy["subscribe.privacy.body"]));
    assert.equal(main.querySelector('a[href*="x.com"], a[href*="buttondown.com/startdebugging/archive"]'), null);
    assert.deepEqual([...subscribe.forms].map(f => f.elements.tag.value), ["subscribe-page", "footer"]);
    assert.deepEqual([...post.forms].map(f => f.elements.tag.value), lang === "en" ? ["post:" + article, "footer"] : ["footer"]);
    for (const form of [...subscribe.forms, ...post.forms]) {
      assert.equal(form.action, "https://buttondown.com/api/emails/embed-subscribe/startdebugging");
      assert.equal(form.method, "post");
      assert.equal(form.target, "popupwindow");
      assert.equal(form.hasAttribute("onsubmit"), false);
      assert.ok(form.hasAttribute("data-newsletter"));
      const input = form.querySelector('input[type="email"][name="email"][required]');
      assert.equal(input.labels[0].textContent, copy["subscribe.email"]);
      assert.equal(form.querySelector("button").textContent, copy["subscribe.submit"]);
    }
  });

  test(lang + " navigation stays local and points readers to fresh English RSS", () => {
    const home = page(prefix);
    const description = home.querySelector('meta[name="description"]').content;
    assert.ok(description.includes(copy["subscribe.rss"]));
    assert.doesNotMatch(home.querySelector("h1").textContent + description, /daily|diarias|diárias|tägliche|ежедневн|日々|毎日/i);
    const post = page(prefix + article + "/");
    for (const doc of [home, page(prefix + "subscribe/"), post, page(prefix + "about/")]) {
      assert.equal(doc.documentElement.lang.toLowerCase(), lang);
      assert.ok(doc.querySelector(`.footer-nav a[href="${prefix}subscribe/"]`));
      assert.ok(doc.querySelector(`.primary-nav a[href="${prefix}archive/"]`));
      const feeds = [...doc.querySelectorAll('link[type="application/rss+xml"]')];
      assert.deepEqual(feeds.map(link => link.href), rssUrls);
      assert.match(feeds[0].title, english);
      assert.ok(feeds.every(link => !link.hasAttribute("hreflang")));
      for (const area of ["main", ".footer-newsletter", ".footer-nav"]) {
        const link = doc.querySelector(area + ' a[href$="rss.xml"]');
        assert.equal(link?.href, origin + "/rss.xml", doc.URL + " " + area);
        assert.match(link.textContent, english);
        assert.match(link.textContent, /RSS/);
      }
    }
    const feed = new JSDOM(read(prefix + "rss.xml"), { contentType: "text/xml" }).window.document;
    assert.equal(feed.querySelector("channel > description").textContent, copy["site.tagline"]);
    const posts = [...feed.querySelectorAll("item > link")].map(link => link.textContent);
    const expected = [origin + prefix + article + "/"];
    if (lang === "en") expected.unshift(origin + "/" + recent + "/");
    assert.deepEqual(posts, expected);
    const item = [...feed.querySelectorAll("item")].find(entry => entry.querySelector("link").textContent === post.URL);
    const summary = JSDOM.fragment(item.querySelector("description").textContent);
    assert.equal(summary.textContent, post.querySelector('meta[name="description"]').content);
  });
}
