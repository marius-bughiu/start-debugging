// Loaded once as a browser module on every page with the shared layout.
const overlay = document.querySelector('[data-search-overlay]');
const opener = document.querySelector('[data-search-open]');
const closers = overlay.querySelectorAll('[data-search-close]');
const status = overlay.querySelector('#search-status');
const recovery = overlay.querySelector('[data-search-recovery]');
const retry = overlay.querySelector('[data-search-retry]');
const closeButton = overlay.querySelector('button[data-search-close]');
const target = overlay.querySelector('#pagefind-search');
let loading = false;
let ready = false;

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
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = overlay.dataset.pagefind + 'pagefind-ui.css';
    const script = document.createElement('script');
    script.src = overlay.dataset.pagefind + 'pagefind-ui.js';
    let deadline;
    try {
      // Only the winning attempt can mount a UI, even if an old request finishes late.
      await Promise.race([
        Promise.all([loadAsset(css), loadAsset(script)]),
        new Promise((_, reject) => { deadline = window.setTimeout(reject, 12_000); }),
      ]);
      new window.PagefindUI({
        element: '#pagefind-search',
        showSubResults: true,
        showImages: false,
        resetStyles: false,
      });
      ready = true;
      status.textContent = '';
    } catch {
      css.remove();
      script.remove();
      target.replaceChildren();
      recovery.hidden = false;
      status.textContent = status.dataset.error;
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
    !document.activeElement?.isContentEditable &&
    !/^(input|textarea|select)$/i.test(document.activeElement && document.activeElement.tagName || '')
  ) {
    e.preventDefault();
    openOverlay();
  }
});
