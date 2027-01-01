// Consume just our pointer, preserving Search and any other entry state.
function takePath(view, key, source) {
  try {
    const state = view.history.state;
    const saved = state?.[key];
    if (typeof saved?.path !== "string" || typeof saved.wasNull !== "boolean") return;
    const rest = { ...state };
    delete rest[key];
    view.history.replaceState(saved.wasNull && !Object.keys(rest).length ? null : rest, "");
    if (!source || saved.source === source) return saved.path;
  } catch {
    // History may be unavailable.
  }
}

export function enableArchiveFocus(view) {
  enableListingFocus(view, {
    key: "sdArchive", selector: ".archive-list a.archive-link[href]",
    home: new URL("../", view.location.href).pathname,
  });
}

export function enableTagFocus(view) {
  const home = view.document.querySelector("[data-tag-home]")?.dataset.tagHome;
  if (!home) return;
  // The same article can appear under multiple tags or move between pages.
  enableListingFocus(view, {
    key: "sdTag", selector: "[data-tag-home] a.post-card-title-link[href]",
    home, source: view.location.pathname,
  });
}

function enableListingFocus(view, { key, selector, home, source = null }) {
  const { document, location } = view;
  let departure;

  // Keyboard activation generates a zero-detail click. Let the browser follow
  // the link and give later listeners a chance to cancel it before pagehide.
  document.addEventListener("click", event => {
    departure = undefined;
    if (event.defaultPrevented || event.detail !== 0 || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.(selector);
    if (!link || link !== document.activeElement || link.hasAttribute("download")) return;
    const target = link.target || document.querySelector("base[target]")?.target;
    if (target && target.toLowerCase() !== "_self") return;
    // Only a clean article path within this deployment and locale can be saved.
    if (link.href !== location.origin + link.pathname || !link.pathname.startsWith(home) ||
        !/^\d{4}\/\d{2}\//.test(link.pathname.slice(home.length))) return;
    departure = { link, event };
  });

  view.navigation?.addEventListener?.("navigate", event => {
    if (!departure) return;
    if (event.destination.url !== departure.link.href || (departure.event && !event.userInitiated)) {
      departure = undefined;
    }
  });

  view.addEventListener("pagehide", event => {
    // Replacing state during a cached Forward traversal can evict the page.
    // On the initial click keep a pointer in case the cache is later discarded.
    if (event.persisted && !departure?.event) return;
    const leaving = departure;
    departure = undefined;
    if (!leaving || leaving.event?.defaultPrevented || leaving.link !== document.activeElement) return;
    try {
      const state = view.history.state;
      if (state !== null && (Object.getPrototypeOf(state) !== Object.prototype || key in state)) return;
      const saved = { path: leaving.link.pathname, wasNull: state === null };
      if (source) saved.source = source;
      view.history.replaceState({ ...state, [key]: saved }, "");
    } catch {
      // Keep native navigation and scroll restoration independent of history writes.
    }
  });

  // Cached documents keep their live focus. Forward to the same story followed
  // by Back has no second click, so remember the link while it still has focus.
  view.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    const path = takePath(view, key, source);
    const link = document.activeElement;
    if (link?.matches(selector) && link.pathname === path) departure = { link };
  });

  const path = takePath(view, key, source);
  if (!path || (view.navigation?.activation?.navigationType !== "traverse" &&
      view.performance.getEntriesByType?.("navigation")[0]?.type !== "back_forward")) return;
  const link = Array.from(document.querySelectorAll(selector))
    .find(a => a.href === location.origin + path);
  // Check layout before the browser resolves the fragment and scroll anchor.
  if (!link?.getClientRects().length) return;

  let interrupted = false;
  for (const type of ["keydown", "pointerdown", "wheel", "hashchange", "pagehide"]) {
    view.addEventListener(type, () => { interrupted = true; }, { once: true, passive: true });
  }
  view.addEventListener("pageshow", event => {
    if (event.persisted) return;
    // Wait until scroll restoration has finished, even with preventScroll.
    view.setTimeout(() => {
      if (interrupted || document.activeElement !== document.body || !link.isConnected ||
          link.href !== location.origin + path) return;
      link.focus({ preventScroll: true });
      departure = { link };
    }, 0);
  }, { once: true });
}
