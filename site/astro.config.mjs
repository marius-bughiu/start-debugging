import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import path from "node:path";
import url from "node:url";
import { rehypeInjectAd } from "./src/lib/rehype-inject-ad.mjs";
import { buildLastmodMap } from "./src/lib/content-paths.mjs";
import { isTagAliasPath } from "./src/lib/tags.mjs";
import rehypeRaw from "rehype-raw";
import { rehypeHeadingTargets } from "./src/lib/rehype-heading-targets.mjs";
import { rehypeHeadingGenerics } from "./src/lib/rehype-heading-generics.mjs";
import { rehypeArticleImages } from "./src/lib/rehype-article-images.mjs";
import { installAstroContentStoreWorkaround } from "./src/lib/astro-content-store.mjs";
import { shikiInheritedColors } from "./src/lib/shiki-inherited-colors.mjs";

await installAstroContentStoreWorkaround();

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const CONTENT_DIR = path.join(__dirname, "src", "content");

// Sitemap lastmod reads every post's frontmatter; a single-page build
// (BUILD_ONLY, see scripts/build-page.mjs) has no use for it.
const LASTMOD_BY_PATH = process.env.BUILD_ONLY
  ? new Map()
  : buildLastmodMap(CONTENT_DIR);

export default defineConfig({
  site: "https://startdebugging.net",
  base: "/",
  output: "static",
  trailingSlash: "always",
  // Locale keys mirror the URL segment used for each non-English locale.
  // English stays at the root (prefixDefaultLocale: false).
  i18n: {
    defaultLocale: "en",
    locales: ["en", "es", "pt-br", "de", "ru", "ja"],
    routing: {
      prefixDefaultLocale: false,
      redirectToDefaultLocale: false,
    },
  },
  integrations: [
    sitemap({
      i18n: {
        defaultLocale: "en",
        locales: {
          en: "en-US",
          es: "es-ES",
          "pt-br": "pt-BR",
          de: "de-DE",
          ru: "ru-RU",
          ja: "ja-JP",
        },
      },
      // /page/1/ is a 301 to /. Astro still emits the redirect HTML in the
      // static build, but it ships with noindex — including it in the sitemap
      // would advertise an unindexable URL.
      filter: (page) => {
        const pathname = new URL(page).pathname;
        return !/\/page\/1\/?$/.test(pathname) && !isTagAliasPath(pathname) && !/^\/examples\/[^/]+\.zip$/.test(pathname);
      },
      serialize(item) {
        try {
          const pathname = new URL(item.url).pathname;
          const iso = LASTMOD_BY_PATH.get(pathname);
          if (iso) item.lastmod = iso;
        } catch {
          // Fall through; entry stays unchanged.
        }
        return item;
      },
    }),
  ],
  markdown: {
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark-default" },
      defaultColor: false,
      transformers: [shikiInheritedColors],
    },
    rehypePlugins: [rehypeRaw, rehypeHeadingTargets, rehypeHeadingGenerics, rehypeArticleImages, rehypeInjectAd],
  },
  ...(process.env.VITE_CACHE_DIR
    ? { vite: { cacheDir: process.env.VITE_CACHE_DIR } }
    : {}),
});
