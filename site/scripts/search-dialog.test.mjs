import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { enableSearch } from "../src/lib/search-dialog.js";

const article = "https://fixture.invalid/preview/blog/pt-br/2026/01/example/";

function openSearch(context) {
  const { window } = new JSDOM(`
    <div class="header-search">
      <span class="header-search-trigger">Search</span>
      <template><button data-search-open></button></template>
    </div>
    <div data-search-overlay data-pagefind="/preview/blog/pagefind/" aria-labelledby="search-overlay-title" hidden>
      <h2 id="search-overlay-title">Buscar</h2>
      <button data-search-close>Close</button>
      <div id="search-status"></div>
      <div data-search-recovery hidden>
        <button data-search-retry></button><button data-search-reload hidden></button><a href="/archive/">Archive</a>
      </div>
      <div id="pagefind-search"></div>
    </div>
    <article><h2 id="section">Section</h2><h3 id="next" tabindex="0">Next</h3></article>
  `, { url: article, pretendToBeVisual: true });
  context.after(() => window.close());
  const { document } = window;
  const find = selector => document.querySelector(selector);
  const frame = () => new Promise(resolve => window.requestAnimationFrame(resolve));
  const target = find("#pagefind-search");
  let edits = 0;
  target.addEventListener("input", () => edits++);
  window.PagefindUI = class {
    constructor({ element }) {
      find(element).innerHTML = '<input><a href="./#section"><span>Section</span></a>';
    }
  };
  enableSearch(window, async () => ({ options() {}, search() {} }));
  const opener = find("[data-search-open]");
  opener.click();
  const finish = async (result = "load") => {
    for (const asset of document.head.querySelectorAll("script,link")) {
      asset.dispatchEvent(new window.Event(result));
    }
    await frame();
  };
  const press = (key, options) => {
    const event = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return {
    window, document, frame, opener, find, finish, press,
    edits: () => edits, overlay: find("[data-search-overlay]"),
  };
}

async function search(context) {
  const dialog = openSearch(context);
  await dialog.finish();
  assert.equal(dialog.document.activeElement, dialog.find("#pagefind-search input"));
  return { ...dialog, link: dialog.find("#pagefind-search a") };
}

test("startup uses a native field and transfers the edited value and selection once", async context => {
  const { document, find, finish, press, edits, opener } = openSearch(context);
  const draft = find('input[type="search"]');
  assert.ok(draft);
  assert.equal(document.activeElement, draft);
  assert.equal(draft.form, null);
  assert.equal(draft.getAttribute("aria-labelledby"), "search-overlay-title");
  assert.equal(press(" "), false);
  assert.equal(press("Enter"), false);
  draft.value = "buffer limits";
  draft.setSelectionRange(3, 7, "backward");
  assert.equal(edits(), 0);
  await finish();
  const input = find("#pagefind-search input");
  assert.equal(document.activeElement, input);
  assert.equal(input.value, "buffer limits");
  assert.deepEqual([input.selectionStart, input.selectionEnd, input.selectionDirection], [3, 7, "backward"]);
  assert.equal(edits(), 1);
  input.value = "updated";
  find("[data-search-close]").click();
  opener.click();
  assert.equal(document.activeElement, input);
  assert.equal(input.value, "updated");
  assert.equal(edits(), 1);
});

test("Pagefind waits for composition to finish before taking the field", async context => {
  const { document, window, overlay, frame, finish, press, edits, find } = openSearch(context);
  const draft = document.activeElement;
  draft.dispatchEvent(new window.CompositionEvent("compositionstart"));
  draft.value = "けん";
  await finish();
  assert.equal(document.activeElement, draft);
  assert.equal(edits(), 0);
  assert.equal(press("Escape", { isComposing: true }), false);
  assert.equal(overlay.hidden, false);
  draft.dispatchEvent(new window.CompositionEvent("compositionend"));
  draft.value = "検索";
  await frame();
  assert.equal(document.activeElement, find("#pagefind-search input"));
  assert.equal(document.activeElement.value, "検索");
  assert.equal(edits(), 1);
});

test("Retry keeps the current draft and Escape discards an abandoned one during a shared load", async context => {
  const { document, find, finish, opener, press, edits } = openSearch(context);
  document.activeElement.value = "abandoned";
  press("Escape");
  assert.equal(document.activeElement, opener);
  opener.click();
  assert.equal(document.activeElement.value, "");
  assert.equal(document.head.querySelectorAll("script").length, 1);
  document.activeElement.value = "new draft";
  await finish("error");
  assert.equal(document.activeElement, find("[data-search-retry]"));
  assert.equal(edits(), 0);
  document.activeElement.click();
  assert.equal(document.activeElement.value, "new draft");
  await finish();
  assert.equal(document.activeElement, find("#pagefind-search input"));
  assert.equal(document.activeElement.value, "new draft");
  assert.equal(edits(), 1);
});

test("neither success nor failure takes focus from a deliberately focused Close", async context => {
  for (const result of ["load", "error"]) {
    const { document, find, finish } = openSearch(context);
    const close = find("[data-search-close]");
    close.focus();
    await finish(result);
    assert.equal(document.activeElement, close);
  }
});

test("both Tab directions recover lost focus and wrap across loading, failure, retry and results", async context => {
  const { window, document, find, finish, press } = openSearch(context);
  // JSDOM has no layout. Only controls outside hidden containers have boxes.
  window.HTMLElement.prototype.getClientRects = function () { return this.closest("[hidden]") ? [] : [{}]; };
  const close = find("[data-search-close]");
  const check = last => {
    for (const shiftKey of [true, false]) {
      for (const from of [null, shiftKey ? close : last]) {
        if (from) from.focus();
        else document.activeElement.blur();
        assert.ok(press("Tab", { shiftKey }));
        assert.equal(document.activeElement, shiftKey ? last : close);
      }
    }
  };
  check(find('input[type="search"]'));
  await finish("error");
  check(find("[data-search-recovery] a"));
  find("[data-search-retry]").click();
  check(find('input[type="search"]'));
  await finish();
  check(find("#pagefind-search a"));
  find("#pagefind-search a").tabIndex = -1;
  find("#pagefind-search").insertAdjacentHTML("beforeend", `
    <button disabled>More</button><button style="visibility: hidden">Clear</button>
  `);
  check(find("#pagefind-search input"));
});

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
