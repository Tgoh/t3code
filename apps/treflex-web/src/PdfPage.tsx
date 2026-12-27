import { type PDFDocumentProxy, type PDFPageProxy, TextLayer } from "pdfjs-dist";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";

import { pdfFindMatchRuns } from "./pdfLayout";

// Follows PdfPage in apps/web/src/components/files/PdfViewer.tsx.

const RESIZE_SETTLE_MS = 150;
const MAX_CANVAS_PIXELS = 8 * 1024 * 1024;

/** `Box` is left, top, width and height, as fractions of the page. */
type IPdfLink = { Box: readonly [number, number, number, number] } & (
  | { Url: string }
  | { Page: number }
);

/** The page index a link annotation's destination, named or explicit, points at. */
async function linkedPage(pdf: PDFDocumentProxy, dest: unknown): Promise<number | null> {
  const explicit: unknown = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
  if (!Array.isArray(explicit)) return null;
  const [ref] = explicit as unknown[];
  if (Number.isInteger(ref)) return ref as number;
  if (typeof ref !== "object" || ref === null) return null;
  return pdf.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
}

async function pageLinks(
  pdf: PDFDocumentProxy,
  page: PDFPageProxy,
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
): Promise<IPdfLink[]> {
  const links: IPdfLink[] = [];
  for (const annotation of await page.getAnnotations({ intent: "display" })) {
    if (annotation.subtype !== "Link") continue;
    const [x1, y1] = viewport.convertToViewportPoint(annotation.rect[0], annotation.rect[1]);
    const [x2, y2] = viewport.convertToViewportPoint(annotation.rect[2], annotation.rect[3]);
    const Box = [
      Math.min(x1, x2) / viewport.width,
      Math.min(y1, y2) / viewport.height,
      Math.abs(x2 - x1) / viewport.width,
      Math.abs(y2 - y1) / viewport.height,
    ] as const;
    if (typeof annotation.url === "string" && /^https?:\/\//i.test(annotation.url)) {
      links.push({ Box, Url: annotation.url });
      continue;
    }
    const target = await linkedPage(pdf, annotation.dest).catch(() => null);
    if (target !== null && target >= 0 && target < pdf.numPages) links.push({ Box, Page: target });
  }
  return links;
}

/** One page's canvas, selectable text and links, filling its parent. */
export function PdfPage(props: {
  pdf: PDFDocumentProxy;
  index: number;
  width: number;
  query: string;
  onSize: (index: number, ratio: number) => void;
  onError: (message: string) => void;
  onPageLink: (index: number) => void;
}) {
  const { pdf, index } = untrack(() => ({ pdf: props.pdf, index: props.index }));
  const [links, setLinks] = createSignal<readonly IPdfLink[]>([]);
  let canvas!: HTMLCanvasElement;
  let text!: HTMLDivElement;
  let painted = false;

  createEffect(
    () => props.width,
    (width) => {
      let cancelled = false;
      let paint: ReturnType<PDFPageProxy["render"]> | undefined;
      let layer: TextLayer | undefined;
      let page: PDFPageProxy | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const draw = async () => {
        // A drag changes the width every frame. CSS scales the painted page until it settles.
        if (painted)
          await new Promise((resolve) => (timer = setTimeout(resolve, RESIZE_SETTLE_MS)));
        const loaded = await pdf.getPage(index + 1);
        page = loaded;
        if (cancelled) {
          loaded.cleanup();
          return;
        }
        const natural = loaded.getViewport({ scale: 1 });
        props.onSize(index, natural.height / natural.width);
        const viewport = loaded.getViewport({ scale: width / natural.width });
        const ratio = Math.min(
          2,
          window.devicePixelRatio || 1,
          Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)),
        );
        // Resizing a canvas blanks it, so the page paints off screen and replaces the old one whole.
        const buffer = document.createElement("canvas");
        buffer.width = Math.ceil(viewport.width * ratio);
        buffer.height = Math.ceil(viewport.height * ratio);
        paint = loaded.render({
          canvas: buffer,
          viewport,
          transform: [ratio, 0, 0, ratio, 0, 0],
          background: "white",
        });
        text.replaceChildren();
        text.style.setProperty("--total-scale-factor", String(viewport.scale));
        layer = new TextLayer({
          container: text,
          viewport,
          textContentSource: loaded.streamTextContent(),
        });
        const shown = paint.promise.then(() => {
          if (cancelled) return;
          canvas.width = buffer.width;
          canvas.height = buffer.height;
          canvas.getContext("2d", { alpha: false })?.drawImage(buffer, 0, 0);
          buffer.width = 0;
          painted = true;
        });
        // A page whose annotations can't be read still shows, without links.
        const linked = pageLinks(pdf, loaded, viewport).then(
          (found) => {
            if (!cancelled) setLinks(found);
          },
          () => undefined,
        );
        await Promise.all([shown, layer.render(), linked]);
      };
      draw().catch((cause: unknown) => {
        if (cancelled) return;
        props.onError(
          cause instanceof Error && cause.message !== ""
            ? cause.message
            : "This PDF page could not render.",
        );
      });
      return () => {
        cancelled = true;
        clearTimeout(timer);
        paint?.cancel();
        layer?.cancel();
        void Promise.allSettled([paint?.promise]).then(() => page?.cleanup());
      };
    },
  );

  createEffect(
    () => props.query,
    (query) => {
      if (query.trim() === "") {
        for (const hit of text.querySelectorAll(".pdf-find-match"))
          hit.classList.remove("pdf-find-match");
        return;
      }
      const mark = () => {
        const runs = Array.from(text.querySelectorAll('span[role="presentation"], br'));
        const hits = pdfFindMatchRuns(
          runs.map((run) => (run.tagName === "BR" ? "\n" : (run.textContent ?? ""))),
          query,
        );
        runs.forEach((run, at) => run.classList.toggle("pdf-find-match", hits[at]));
      };
      mark();
      // The text layer fills in after the page paints, and again at each new width.
      const observer = new MutationObserver(mark);
      observer.observe(text, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
  );

  const boxStyle = ({ Box: [left, top, width, height] }: IPdfLink) => ({
    left: `${left * 100}%`,
    top: `${top * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`,
  });
  return (
    <>
      <canvas ref={canvas} aria-label={`Page ${index + 1}`} class="block h-full w-full" />
      <div ref={text} data-pdf-text-layer />
      <Show when={links().length > 0}>
        <div class="pointer-events-none absolute inset-0">
          <For each={links()}>
            {(link) =>
              "Url" in link ? (
                <a
                  href={link.Url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={link.Url}
                  class="pointer-events-auto absolute"
                  style={boxStyle(link)}
                />
              ) : (
                <a
                  href={`#page=${link.Page + 1}`}
                  aria-label={`Page ${link.Page + 1}`}
                  class="pointer-events-auto absolute"
                  style={boxStyle(link)}
                  onClick={(event) => {
                    event.preventDefault();
                    props.onPageLink(link.Page);
                  }}
                  onAuxClick={(event) => {
                    // A middle click skips onClick, and would open #page=N as a new app tab.
                    if (event.button === 1) event.preventDefault();
                  }}
                />
              )
            }
          </For>
        </div>
      </Show>
    </>
  );
}
