import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { enableSearch } from "../src/lib/search-dialog.js";

const article = "https://fixture.invalid/preview/blog/pt-br/2026/01/example/";

async function search(context) {
  const { window } = new JSDOM(`
    <div class="header-search">
      <span class="header-search-trigger">Search</span>
      <template><button data-search-open></button></template>
    </div>
    <div data-search-overlay data-pagefind="/preview/blog/pagefind/" hidden>
      <button data-search-close>Close</button>
      <div id="search-status"></div>
      <div data-search-recovery><button data-search-retry></button><button data-search-reload></button></div>
      <div id="pagefind-search"></div>
    </div>
    <article><h2 id="section">Section</h2><h3 id="next" tabindex="0">Next</h3></article>
  `, { url: article, pretendToBeVisual: true });
  context.after(() => window.close());
  const { document } = window;
  const find = selector => document.querySelector(selector);
  const frame = () => new Promise(resolve => window.requestAnimationFrame(resolve));
  window.PagefindUI = class {
    constructor({ element }) {
      find(element).innerHTML = '<input><a href="./#section"><span>Section</span></a>';
    }
  };
  enableSearch(window, async () => ({ options() {}, search() {} }));
  const opener = find("[data-search-open]");
  opener.click();
  for (const asset of document.head.querySelectorAll("script,link")) {
    asset.dispatchEvent(new window.Event("load"));
  }
  await frame();
  assert.equal(document.activeElement, find("input"));
  return { window, document, frame, opener, link: find("a"), overlay: find("[data-search-overlay]") };
}

test("Pagefind section links dismiss Search without replacing native fragment navigation", async context => {
  const { window, document, frame, opener, link, overlay } = await search(context);
  const initial = window.history.length;
  for (const [href, entries] of [["./#section", 1], [article + "#section", 1], ["#next", 2]]) {
    link.href = href;
    const click = new window.MouseEvent("click", { bubbles: true, cancelable: true });
    link.firstChild.dispatchEvent(click);
    assert.equal(click.defaultPrevented, false);
    await frame();
    assert.equal(window.location.href, link.href);
    assert.equal(window.history.length, initial + entries);
    assert.ok(overlay.hidden);
    assert.equal(document.documentElement.style.overflow, "");
    assert.equal(document.activeElement, document.querySelector(link.hash));
    opener.click();
  }
  assert.equal(document.querySelector("#section").hasAttribute("tabindex"), false);
  assert.equal(document.querySelector("#next").tabIndex, 0);
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.ok(overlay.hidden);
  assert.equal(document.activeElement, opener);
});

test("unrelated keys and modified, cancelled or download clicks leave Search open", async context => {
  const { window, document, frame, link, overlay } = await search(context);
  // Even when the address already matches, a click need not navigate this tab.
  window.location.hash = "section";
  link.focus();
  for (const options of [{ key: "ArrowDown" }, { key: " " }, { key: "Enter", metaKey: true }]) {
    const key = new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options });
    link.dispatchEvent(key);
    assert.equal(key.defaultPrevented, false);
  }
  assert.equal(document.activeElement, link);
  for (const options of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { button: 1 }]) {
    const click = new window.MouseEvent("click", { bubbles: true, cancelable: true, ...options });
    link.dispatchEvent(click);
    assert.equal(click.defaultPrevented, false);
    await frame();
    assert.equal(overlay.hidden, false, JSON.stringify(options));
  }
  document.addEventListener("click", event => event.preventDefault(), { once: true });
  link.click();
  await frame();
  assert.equal(overlay.hidden, false);
  link.download = "example";
  link.click();
  await frame();
  assert.equal(overlay.hidden, false);
  assert.equal(document.documentElement.style.overflow, "hidden");
  assert.equal(document.activeElement, link);
});

test("a new tab keeps Search open even when the fragment already matches", async context => {
  const { window, document, frame, link, overlay } = await search(context);
  window.location.hash = "section";
  link.focus();
  link.target = "_blank";
  link.click();
  await frame();
  assert.equal(overlay.hidden, false);
  const base = document.createElement("base");
  base.target = "_blank";
  document.head.append(base);
  link.target = "";
  link.click();
  await frame();
  assert.equal(overlay.hidden, false);
  assert.equal(document.activeElement, link);
});
