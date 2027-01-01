import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { enableCopyCode } from "../src/lib/copy-code.js";

function fixture(t, lang = "en") {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const labels = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url), "utf8"));
  const { window } = new JSDOM(`
    <pre><code>"outside"</code></pre>
    <article class="prose">
      <a href="#arrays"><code>"inline"</code></a>
      <pre id="arrays"><code><span class="line">  [<span>"&lt;&amp;&gt;"</span>,</span>
<span class="line">\t"שלום 😀",</span>

  "あ"]  \n</code></pre>
      <blockquote><pre>prefix<code>"a"<br><button>UI</button><span hidden>hidden</span>"b"</code>suffix</pre></blockquote>
      <pre>plain</pre><pre><code> </code></pre>
      <pre><code><button>UI only</button></code></pre>
      <pre><code>"one"</code><code>"two"</code></pre>
      <pre><span><code>"nested"</code></span></pre>
      <aside data-pagefind-ignore><pre><code>"ignored"</code></pre></aside>
      <button data-copy-link>Link</button>
      <script type="module" data-copy-code></script>
    </article>`);
  t.after(() => window.close());
  const { document } = window;
  const config = document.querySelector("script");
  Object.assign(config.dataset, {
    copyCode: labels["post.copyCode"], copied: labels["post.copied"], copyFailed: labels["post.copyFailed"],
  });
  const writes = [];
  window.navigator.clipboard = {
    writeText(text) {
      return new Promise((resolve, reject) => writes.push({ text, resolve, reject }));
    },
  };
  const start = () => enableCopyCode(document);
  const controls = () => [...document.querySelectorAll(".code-copy")].map(row => ({
    button: row.querySelector("button"), status: row.querySelector('[role="status"]'),
  }));
  return { window, document, labels, writes, start, controls };
}

test("only eligible blocks get controls and each activation writes just its code", async t => {
  const { document, writes, start, controls } = fixture(t);
  const original = [...document.querySelectorAll("pre, a, [data-copy-link]")].map(node => node.outerHTML);
  start();
  start();
  assert.equal(controls().length, 2);
  const [first, second] = controls();
  assert.equal(first.button.type, "button");
  assert.ok(first.status.closest("[data-pagefind-ignore]").contains(first.button));
  assert.ok(!document.querySelector("pre .code-copy, .code-copy pre"));
  document.querySelector("[data-copy-link]").click();
  first.button.focus();
  assert.equal(writes.length, 0);
  first.button.click();
  second.button.click();
  assert.deepEqual(writes.map(w => w.text), ['  ["<&>",\n\t"שלום 😀",\n\n  "あ"]  \n', '"a"\n"b"']);
  writes[1].resolve();
  await Promise.resolve();
  assert.equal(second.status.textContent, "Copied!");
  assert.equal(first.status.textContent, "");
  writes[0].reject(new Error("denied"));
  await Promise.resolve();
  assert.equal(first.status.textContent, "Copy failed");
  assert.equal(second.status.textContent, "Copied!");
  assert.equal(document.activeElement, first.button);
  assert.deepEqual([...document.querySelectorAll("pre, a, [data-copy-link]")].map(node => node.outerHTML), original);
});

for (const lang of ["en", "es", "pt-br", "de", "ru", "ja"]) {
  test(`${lang} has a stable button and only the latest attempt controls feedback`, async t => {
    const { labels, writes, start, controls } = fixture(t, lang);
    start();
    const [{ button, status }] = controls();
    assert.ok(labels["post.copyCode"]);
    assert.equal(button.textContent, labels["post.copyCode"]);
    button.click();
    button.click();
    writes[1].resolve();
    await Promise.resolve();
    assert.equal(status.textContent, labels["post.copied"]);
    t.mock.timers.tick(1000);
    button.click();
    assert.equal(status.textContent, "");
    button.click();
    writes[3].reject(new Error("denied"));
    await Promise.resolve();
    writes[2].resolve();
    await Promise.resolve();
    t.mock.timers.tick(600);
    assert.equal(status.textContent, labels["post.copyFailed"]);
    t.mock.timers.tick(900);
    writes[0].resolve();
    await Promise.resolve();
    assert.equal(status.textContent, "");
    assert.equal(button.textContent, labels["post.copyCode"]);
  });
}

test("unsupported browsers keep the original markup and a synchronous denial is recoverable", t => {
  const { window, document, start, controls, writes } = fixture(t);
  const original = document.body.innerHTML;
  const clipboard = window.navigator.clipboard;
  delete window.navigator.clipboard;
  start();
  window.navigator.clipboard = {};
  start();
  assert.equal(document.body.innerHTML, original);
  window.navigator.clipboard = { writeText() { throw new Error("denied"); } };
  start();
  const [{ button, status }] = controls();
  button.click();
  assert.equal(status.textContent, "Copy failed");
  window.navigator.clipboard = clipboard;
  button.click();
  assert.equal(writes.length, 1);
  assert.equal(status.textContent, "");
});

test("a blocked clipboard getter leaves native code alone", t => {
  const { window, document, start } = fixture(t);
  const original = document.body.innerHTML;
  Object.defineProperty(window.navigator, "clipboard", {
    get() { throw new window.DOMException("Denied", "SecurityError"); },
  });
  start();
  assert.equal(document.body.innerHTML, original);
});
