import { DEFAULT_LOCALE, getPublishedBlogPosts, LOCALES, type Locale } from "./blog";
import { tagPages } from "./tags.mjs";

async function buildTagPaths() {
  const english = [];
  const localized = [];
  const site = import.meta.env.SITE ?? "https://startdebugging.net";
  const base = import.meta.env.BASE_URL;

  // Share one URL map per canonical slug (including its page number). Both
  // routes see the completed maps once all locales have been enumerated.
  const bySlug = new Map<string, Partial<Record<Locale, string>>>();
  for (const lang of LOCALES) {
    const prefix = lang === DEFAULT_LOCALE ? base : `${base}${lang}/`;
    const pages = tagPages(await getPublishedBlogPosts(lang), 10, lang);
    for (const { slug, ...page } of pages) {
      let translations = bySlug.get(slug);
      if (!page.redirect) {
        if (!translations) bySlug.set(slug, (translations = {}));
        translations[lang] = new URL(`${prefix}tag/${slug}/`, site).href;
      }

      const props = { ...page, lang, translations };
      if (lang === DEFAULT_LOCALE) english.push({ params: { slug }, props });
      else localized.push({ params: { lang, slug }, props });
    }
  }
  return { english, localized };
}

// Share the build snapshot between the two templates. Dev must see edits.
let paths: ReturnType<typeof buildTagPaths> | undefined;
export function getTagPaths() {
  if (import.meta.env.DEV) return buildTagPaths();
  return (paths ??= buildTagPaths());
}
