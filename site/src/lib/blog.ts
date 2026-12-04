import { getCollection, type CollectionEntry } from "astro:content";
import { createRelatedPostRanker } from "./related-posts.mjs";
import { selectPillarPosts } from "./pillar-posts.mjs";

export type BlogPost = CollectionEntry<"blog">;
export type Pillar = CollectionEntry<"pillars">;

export const LOCALES = ["en", "es", "pt-br", "de", "ru", "ja"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_HREFLANG: Record<Locale, string> = {
  en: "en",
  es: "es",
  "pt-br": "pt-BR",
  de: "de",
  ru: "ru",
  ja: "ja",
};

export const LOCALE_OG: Record<Locale, string> = {
  en: "en_US",
  es: "es_ES",
  "pt-br": "pt_BR",
  de: "de_DE",
  ru: "ru_RU",
  ja: "ja_JP",
};

// Native-language labels for the UI language switcher. Respects how each
// community writes its own language name.
export const LOCALE_NATIVE_NAME: Record<Locale, string> = {
  en: "English",
  es: "Español",
  "pt-br": "Português (BR)",
  de: "Deutsch",
  ru: "Русский",
  ja: "日本語",
};

// Short code label used in the collapsed switcher button.
export const LOCALE_SHORT_CODE: Record<Locale, string> = {
  en: "EN",
  es: "ES",
  "pt-br": "PT-BR",
  de: "DE",
  ru: "RU",
  ja: "JA",
};

const LOCALE_SET: ReadonlySet<Locale> = new Set(LOCALES);

export function isLocale(s: string | undefined): s is Locale {
  return !!s && LOCALE_SET.has(s as Locale);
}

export function langOf(entry: BlogPost | Pillar): Locale {
  return (entry.data.lang ?? DEFAULT_LOCALE) as Locale;
}

/**
 * Canonical base slug regardless of language. For an English entry this is
 * the full collection slug. For a translation it strips the leading
 * `{lang}/` segment so `translationOf` comparisons align.
 */
export function baseSlugOf(entry: BlogPost | Pillar): string {
  const lang = langOf(entry);
  if (lang === "en") return entry.slug;
  const prefix = `${lang}/`;
  return entry.slug.startsWith(prefix) ? entry.slug.slice(prefix.length) : entry.slug;
}

/** URL path for a post, honoring its language. */
export function urlPathForPost(post: BlogPost): string {
  const lang = langOf(post);
  const base = baseSlugOf(post);
  return lang === "en" ? `/${base}/` : `/${lang}/${base}/`;
}

const REPO_EDIT_BASE =
  "https://github.com/marius-bughiu/start-debugging/edit/main/site/src/content/blog";

/** GitHub web-editor URL for the markdown source of `post`. */
export function editUrlForPost(post: BlogPost): string {
  return `${REPO_EDIT_BASE}/${post.slug}.md`;
}

/** URL path for a pillar, honoring its language. */
export function urlPathForPillar(pillar: Pillar): string {
  const lang = langOf(pillar);
  const base = baseSlugOf(pillar);
  return lang === "en" ? `/pillars/${base}/` : `/${lang}/pillars/${base}/`;
}

// ----- Per-build collection cache -----
//
// Astro 5 serves `type: "content"` collections from the content-layer store,
// and every getCollection() call copies every entry of the collection,
// uncached. Each post page asked for the whole blog collection twice
// (translations, prev/next), so a full build copied ~11,600 entries for each
// of ~5,800 post pages; that was most of the ~22-minute page render.
//
// Builds share one content snapshot, so a build loads each collection once.
// Dev reads fresh so frontmatter edits show up without a restart, as
// getRelatedPosts below already does. Entries are shared between pages:
// never write to `entry.data`.
//
// Entries are sorted by id because the store's order varies from build to
// build, and the date sort below keeps that order for posts published on the
// same day, so prev/next links could change between deploys.
function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const blogCache: { all?: Promise<BlogPost[]> } = {};
const pillarCache: { all?: Promise<Pillar[]> } = {};

function allBlogEntries(): Promise<BlogPost[]> {
  const load = () => getCollection("blog").then((list) => list.sort(byId));
  if (import.meta.env.DEV) return load();
  return (blogCache.all ??= load());
}

function allPillarEntries(): Promise<Pillar[]> {
  const load = () => getCollection("pillars").then((list) => list.sort(byId));
  if (import.meta.env.DEV) return load();
  return (pillarCache.all ??= load());
}

function memoByLocale<T>(compute: (lang: Locale) => Promise<T>): (lang: Locale) => Promise<T> {
  const cache = new Map<Locale, Promise<T>>();
  return (lang) => {
    if (import.meta.env.DEV) return compute(lang);
    let value = cache.get(lang);
    if (!value) {
      value = compute(lang);
      cache.set(lang, value);
    }
    return value;
  };
}

const publishedPostsByLocale = memoByLocale(async (lang) =>
  (await allBlogEntries())
    .filter((p) => !p.data.draft && langOf(p) === lang)
    .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf()),
);

export async function getPublishedBlogPosts(
  lang: Locale = DEFAULT_LOCALE,
): Promise<BlogPost[]> {
  // A copy: callers may sort or splice their list without touching the cache.
  return (await publishedPostsByLocale(lang)).slice();
}

/** base slug -> locale -> published entry, for hreflang alternates. */
function translationIndex<T extends BlogPost | Pillar>(entries: T[]): Map<string, Map<Locale, T>> {
  const index = new Map<string, Map<Locale, T>>();
  for (const entry of entries) {
    if (entry.data.draft) continue;
    const base = baseSlugOf(entry);
    let byLocale = index.get(base);
    if (!byLocale) index.set(base, (byLocale = new Map()));
    byLocale.set(langOf(entry), entry);
  }
  return index;
}

const translationCache: {
  blog?: Promise<Map<string, Map<Locale, BlogPost>>>;
  pillars?: Promise<Map<string, Map<Locale, Pillar>>>;
} = {};

function blogTranslationIndex(): Promise<Map<string, Map<Locale, BlogPost>>> {
  const load = () => allBlogEntries().then(translationIndex);
  if (import.meta.env.DEV) return load();
  return (translationCache.blog ??= load());
}

function pillarTranslationIndex(): Promise<Map<string, Map<Locale, Pillar>>> {
  const load = () => allPillarEntries().then(translationIndex);
  if (import.meta.env.DEV) return load();
  return (translationCache.pillars ??= load());
}

// Rough reading time in whole minutes. English / Latin / Cyrillic posts use a
// ~220 wpm whitespace-split baseline. Japanese uses a character-based count
// (~500 chars/min) since Japanese has no inter-word whitespace.
const WORDS_PER_MINUTE = 220;
const JA_CHARS_PER_MINUTE = 500;

export function estimateReadingTimeMinutes(
  body: string | undefined,
  lang: Locale = DEFAULT_LOCALE,
): number {
  if (!body) return 1;
  const stripped = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ");
  if (lang === "ja") {
    const chars = stripped.replace(/\s+/g, "").length;
    return Math.max(1, Math.ceil(chars / JA_CHARS_PER_MINUTE));
  }
  const words = stripped.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

/**
 * Site-relative path where a post's generated OG image lives.
 * Matches the layout emitted by scripts/generate-og-images.mjs, which renders
 * English posts only, so a translation uses its English original's image.
 */
export function ogImagePathForPost(post: BlogPost): string {
  const m = baseSlugOf(post).match(/^(\d{4})\/(\d{2})\/([^/]+)$/);
  if (!m) return "/og/default.png";
  return `/og/${m[1]}/${m[2]}/${m[3]}.png`;
}

/**
 * Find the chronologically newer and older published post relative to `post`,
 * filtered to the same language. Returns `{ prev, next }`.
 */
export async function getAdjacentPosts(
  post: BlogPost,
): Promise<{ prev: BlogPost | undefined; next: BlogPost | undefined }> {
  const posts = await publishedPostsByLocale(langOf(post));
  const idx = posts.findIndex((p) => p.slug === post.slug);
  if (idx === -1) return { prev: undefined, next: undefined };
  return {
    next: idx > 0 ? posts[idx - 1] : undefined,
    prev: idx < posts.length - 1 ? posts[idx + 1] : undefined,
  };
}

const relatedPostRankers = new Map<Locale, Promise<(post: BlogPost, limit?: number) => BlogPost[]>>();

/**
 * Recommend published articles in the same language using subject relevance,
 * optional curated choices and a small framework-version preference.
 */
export async function getRelatedPosts(
  post: BlogPost,
  limit = 4,
): Promise<BlogPost[]> {
  const lang = langOf(post);
  // Builds share a content snapshot. Dev requests rebuild the small index so
  // changing frontmatter never leaves stale suggestions in the preview.
  if (import.meta.env.DEV) {
    return createRelatedPostRanker(await getPublishedBlogPosts(lang))(post, limit);
  }
  if (!relatedPostRankers.has(lang)) {
    relatedPostRankers.set(lang, getPublishedBlogPosts(lang).then(createRelatedPostRanker));
  }
  return (await relatedPostRankers.get(lang)!)(post, limit);
}

/** Posts matching a pillar's subject and optional technology scope, newest-first. */
export async function getPillarPosts(
  indexTags: string[],
  lang: Locale = DEFAULT_LOCALE,
  indexRequireAnyTags: string[] = [],
): Promise<BlogPost[]> {
  const posts = await getPublishedBlogPosts(lang);
  return selectPillarPosts(posts, indexTags, indexRequireAnyTags);
}

export async function getPublishedPillars(
  lang: Locale = DEFAULT_LOCALE,
): Promise<Pillar[]> {
  return (await allPillarEntries())
    .filter((p) => !p.data.draft && langOf(p) === lang)
    .sort((a, b) => a.data.title.localeCompare(b.data.title));
}

/**
 * For a given post (any language), return a map of locale -> translation.
 * Includes the source post itself. Used to emit hreflang alternates.
 */
export async function getTranslations(
  post: BlogPost,
): Promise<Map<Locale, BlogPost>> {
  const index = await blogTranslationIndex();
  // A copy: callers may add to or delete from their map.
  return new Map(index.get(baseSlugOf(post)));
}

/**
 * Build a complete locale -> URL map for a page that exists in every locale
 * (homepage, pillars index, archive index if mirrored, etc.). Takes a builder
 * function that returns the path for a given locale so each caller can encode
 * its own URL shape.
 */
export function buildLocaleUrlMap(
  siteOrigin: string,
  pathForLocale: (lang: Locale) => string,
): Partial<Record<Locale, string>> {
  const out: Partial<Record<Locale, string>> = {};
  for (const lang of LOCALES) {
    out[lang] = siteOrigin + pathForLocale(lang);
  }
  return out;
}

/** Same as `getTranslations` but for pillars. */
export async function getPillarTranslations(
  pillar: Pillar,
): Promise<Map<Locale, Pillar>> {
  const index = await pillarTranslationIndex();
  return new Map(index.get(baseSlugOf(pillar)));
}
