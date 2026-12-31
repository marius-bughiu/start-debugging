// Only skip section jumps within this article. Never search past an unknown
// entry or a different site, even when the referrer looks local.
function previousPage(navigation, location, base) {
  const current = navigation.currentEntry;
  if (!navigation.canGoBack || !current) return;
  const entries = navigation.entries();
  if (entries[current.index] !== current) return;

  for (let i = current.index - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry?.url || !entry.key) return;
    const url = new URL(entry.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    if (url.origin !== location.origin || url.username || url.password) return;
    // A root-relative href starting with // would change the host.
    if (!url.pathname.startsWith(base) || url.pathname.startsWith("//")) return;
    if (entry.sameDocument && url.pathname === location.pathname && url.search === location.search) continue;
    return { key: entry.key, href: url.href.slice(url.origin.length) };
  }
}

export function enableArticleBack(link) {
  const view = link.ownerDocument.defaultView;
  const navigation = view.navigation;
  if (typeof navigation?.entries !== "function" || typeof navigation.traverseTo !== "function" ||
      typeof navigation.addEventListener !== "function") return;

  const home = link.getAttribute("href");
  const homeLabel = link.textContent;
  function refresh() {
    let page;
    try {
      page = previousPage(navigation, view.location, link.dataset.base);
    } catch {
      // An unavailable entry or unreadable URL leaves the ordinary Home link.
    }
    link.setAttribute("href", page?.href ?? home);
    link.textContent = page ? link.dataset.articleBack : homeLabel;
    return page;
  }

  refresh();
  view.addEventListener("pageshow", refresh);
  navigation.addEventListener("currententrychange", refresh);
  link.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;
    const page = refresh();
    if (!page) return;

    // Target the verified entry itself so the browser restores its scroll
    // position. Modified clicks still use the full URL on the anchor.
    try {
      const { committed } = navigation.traverseTo(page.key);
      committed.catch(refresh);
      event.preventDefault();
    } catch {
      // Let the browser follow the verified href if traversal cannot start.
    }
  });
}
