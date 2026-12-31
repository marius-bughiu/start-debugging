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
  const target = overlay.querySelector('#pagefind-search');
  let loading = false;
  let input;
  let composing = false;
  let failedBefore = false;

  // A real, form-free field lets the browser handle early edits, paste and IME.
  const draft = document.createElement('input');
  draft.type = 'search';
  draft.className = 'search-overlay-input';
  draft.autocomplete = 'off';
  draft.spellcheck = false;
  draft.setAttribute('aria-labelledby', overlay.getAttribute('aria-labelledby'));
  draft.addEventListener('compositionstart', () => { composing = true; });
  draft.addEventListener('compositionend', () => {
    composing = false;
    // Some browsers commit the final edit after compositionend.
    window.setTimeout(finishLoading, 0);
  });

  function finishLoading() {
    if (loading || composing || !draft.isConnected) return;
    const focused = document.activeElement === draft;
    draft.remove();
    target.hidden = false;
    recovery.hidden = !!input;
    if (focused) (input || retry).focus();
    if (input && draft.value) {
      input.value = draft.value;
      input.setSelectionRange(draft.selectionStart, draft.selectionEnd, draft.selectionDirection);
      draft.value = '';
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    }
  }

  function loadAsset(node) {
    return new Promise(function (resolve, reject) {
      node.onload = resolve;
      node.onerror = reject;
      document.head.appendChild(node);
    });
  }

  async function openOverlay() {
    overlay.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    target.hidden = !input;
    if (!input) {
      target.before(draft);
      draft.focus();
      // A rapid close and reopen can share the same in-flight request.
      if (loading) return;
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
        input = target.querySelector('input');
        if (!input) throw new Error('Missing Pagefind input');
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
      } finally {
        window.clearTimeout(deadline);
        loading = false;
        finishLoading();
      }
    } else {
      input.focus();
    }
  }

  function hideOverlay() {
    overlay.hidden = true;
    document.documentElement.style.overflow = '';
    // A retry can reuse a draft. A new interaction must not inherit it.
    draft.remove();
    draft.value = '';
    composing = false;
  }
  function closeOverlay() {
    hideOverlay();
    opener.focus();
  }

  target.addEventListener('click', event => {
    if (overlay.hidden || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href]');
    if (!link?.hash || link.hasAttribute('download')) return;
    const linkTarget = link.target || document.querySelector('base[target]')?.target;
    if (linkTarget && linkTarget.toLowerCase() !== '_self') return;

    // Let the anchor handle scrolling and history, including repeat visits to
    // the same fragment (no hashchange). Check the browser's resolved target
    // after the click, in case another listener cancelled navigation.
    const href = link.href;
    window.requestAnimationFrame(() => {
      if (event.defaultPrevented || overlay.hidden || window.location.href !== href) return;
      const section = document.querySelector(':target');
      if (!section || overlay.contains(section)) return;
      hideOverlay();
      if (section.tabIndex < 0 && !section.hasAttribute('tabindex')) {
        section.tabIndex = -1;
        section.addEventListener('blur', () => section.removeAttribute('tabindex'), { once: true });
      }
      section.focus({ preventScroll: true });
    });
  });

  opener.addEventListener('click', openOverlay);
  retry.addEventListener('click', openOverlay);
  reload.addEventListener('click', () => window.location.reload());
  closers.forEach(function (c) { c.addEventListener('click', closeOverlay); });
  document.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape' && !overlay.hidden) closeOverlay();
    if (e.key === 'Tab' && !overlay.hidden) {
      const focusable = Array.from(overlay.querySelectorAll('a[href],button,input,select,textarea,[tabindex="0"]'))
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
          el.getClientRects().length > 0 && window.getComputedStyle(el).visibility === 'visible');
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      // Clicking text or removing a result can leave focus on the document.
      if (!focusable.includes(document.activeElement) ||
          document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    }
    if (
      e.key === '/' &&
      overlay.hidden &&
      !e.defaultPrevented && !e.repeat &&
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
