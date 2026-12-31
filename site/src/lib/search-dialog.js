export function enableSearch(window, importEngine = url => import(url)) {
  const { document } = window;
  const overlay = document.querySelector('[data-search-overlay]');
  const header = document.querySelector('.header-search');
  const opener = header.querySelector('template').content.querySelector('button');
  const closers = overlay.querySelectorAll('[data-search-close]');
  const status = overlay.querySelector('#search-status');
  const recovery = overlay.querySelector('[data-search-recovery]');
  const retry = overlay.querySelector('[data-search-retry]');
  const reload = overlay.querySelector('[data-search-reload]');
  const closeButton = overlay.querySelector('button[data-search-close]');
  const target = overlay.querySelector('#pagefind-search');
  let loading = false;
  let ready = false;
  let failedBefore = false;

  function loadAsset(node) {
    return new Promise(function (resolve, reject) {
      node.onload = resolve;
      node.onerror = reject;
      document.head.appendChild(node);
    });
  }

  async function loadPagefind() {
    // A rapid close and reopen can share the same in-flight request.
    if (loading) return;
    if (!ready) {
      loading = true;
      recovery.hidden = true;
      status.textContent = status.dataset.loading;
      const path = overlay.dataset.pagefind;
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = path + 'pagefind-ui.css';
      const script = document.createElement('script');
      script.src = path + 'pagefind-ui.js';
      let deadline;
      try {
        // PagefindUI imports this same URL on focus but has no public import
        // error hook. Reuse the browser's module cache and only mount after
        // success. Later index and worker requests are owned by Pagefind.
        const [engine] = await Promise.race([
          Promise.all([importEngine(path + 'pagefind.js'), loadAsset(css), loadAsset(script)]),
          new Promise((_, reject) => { deadline = window.setTimeout(reject, 12_000); }),
        ]);
        if (typeof engine.search !== 'function' || typeof engine.options !== 'function') {
          throw new Error('Invalid Pagefind module');
        }
        new window.PagefindUI({
          element: '#pagefind-search',
          showSubResults: true,
          showImages: false,
          resetStyles: false,
        });
        if (!target.querySelector('input')) throw new Error('Missing Pagefind input');
        ready = true;
        status.textContent = '';
      } catch {
        css.remove();
        script.remove();
        target.replaceChildren();
        // A module that throws during evaluation can stay failed for this
        // document. Keep Retry in place and offer a separate, explicit reload.
        reload.hidden = !failedBefore;
        status.textContent = failedBefore ? status.dataset.reloadHint : status.dataset.error;
        failedBefore = true;
        recovery.hidden = false;
        if (!overlay.hidden) retry.focus();
        return;
      } finally {
        window.clearTimeout(deadline);
        loading = false;
      }
    }
    if (!overlay.hidden) target.querySelector('input')?.focus();
  }

  function openOverlay() {
    overlay.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    closeButton.focus();
    loadPagefind();
  }
  function closeOverlay() {
    overlay.hidden = true;
    document.documentElement.style.overflow = '';
    opener.focus();
  }

  opener.addEventListener('click', openOverlay);
  retry.addEventListener('click', openOverlay);
  reload.addEventListener('click', () => window.location.reload());
  closers.forEach(function (c) { c.addEventListener('click', closeOverlay); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !overlay.hidden) closeOverlay();
    if (e.key === 'Tab' && !overlay.hidden) {
      const focusable = Array.from(overlay.querySelectorAll('a[href],button,input,select,textarea,[tabindex="0"]'))
        .filter((el) => !el.disabled && el.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    }
    if (
      e.key === '/' &&
      overlay.hidden &&
      !e.defaultPrevented && !e.isComposing && !e.repeat &&
      !e.ctrlKey && !e.metaKey && !e.altKey &&
      !document.activeElement?.isContentEditable &&
      !document.activeElement?.matches('input,textarea,select')
    ) {
      e.preventDefault();
      openOverlay();
    }
  });

  // Only expose the button once it works. Keep keyboard focus on this control
  // if the reader tabbed to the archive link while the module was in flight.
  const focused = header.contains(document.activeElement);
  opener.append(...header.querySelector('.header-search-trigger').childNodes);
  header.replaceChildren(opener);
  if (focused) opener.focus({ preventScroll: true });
}
