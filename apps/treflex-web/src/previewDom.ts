// Follows useLongLineNotes in apps/web/src/components/diffs/StyledDiffCodeView.tsx.

const SCREEN_READER_MAX_LINE_CHARS = 100_000;

export const LONG_LINE_NOTE =
  "This line is too long for screen readers. Disable line wrapping to read it.";

/**
 * With an assistive app running, Chromium describes every row of a wrapped line before it paints:
 * a one-line file of 3 MB froze the window for 50 s. Such a line leaves a note on its number instead.
 */
export function noteLongLines(
  container: HTMLElement,
  lineKinds: Readonly<Record<string, string>> = {},
): void {
  const pre = container.shadowRoot?.querySelector("pre");
  const wraps = pre?.dataset.overflow === "wrap";
  for (const line of pre?.querySelectorAll<HTMLElement>("[data-line]") ?? []) {
    const tooLong = wraps && (line.textContent?.length ?? 0) > SCREEN_READER_MAX_LINE_CHARS;
    // Rows are reused, so a line that is short again, or no longer wrapped, is given back.
    if (!tooLong && !line.hasAttribute("aria-hidden")) continue;
    if (tooLong) line.setAttribute("aria-hidden", "true");
    else line.removeAttribute("aria-hidden");
    const kind = lineKinds[line.dataset.lineType ?? ""];
    const label = tooLong ? (kind ? `${kind}. ${LONG_LINE_NOTE}` : LONG_LINE_NOTE) : null;
    const number = line.parentElement?.previousElementSibling?.querySelector(
      `[data-line-index="${line.dataset.lineIndex}"]`,
    );
    if (!number || number.getAttribute("aria-label") === label) continue;
    if (label === null) {
      number.removeAttribute("role");
      number.removeAttribute("aria-label");
    } else {
      number.setAttribute("role", "note");
      number.setAttribute("aria-label", label);
    }
  }
}

// Follows cancelDetachedImage in apps/web/src/components/media/cancelDetachedImage.ts and the
// detached players in MediaVideoPlayer.tsx and AudioPreview.tsx.
/** Removing a media element leaves its download running, so a closed preview stops it. */
export function cancelDetachedMedia(element: HTMLImageElement | HTMLMediaElement): void {
  if (element instanceof HTMLImageElement && element.complete) return;
  if (element instanceof HTMLMediaElement) element.pause();
  queueMicrotask(() => {
    if (element.isConnected) return;
    element.removeAttribute("src");
    if (element instanceof HTMLMediaElement) element.load();
  });
}
