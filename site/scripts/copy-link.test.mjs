import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { enableCopyLink } from "../src/lib/copy-link.mjs";

function fixture(t, lang = "en") {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const labels = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url), "utf8"));
  const original = labels["post.copyLink"];
  const result = ok => labels[ok ? "post.copied" : "post.copyFailed"];
  const path = `/preview/blog/${lang === "en" ? "" : lang + "/"}2026/01/example/`;
  const canonical = "https://fixture.invalid" + path;
  const { window } = new JSDOM('<button type="button" data-copy-link></button>', {
    url: "https://preview.invalid" + path + "?preview=1#section",
  });
  t.after(() => window.close());
  const button = window.document.querySelector("button");
  button.textContent = original;
  button.dataset.copyUrl = canonical;
  button.dataset.copiedLabel = result(true);
  button.dataset.copyFailedLabel = result(false);

  const writes = [];
  window.navigator.clipboard = {
    writeText(url) {
      return new Promise((resolve, reject) => writes.push({ url, resolve, reject }));
    },
  };
  enableCopyLink(button);
  button.focus();

  function click() {
    const index = writes.length;
    button.click();
    assert.equal(writes.length, index + 1);
    const write = writes[index];
    assert.equal(write.url, canonical);
    return async function finish(ok) {
      if (ok) write.resolve();
      else write.reject(new window.DOMException("Denied", "NotAllowedError"));
      await Promise.resolve();
    };
  }

  function check(label) {
    assert.equal(button.textContent, label);
    assert.equal(window.document.activeElement, button);
  }
  return { window, button, click, check, original, result, tick: ms => t.mock.timers.tick(ms) };
}

for (const lang of ["en", "es", "pt-br", "de", "ru", "ja"]) {
  test(`${lang} retries get a full interval and restore the original label`, async t => {
    const { click, check, original, result, tick } = fixture(t, lang);
    for (const [first, second] of [[true, false], [false, true], [true, true], [false, false]]) {
      const finishFirst = click();
      await finishFirst(first);
      check(result(first));
      tick(90);
      const finishSecond = click();
      check(original);
      await finishSecond(second);
      tick(1410); // The first timer would have expired here.
      check(result(second));
      tick(89);
      check(result(second));
      tick(1);
      check(original);
    }
  });
}

test("slow writes cannot replace a newer result or restart expired feedback", async t => {
  const { click, check, original, result, tick } = fixture(t, "es");
  for (const ok of [true, false]) {
    const finishFirst = click();
    const finishSecond = click();
    const finishThird = click();
    tick(2000);
    check(original);
    await finishThird(ok);
    check(result(ok));
    tick(500);
    await finishSecond(!ok);
    check(result(ok));
    tick(1000);
    check(original);
    await finishFirst(!ok);
    check(original);
  }
});

test("a single write and unavailable clipboard both reset after 1.5 seconds", async t => {
  const { window, button, click, check, original, result, tick } = fixture(t);
  const finish = click();
  await finish(true);
  check(result(true));
  tick(1500);
  check(original);
  delete window.navigator.clipboard;
  button.click();
  check(result(false));
  tick(1500);
  check(original);
});
