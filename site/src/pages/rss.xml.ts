import { t } from "../i18n";
import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getPublishedBlogPosts } from "../lib/blog";
import { rssDescription } from "../lib/rss.mjs";

export async function GET(context: APIContext) {
  const posts = await getPublishedBlogPosts();

  return rss({
    title: "Start Debugging",
    description: t("site.tagline"),
    site: context.site!.toString(),
    items: posts.map((post) => ({
      title: post.data.title,
      description: rssDescription(post.data.description),
      pubDate: post.data.pubDate,
      link: `/${post.slug}/`,
    })),
  });
}
