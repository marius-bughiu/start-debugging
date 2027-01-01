function codeText(code) {
  // Shiki's spans already contain the exact whitespace. Only hand-authored
  // blocks with line breaks or controls need a detached copy for cleanup.
  const omit = 'button, input, select, textarea, script, style, [role="button"], ' +
    '[hidden], [aria-hidden="true"], [data-pagefind-ignore]';
  if (!code.querySelector(`br, ${omit}`)) return code.textContent;
  const copy = code.cloneNode(true);
  copy.querySelectorAll(omit).forEach(node => node.remove());
  copy.querySelectorAll("br").forEach(br => br.replaceWith("\n"));
  return copy.textContent;
}

function addControl(pre, code, { copyCode, copied, copyFailed }) {
  const document = pre.ownerDocument;
  const view = document.defaultView;
  const block = document.createElement("div");
  const row = document.createElement("div");
  row.className = "code-copy";
  row.setAttribute("data-pagefind-ignore", "");
  row.dataset.copied = copied;
  row.dataset.copyFailed = copyFailed;
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pill";
  button.textContent = copyCode;
  row.append(status, button);
  pre.before(block);
  block.append(row, pre);

  let latest = 0;
  let resetTimer;
  button.addEventListener("click", async () => {
    const attempt = ++latest;
    view.clearTimeout(resetTimer);
    status.textContent = "";
    let feedback;
    try {
      await view.navigator.clipboard.writeText(codeText(code));
      feedback = copied;
    } catch {
      feedback = copyFailed;
    }
    if (attempt !== latest) return;
    status.textContent = feedback;
    resetTimer = view.setTimeout(() => { status.textContent = ""; }, 1500);
  });
}

export function enableCopyCode(document) {
  const config = document.querySelector("article.prose > script[data-copy-code]");
  if (!config) return;
  try {
    if (typeof document.defaultView.navigator.clipboard?.writeText !== "function") return;
  } catch {
    return; // Browser policy can block access to the API itself.
  }

  const article = config.parentElement;
  for (const pre of article.querySelectorAll("pre")) {
    if (pre.closest("article") !== article || pre.previousElementSibling?.matches(".code-copy")) continue;
    const codes = pre.querySelectorAll("code");
    const code = codes[0];
    if (codes.length !== 1 || code.parentElement !== pre || code.closest("[data-pagefind-ignore], [hidden], a, button")) continue;
    if (codeText(code).trim()) addControl(pre, code, config.dataset);
  }
}

if (typeof document !== "undefined") enableCopyCode(document);
