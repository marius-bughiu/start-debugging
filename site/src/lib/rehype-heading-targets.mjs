import { rehypeHeadingIds } from "@astrojs/markdown-remark";
import { unified } from "unified";

// BaseLayout and article components own these IDs outside the Markdown tree.
const layoutIds = [
  "main-content", "search-overlay-title", "search-status", "pagefind-search",
  "footer-newsletter-heading", "footer-newsletter-email",
];
const articleIds = [
  ...layoutIds,
  "inline-subscribe-heading", "related-heading", "topic-guides-heading", "comments-heading",
];

export function rehypeHeadingTargets() {
  const legacyIds = unified().use(rehypeHeadingIds);
  return (tree, file) => {
    const path = file.path?.replaceAll("\\", "/") ?? "";
    const taken = new Set(path.includes("/content/pillars/") ? layoutIds : articleIds);
    const generated = [];

    // ArticleSubscribe also labels an input with the English post's slug.
    const post = path.match(/\/content\/blog\/(\d{4}\/\d{2}\/[^/]+)\.md$/);
    if (post) taken.add("inline-subscribe-" + post[1].replaceAll("/", "-"));

    function collect(parent) {
      for (const node of parent.children) {
        if (node.type !== "element") continue;
        const { id, name } = node.properties ?? {};
        if (id) taken.add(id);
        else if (/^h[1-6]$/.test(node.tagName)) generated.push(node);
        if (node.tagName === "a" && name) taken.add(name);
        collect(node);
      }
    }
    collect(tree);
    if (!generated.length) return;

    // Freeze Astro's original slugs before restoring generic type arguments.
    // Its final pass reuses the IDs and collects the corrected labels.
    legacyIds.runSync(tree, file);

    // Astro trims a trailing hyphen *after* duplicate numbering. Keep the
    // first target and reserve every later ID before allocating any repairs.
    const repairs = [];
    for (const heading of generated) {
      const { id } = heading.properties;
      if (!id || taken.has(id)) repairs.push(heading);
      else taken.add(id);
    }
    for (const heading of repairs) {
      const base = heading.properties.id || "section";
      let id = base;
      for (let n = 1; taken.has(id); n++) id = `${base}-${n}`;
      heading.properties.id = id;
      taken.add(id);
    }
  };
}
