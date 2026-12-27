/**
 * RSS readers can render an item's description as HTML after decoding the XML.
 * Escape the author's plain text once for HTML. @astrojs/rss handles the XML.
 * XML-only readers will see entity names such as List&lt;T&gt;.
 */
export function rssDescription(text) {
  const summary = text ?? "";
  // Only a possible markup or character reference opener needs HTML escaping.
  // Keep comparisons like “x < 5 && y > 0” readable even in XML-only clients.
  if (!/<[a-z!?/]|&[#a-z]/i.test(summary)) return summary;
  return summary.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
