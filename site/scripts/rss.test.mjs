import assert from "node:assert/strict";
import { test } from "node:test";
import rss from "@astrojs/rss";
import { JSDOM } from "jsdom";
import { rssDescription } from "../src/lib/rss.mjs";

test("RSS preserves literal code and entity examples after XML and HTML decoding", async () => {
  const text = 'Compare ValueTask<T> & Task<List<int>>, then write "&lt;T&gt;".';
  const comparison = "Check x < 5 && y > 0.";
  const references = "Write &lt; or &#60; for a less-than sign.";
  const response = await rss({
    site: "https://example.test/",
    title: "Test feed",
    description: "Examples",
    items: [
      { title: "ValueTask<T>", description: rssDescription(text) },
      { title: "No summary", description: rssDescription(undefined) },
      { title: "Comparison", description: rssDescription(comparison) },
      { title: "HTML references", description: rssDescription(references) },
    ],
  });
  const feed = new JSDOM(await response.text(), { contentType: "text/xml" }).window.document;
  const [first, missing, plain, entities] = feed.querySelectorAll("item");
  assert.equal(first.querySelector("title").textContent, "ValueTask<T>");
  assert.equal(missing.querySelector("description"), null);
  assert.equal(plain.querySelector("description").textContent, comparison);
  assert.equal(JSDOM.fragment(entities.querySelector("description").textContent).textContent, references);
  const xmlOnly = first.querySelector("description").textContent;
  assert.equal(xmlOnly, 'Compare ValueTask&lt;T&gt; &amp; Task&lt;List&lt;int&gt;&gt;, then write "&amp;lt;T&amp;gt;".');
  const rendered = JSDOM.fragment(xmlOnly);
  assert.equal(rendered.childElementCount, 0);
  assert.equal(rendered.textContent, text);
});
