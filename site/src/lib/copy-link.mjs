export function enableCopyLink(button) {
  const view = button.ownerDocument.defaultView;
  const { copyUrl, copiedLabel, copyFailedLabel } = button.dataset;
  if (!copyUrl) return; // Never fall back to a preview URL with a query or fragment.

  const original = button.textContent;
  let latest = 0;
  let resetTimer;

  button.addEventListener("click", async () => {
    const attempt = ++latest;
    view.clearTimeout(resetTimer);
    button.textContent = original;

    let feedback;
    try {
      await view.navigator.clipboard.writeText(copyUrl);
      feedback = copiedLabel;
    } catch {
      feedback = copyFailedLabel;
    }

    // Clipboard writes can settle in a different order than the clicks.
    if (attempt !== latest) return;
    button.textContent = feedback;
    resetTimer = view.setTimeout(() => {
      button.textContent = original;
    }, 1500);
  });
}
