import assert from "node:assert/strict";
import test from "node:test";
import { createShikiHighlighter } from "@astrojs/markdown-remark";
import { shikiInheritedColors } from "../src/lib/shiki-inherited-colors.mjs";

const highlighter = await createShikiHighlighter({
  themes: { light: "github-light", dark: "github-dark-default" },
});
const colors = "--shiki-light:#24292E;--shiki-dark:#E6EDF3";

test("only the two default-colored spans lose style in Astro's highlighted line", async () => {
  const source = "  Console.WriteLine(x);\n\t// comment  ";
  const render = (transformers) => highlighter.codeToHast(source, "csharp", { defaultColor: false, transformers });
  const expected = await render([]);
  const line = expected.children[0].children[0].children[0];
  for (const token of [line.children[0], line.children[2]]) {
    assert.equal(token.properties.style, colors);
    delete token.properties.style;
  }
  assert.deepEqual(await render([shikiInheritedColors]), expected);
});

test("leave decorated, nested, incomplete or differently colored tokens intact", async () => {
  const { children: [pre] } = await highlighter.codeToHast("x;", "csharp", { defaultColor: false });
  const code = pre.children[0];
  const line = code.children[0];
  const token = (properties = {}) => ({
    type: "element", tagName: "span", properties: { style: colors, ...properties },
    children: [{ type: "text", value: "  ;" }],
  });
  line.children = [
    token({ style: "--shiki-light:#24292E" }),
    token({ style: "--shiki-light:#24292E;--shiki-dark:#FFFFFF" }),
    token({ style: "--shiki-light:#000000;--shiki-dark:#E6EDF3" }),
    token({ style: colors.replace("--shiki-dark", "--SHIKI-DARK") }),
    token({ style: colors + ";font-weight:bold" }),
    token({ class: "line-number", ariaHidden: "true", dataLine: 3 }),
    { ...token(), children: [token()] },
  ];
  code.children.push({ ...line, properties: { class: "line highlighted" }, children: [token()] });
  code.children.push({ ...line, properties: { class: "line", style: "--shiki-dark:red" }, children: [token()] });
  const expected = structuredClone(pre);
  shikiInheritedColors.pre(pre);
  assert.deepEqual(pre, expected);
});

test("both foreground colors must reach the token unchanged", async () => {
  const { children: [pre] } = await highlighter.codeToHast("x;", "csharp", { defaultColor: false });
  const code = pre.children[0];
  const token = code.children[0].children[0];
  const original = pre.properties.style;
  assert.equal(token.properties.style, colors);
  for (const style of [
    "--shiki-light:#24292e",
    original.replace("#e6edf3", "#ffffff"),
    original + "--shiki-dark:red;",
  ]) {
    pre.properties.style = style;
    shikiInheritedColors.pre(pre);
    assert.equal(token.properties.style, colors);
  }
  pre.properties.style = original;
  code.properties.style = "--shiki-light:blue";
  shikiInheritedColors.pre(pre);
  assert.equal(token.properties.style, colors);
  delete code.properties.style;
  shikiInheritedColors.pre(pre);
  assert.deepEqual(token.properties, {});
});
