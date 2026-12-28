// Match the entire Astro block style so a later declaration can't override
// either foreground. Unknown output shapes keep their explicit token colors.
const blockStyle =
  /^(--shiki-light:#[\da-fA-F]{6};--shiki-dark:#[\da-fA-F]{6});--shiki-light-bg:#[\da-fA-F]+;--shiki-dark-bg:#[\da-fA-F]+; overflow-x: auto;$/;

export const shikiInheritedColors = {
  name: "shiki-inherited-colors",
  enforce: "post",
  pre(pre) {
    if (pre.tagName !== "pre" || pre.children.length !== 1) return;
    if (pre.properties.class !== "astro-code astro-code-themes github-light github-dark-default") return;
    if (typeof pre.properties.style !== "string") return;
    const colors = blockStyle.exec(pre.properties.style)?.[1];
    if (!colors) return;
    // Shiki uppercases token hex values. CSS variable names are case-sensitive.
    const upperColors = colors.replace(/#[\da-fA-F]+/g, (hex) => hex.toUpperCase());

    // At this hook the full pre > code > .line > span tree is available.
    // Leave styled ancestors, highlighted lines and decorated tokens alone.
    const [code] = pre.children;
    if (code.tagName !== "code" || Object.keys(code.properties).length) return;
    for (const line of code.children) {
      if (line.tagName !== "span" || line.properties.class !== "line") continue;
      if (Object.keys(line.properties).length !== 1) continue;
      for (const token of line.children) {
        if (token.tagName !== "span" || token.children.length !== 1 || token.children[0].type !== "text") continue;
        const { style } = token.properties;
        if (style !== colors && style !== upperColors) continue;
        if (Object.keys(token.properties).length === 1) delete token.properties.style;
      }
    }
  },
};
