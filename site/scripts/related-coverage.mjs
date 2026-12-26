import path from "node:path";
import { entryFromFile, walkMarkdown } from "../src/lib/content-paths.mjs";
import { createRelatedPostRanker } from "../src/lib/related-posts.mjs";
import { DEFAULT_LOCALES, internalPath, localeForPath } from "./lib/discovery-graph.mjs";
import { visitMarkdownLinks } from "./lib/link-rot.mjs";

const origin = "https://startdebugging.net";

export function relatedCoverage(root, lang) {
  const blog = path.join(root, "blog");
  const pillars = path.join(root, "pillars");
  const pages = [];
  for (const dir of [blog, pillars]) {
    for (const file of walkMarkdown(dir).sort()) {
      const relative = path.relative(dir, file).replaceAll("\\", "/");
      if (localeForPath(`/${relative}`) !== lang) continue;
      const entry = entryFromFile(file, blog, pillars);
      if (entry && !entry.draft && entry.lang === lang) pages.push(entry);
    }
  }

  const posts = pages.filter((page) => page.kind === "blog");
  const rank = createRelatedPostRanker(posts);
  const recommended = new Set(posts.flatMap((post) => rank(post)));
  const never = posts.filter((post) => !recommended.has(post)).map((post) => post.urlPath);
  const unlinked = new Set(never);
  for (const { markdown, urlPath } of pages) {
    // Skip pages without any outstanding slug. Use the Markdown parser to
    // distinguish links from mentions, images, examples and frontmatter.
    if (!/%[\da-f]{2}|&#|\\[-_]/i.test(markdown) &&
        ![...unlinked].some((url) => markdown.includes(path.basename(url)))) continue;
    const base = origin + urlPath;
    visitMarkdownLinks(markdown, (href) => {
      const target = internalPath(href, base, origin)?.replace(/\/?$/, "/");
      if (target && target !== urlPath) unlinked.delete(target);
    });
  }
  return { articles: posts.length, never, unlinked: [...unlinked] };
}

if (process.argv[1] === import.meta.filename) {
  const lang = process.argv[2] ?? "en";
  if (process.argv.length > 3 || !DEFAULT_LOCALES.includes(lang)) {
    throw new Error(`Usage: npm run seo:related-coverage -- [${DEFAULT_LOCALES.join("|")}]`);
  }
  const { articles, never, unlinked } = relatedCoverage(path.join(import.meta.dirname, "../src/content"), lang);
  if (!articles) throw new Error(`No published articles for ${lang}`);
  console.log(`${lang}: ${articles} published articles`);
  console.log(`Never recommended: ${never.length} (${(100 * never.length / articles).toFixed(1)}%)`);
  for (const url of never) console.log(url);
  console.log(`Neither recommended nor linked in another article or guide: ${unlinked.length}`);
  for (const url of unlinked) console.log(url);
}
