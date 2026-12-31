import { canonicalTag } from "./tags.mjs";

const normalizedTags = (tags) => new Set((tags ?? []).map((tag) => canonicalTag(tag.toLowerCase())));

/** Count distinct shared subjects only within the pillar's technology scope. */
function pillarOverlap(tags, topics, required) {
  if (required.size && ![...required].some((tag) => tags.has(tag))) return 0;
  let overlap = 0;
  for (const tag of topics) {
    if (tags.has(tag)) overlap++;
  }
  return overlap;
}

export function selectPillarPosts(posts, indexTags, indexRequireAnyTags = []) {
  const topics = normalizedTags(indexTags);
  const required = normalizedTags(indexRequireAnyTags);
  return posts.filter((post) => pillarOverlap(normalizedTags(post.data.tags), topics, required) > 0);
}

/**
 * Rank the supplied published pillars from the article's locale.
 * @template {{data: {title: string, indexTags: string[], indexRequireAnyTags?: string[]}}} T
 * @param {{data: {tags?: string[]}}} post
 * @param {readonly T[]} pillars
 * @returns {T[]}
 */
export function rankTopicGuides(post, pillars, limit = 3) {
  if (!Number.isInteger(limit) || limit <= 0) return [];
  const tags = normalizedTags(post.data.tags);
  return pillars
    .map((pillar) => ({
      pillar,
      overlap: pillarOverlap(tags,
        normalizedTags(pillar.data.indexTags), normalizedTags(pillar.data.indexRequireAnyTags)),
    }))
    .filter(({ overlap }) => overlap > 0)
    .sort((a, b) => b.overlap - a.overlap || a.pillar.data.title.localeCompare(b.pillar.data.title))
    .slice(0, limit)
    .map(({ pillar }) => pillar);
}
