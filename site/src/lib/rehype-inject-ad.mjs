// Rehype plugin: inject an in-article AdSense slot before the 2nd top-level
// <h2> of a blog post. Skipped when:
//   - the post has fewer than 3 top-level <h2> headings (too short to justify
//     a mid-content ad)
//   - the markdown file is not a blog post (pillar pages, etc.)
//
// The AdSense JS auto-discovers the resulting <ins class="adsbygoogle"> when
// the deferred bundle finally loads — no client-side push() needed.

import { ADSENSE_CLIENT, ADSENSE_SLOT_IN_ARTICLE } from "./adsense.mjs";

// Both the Markdown slot and the article template use the same label.
export const adLabels = {
  en: "Advertisement", es: "Publicidad", "pt-br": "Publicidade",
  de: "Anzeige", ru: "Реклама", ja: "広告",
};

export function rehypeInjectAd() {
  return (tree, file) => {
    if (!isBlogPost(file)) return;
    if (!Array.isArray(tree.children)) return;

    const h2Indices = [];
    tree.children.forEach((node, i) => {
      if (node.type === "element" && node.tagName === "h2") h2Indices.push(i);
    });

    if (h2Indices.length < 3) return;

    const insertAt = h2Indices[1];
    const lang = file.data?.astro?.frontmatter?.lang;
    tree.children.splice(insertAt, 0, makeAdNode(adLabels[lang] ?? adLabels.en));
  };
}

function isBlogPost(file) {
  const p = file && file.path ? String(file.path) : "";
  if (!p) return false;
  // Match both POSIX and Windows path separators.
  return /[\\/]content[\\/]blog[\\/]/.test(p);
}

function makeAdNode(label) {
  return {
    type: "element",
    tagName: "aside",
    properties: {
      className: ["adslot", "adslot-in-article"],
      "aria-label": label,
    },
    children: [
      {
        type: "element",
        tagName: "span",
        properties: { className: ["adslot-label", "muted"], "data-pagefind-ignore": "" },
        children: [{ type: "text", value: label }],
      },
      {
        type: "element",
        tagName: "ins",
        properties: {
          className: ["adsbygoogle"],
          style: "display:block; text-align:center;",
          "data-ad-client": ADSENSE_CLIENT,
          "data-ad-slot": ADSENSE_SLOT_IN_ARTICLE,
          "data-ad-format": "fluid",
          "data-ad-layout": "in-article",
        },
        children: [],
      },
      // Per-slot push() registration is NOT injected here — Astro's markdown
      // pipeline strips inline <script> tags from rehype output. Registration
      // is done page-level by the adsbygoogle bootstrap in BaseLayout.astro,
      // which scans all <ins.adsbygoogle> on the page after DOM ready.
    ],
  };
}
