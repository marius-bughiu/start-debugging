import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { enableSearch } from "../src/lib/search-dialog.js";

const article = "https://fixture.invalid/preview/blog/pt-br/2026/01/example/";

function dialogFixture(context, { url = article, state = null, type = "navigate" } = {}) {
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
  `, { url, pretendToBeVisual: true });
  context.after(() => window.close());
  window.history.replaceState(state, "");
  window.performance.getEntriesByType = name => name === "navigation" ? [{ type }] : [];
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

function openSearch(context) {
  const dialog = dialogFixture(context);
  dialog.opener.click();
  return dialog;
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

const result = new URL("../other/#details", article).href;
const original = { reader: { sort: "recent" } };

function follow(dialog, href = result, options = {}) {
  const { window, link, find } = dialog;
  find("#pagefind-search input").value = "buffer limits";
  link.href = href;
  link.focus();
  // JSDOM cannot follow links between documents. Exercise the bubbling click
  // and drive the outgoing and incoming page transitions separately.
  const event = Object.assign(new window.Event("click", { bubbles: true, cancelable: true }),
    { button: 0, ...options });
  link.firstChild.dispatchEvent(event);
  return event;
}

function leave({ window }, persisted = false) {
  window.dispatchEvent(new window.PageTransitionEvent("pagehide", { persisted }));
  return structuredClone(window.history.state);
}

async function savedSearch(context) {
  const dialog = await search(context);
  const { window } = dialog;
  window.history.replaceState(original, "");
  const length = window.history.length;
  assert.equal(follow(dialog).defaultPrevented, false);
  assert.deepEqual(window.history.state, original);
  const state = leave(dialog);
  assert.equal(window.history.length, length);
  assert.equal(window.location.href, article);
  assert.equal(window.localStorage.length + window.sessionStorage.length, 0);
  assert.deepEqual(state.reader, original.reader);
  return state;
}

function renderResult({ document, find }) {
  const link = document.createElement("a");
  link.href = result;
  link.textContent = "Details";
  find("#pagefind-search").append(link);
  return link;
}

test("a fresh history return restores the query once and focuses the exact delayed result", async context => {
  const state = await savedSearch(context);
  const dialog = dialogFixture(context, { state, type: "back_forward" });
  const { window, document, overlay, find, finish, edits, frame } = dialog;
  assert.equal(overlay.hidden, false);
  assert.equal(document.activeElement.value, "buffer limits");
  await finish();
  const field = find("#pagefind-search input");
  assert.equal(field.value, "buffer limits");
  assert.equal(edits(), 1);
  find("#pagefind-search a").href = result.split("#")[0];
  await frame();
  assert.equal(document.activeElement, field, "missing subresult leaves focus in the field");
  const link = renderResult(dialog);
  await frame();
  assert.equal(document.activeElement, link);
  assert.equal(window.location.href, article);
  assert.deepEqual(window.history.state, original);
  // Forward followed by Back should still return to the open search.
  const again = dialogFixture(context, { state: leave(dialog), type: "back_forward" });
  assert.equal(again.document.activeElement.value, "buffer limits");
  await again.finish();
  again.press("Escape");
  assert.equal(again.document.activeElement, again.opener);
  again.opener.click();
  assert.equal(again.document.activeElement, again.find("#pagefind-search input"));
  assert.equal(again.document.activeElement.value, "buffer limits");
  assert.equal(again.edits(), 1);
  assert.deepEqual(leave(again), original, "dismissal disarms subsequent history returns");
});

test("a cached return reuses the live results and dismissal survives another pageshow", async context => {
  const dialog = await search(context);
  const { window, document, link, opener, find, edits, overlay } = dialog;
  follow(dialog);
  leave(dialog, true);
  find("#pagefind-search input").value = ""; // Simulate a reset of autocomplete=off fields.
  link.blur();
  const show = () => window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
  show();
  assert.equal(document.activeElement, link);
  assert.equal(find("#pagefind-search input").value, "buffer limits");
  assert.equal(edits(), 0);
  assert.equal(document.querySelectorAll("script").length, 1);
  find("[data-search-close]").click();
  assert.equal(leave(dialog, true), null);
  show();
  assert.equal(overlay.hidden, true);
  assert.equal(document.activeElement, opener);
});

test("restoration respects early typing, Retry, focus changes and dismissal before results", async context => {
  const state = await savedSearch(context);
  for (const action of ["edit", "caret", "focus", "close", "retry"]) {
    const dialog = dialogFixture(context, { state, type: "back_forward" });
    const { document, find, finish, frame, press, opener } = dialog;
    if (action === "edit") document.activeElement.value = "revised";
    if (action === "caret") press("ArrowLeft");
    if (action === "retry") {
      await finish("error");
      assert.equal(document.activeElement, find("[data-search-retry]"));
      document.activeElement.click();
    }
    await finish();
    const field = find("#pagefind-search input");
    assert.equal(field?.value, action === "edit" ? "revised" : "buffer limits");
    if (action === "focus") find("[data-search-close]").focus();
    if (action === "close") press("Escape");
    const link = renderResult(dialog);
    await frame();
    const expected = { edit: field, caret: field, focus: find("[data-search-close]"), close: opener, retry: link };
    assert.equal(document.activeElement, expected[action], action);
  }
});

test("incompatible or unavailable history doesn't disturb navigation or a cached return", async context => {
  const dialog = await search(context);
  const { window, document, link, find } = dialog;
  for (const state of ["opaque", [1, 2], { sdSearch: "other feature" }]) {
    window.history.replaceState(state, "");
    follow(dialog);
    assert.deepEqual(leave(dialog), state);
  }
  window.history.replaceState(original, "");
  window.history.replaceState = () => { throw new window.DOMException("blocked", "SecurityError"); };
  assert.equal(follow(dialog).defaultPrevented, false);
  assert.deepEqual(leave(dialog, true), original);
  link.remove();
  window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
  assert.equal(document.activeElement, find("#pagefind-search input"));
  assert.equal(document.activeElement.value, "buffer limits");
});

test("only the original entry on traversal can reopen Search, never a reload or translation", async context => {
  const state = await savedSearch(context);
  for (const options of [{ state }, { state, type: "reload" }, { type: "back_forward" },
    { state, type: "back_forward", url: result },
    { state, type: "back_forward", url: article.replace("/pt-br/", "/ja/") }]) {
    const { overlay, document } = dialogFixture(context, options);
    assert.ok(overlay.hidden);
    assert.equal(document.head.childElementCount, 0);
  }
});

test("modified, cancelled, alternate target and non-site clicks cannot arm a return", async context => {
  const dialog = await search(context);
  const { window, document, link } = dialog;
  window.history.replaceState(original, "");
  for (const options of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    assert.equal(follow(dialog, result, options).defaultPrevented, false);
    assert.deepEqual(leave(dialog), original);
  }
  for (const href of ["https://other.invalid/", "/preview/blogger/post/", "#missing"]) {
    follow(dialog, href);
    assert.deepEqual(leave(dialog), original);
  }
  document.addEventListener("click", event => event.preventDefault(), { once: true });
  follow(dialog);
  assert.deepEqual(leave(dialog), original);
  link.target = "_blank";
  follow(dialog);
  assert.deepEqual(leave(dialog), original);
  link.target = "";
  link.download = "example";
  follow(dialog);
  assert.deepEqual(leave(dialog), original);
});
