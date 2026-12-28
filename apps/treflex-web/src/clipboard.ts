/** With `html`, it reports a copy only when the HTML flavour was written too. */
function copyBySelection(text: string, html?: string): boolean {
  const previous = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  let wroteHtml = false;
  const onCopy = (event: ClipboardEvent) => {
    if (html === undefined || event.clipboardData === null) return;
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/html", html);
    event.preventDefault();
    wroteHtml = true;
  };
  area.addEventListener("copy", onCopy);
  // A modal <dialog> makes the rest of the page inert, where a selection can't be made.
  (previous?.closest("dialog") ?? document.body).append(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } finally {
    area.remove();
    if (previous instanceof HTMLElement) previous.focus();
  }
  return copied && (html === undefined || wroteHtml);
}

// navigator.clipboard is undefined on plain HTTP, which is how a tailnet browser reaches a server.
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyBySelection(text);
  }
}

// Follows handleCopy in apps/web/src/components/chat/MarkdownFileLink.tsx.
/** Copies text still being looked up. Call it straight from a click. */
export async function copyPendingText(text: Promise<string>): Promise<boolean> {
  if (canCopyPng()) {
    // Safari refuses a write that starts after an await, so it's handed the promise.
    const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
    void blob.catch(() => undefined);
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return true;
    } catch {
      // Falls through to the copy that needs no promise.
    }
  }
  return copyText(await text);
}

/** False on plain HTTP, where there's no way to copy an image. */
export const canCopyPng = (): boolean =>
  typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";

// Follows writePngToClipboard in apps/web/src/hooks/useCopyToClipboard.ts.
/** Copies the image `draw` makes. Call it straight from a click. */
export async function copyPng(draw: () => Promise<Blob>): Promise<boolean> {
  try {
    const image = draw();
    // A clipboard that refuses before reading the image leaves its failure unhandled.
    void image.catch(() => undefined);
    // Safari refuses a write that starts after an await, so it's handed the promise.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
    return true;
  } catch (cause) {
    console.error("Could not copy the image.", cause);
    return false;
  }
}

// Follows writeTextToClipboard's extra flavours and requireHtml in apps/web/src/hooks/useCopyToClipboard.ts.
/** Copies `text` with an HTML flavour, so rich paste targets get the markup rendered. */
export async function copyHtml(text: string, html: string): Promise<boolean> {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      }),
    ]);
    return true;
  } catch {
    return copyBySelection(text, html);
  }
}
