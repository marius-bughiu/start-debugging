import { rehypeHeadingIds } from "@astrojs/markdown-remark";
import { html } from "parse5";
import { unified } from "unified";

// rehype-raw parses List<T> as "List" followed by a <t> element containing
// the rest of the heading. Recover the exact spelling from its opening tag.
function typeArgument(node, previous, source) {
  if (previous?.type !== "text" || !/\b[A-Z]\w*$/.test(previous.value)) return;
  if (!node.position || html.getTagID(node.tagName) !== html.TAG_ID.UNKNOWN) return;
  const { start, end } = node.position;
  const token = source.slice(start.offset, start.offset + node.tagName.length + 2);
  if (!/^<(?:[A-Z]\w*|string)>$/.test(token)) return;
  // parse5's tag table isn't exhaustive. Always respect an explicit end tag.
  const closing = source.slice(start.offset, end.offset).match(/<\/(\w+)\s*>$/);
  if (closing?.[1].toLowerCase() === node.tagName) return;
  return token;
}

export function rehypeHeadingGenerics() {
  const legacyIds = unified().use(rehypeHeadingIds);
  return (tree, file) => {
    const source = String(file);
    if (!source.includes("<")) return;
    let assigned = false;

    function walk(parent, inHeading = false) {
      if (parent.tagName === "code" || parent.tagName === "pre") return;
      if (parent.tagName === "h2" || parent.tagName === "h3") inHeading = true;
      // Work inside out so a second type argument in the tail survives unwrapping.
      for (let i = parent.children.length - 1; i >= 0; i--) {
        const child = parent.children[i];
        if (child.type !== "element") continue;
        walk(child, inHeading);
        if (!inHeading) continue;
        const token = typeArgument(child, parent.children[i - 1], source);
        if (!token) continue;

        // Freeze IDs in document order, including duplicate suffixes. Astro's
        // normal pass reuses these IDs and collects the corrected labels.
        if (!assigned) {
          legacyIds.runSync(tree, file);
          assigned = true;
        }
        parent.children.splice(i, 1, { type: "text", value: token }, ...child.children);
      }
    }

    walk(tree);
  };
}
