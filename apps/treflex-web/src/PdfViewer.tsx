import { readFilePreviewSize } from "@t3tools/client-runtime/file-preview";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { PasswordResponses, type PDFDocumentProxy } from "pdfjs-dist";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import Environment, { keybindings } from "./Environment";
import { SurfaceAction } from "./FileHeader";
import { FilePasswordPrompt } from "./FilePasswordPrompt";
import { createPositionMemory, isSelectAllKey } from "./filePreview";
import { SurfaceFailure, SurfaceLoading } from "./fileSurface";
import { ChevronDown, ChevronUp, Minus, Plus, X } from "./icons";
import { resolveShortcutCommand } from "./keybindings";
import { downloadPdf, openPdf } from "./pdfDocument";
import {
  currentPdfPage,
  foldPdfPageText,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  PDF_PAGE_GAP,
  pdfFindIncludes,
  pdfPageOffsets,
  pdfPageScrollTop,
  pdfPageText,
  pdfPageWidth,
  pdfResizedScrollTop,
  pdfRestoredScrollTop,
  stepPdfZoom,
  visiblePdfPages,
} from "./pdfLayout";
import { PdfPage } from "./PdfPage";
import "./pdfViewer.css";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";

// Follows apps/web/src/components/files/PdfViewer.tsx.

const MAX_PAGES = 2_000;
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_FIND_TEXT = 4 * 1024 * 1024;
const LOAD_TIMEOUT_MS = 30_000;
const FIND_DELAY_MS = 250;
const PINCH_PAUSE_MS = 500;

interface IPdfPosition {
  Page: number;
  /** Pixels past the top of the page, at `Width`. */
  Offset: number;
  /** Null fits the width. */
  Zoom: number | null;
  Left: number;
  Width: number;
  Ratios: readonly number[];
  Revision: string;
}

const positions = createPositionMemory<IPdfPosition>(50);

interface IRequest {
  Src: string;
  Cache: RequestCache;
  /** Skips the size limit. */
  Unlimited: boolean;
}

/** `TooLarge` is the size of a file over the limit, 0 while unknown, else null. */
type IFailure = { Message: string; TooLarge: number | null };

interface IPoint {
  ClientX: number;
  ClientY: number;
  Time: number;
}

/** What stays in place while the page's width changes from `Width`. */
interface IZoomAnchor {
  Page: number;
  Offset: number;
  Width: number;
  Zoom: number | null;
  /** The page point under a pinch, at `Width`. */
  Point: (IPoint & { X: number; Y: number }) | null;
}

const messageOf = (cause: unknown, fallback: string) =>
  cause instanceof Error && cause.message !== "" ? cause.message : fallback;

/** One revision of a PDF, drawn by pdf.js. Remount it for another file or revision. */
export default function PdfViewer(props: {
  src: string;
  revision: string;
  title: string;
  /** The file is on this machine, so its size costs no transfer. */
  local: boolean;
  /** Counts returns of the connection: a document that hadn't loaded by then loads again. */
  reconnects: number;
  positionKey: string;
  /** Signs `src` again. */
  onRenew: () => Promise<void>;
}) {
  const environment = useProvider(Environment);
  const environmentKeybindings = useSelect(keybindings, environment);
  const saved = untrack(() => positions.get(props.positionKey));
  const savedRatios = untrack(() => (saved?.Revision === props.revision ? saved.Ratios : null));

  let unlimited = untrack(() => props.local);
  const [request, setRequest] = createSignal<IRequest>(
    untrack(() => ({ Src: props.src, Cache: "default", Unlimited: props.local })),
  );
  const [pdf, setPdf] = createSignal<PDFDocumentProxy | null>(null);
  const [failure, setFailure] = createSignal<IFailure | null>(null);
  const [password, setPassword] = createSignal<"wanted" | "incorrect" | null>(null);
  const [ratios, setRatios] = createSignal<readonly number[]>([]);
  const [zoom, setZoom] = createSignal<number | null>(saved?.Zoom ?? null);
  const [pageWidth, setPageWidth] = createSignal(612);
  const [viewport, setViewport] = createSignal({ Width: 600, Height: 800 });
  /** Where the reader scrolled to, and the page width then. Null until the document shows. */
  const [scrolled, setScrolled] = createSignal<{ Top: number; Width: number } | null>(null);
  const [findOpen, setFindOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [matches, setMatches] = createSignal<readonly number[]>([]);
  const [match, setMatch] = createSignal(0);
  const [finding, setFinding] = createSignal(false);
  const [findError, setFindError] = createSignal<string | null>(null);

  let scroller!: HTMLDivElement;
  let field: HTMLInputElement | undefined;
  let submitPassword: ((password: string) => void) | null = null;
  let anchor: IZoomAnchor | null = null;
  let lastPinch: IZoomAnchor | null = null;
  let findText: {
    Pdf: PDFDocumentProxy;
    Pages: { Length: number; Folded: string }[];
  } | null = null;

  const ready = () => (failure() === null ? pdf() : null);

  createEffect(request, (asked) => {
    const controller = new AbortController();
    let task: ReturnType<typeof openPdf> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const startTimeout = () => {
      timeout = setTimeout(() => {
        setFailure({
          Message: "This PDF took too long to load. Try again.",
          TooLarge: null,
        });
        controller.abort();
        void task?.destroy();
      }, LOAD_TIMEOUT_MS);
    };
    const load = async () => {
      const download = await downloadPdf(
        asked.Src,
        controller.signal,
        asked.Unlimited ? Infinity : MAX_BYTES,
        asked.Cache,
      );
      controller.signal.throwIfAborted();
      if ("TooLarge" in download) {
        const tooLarge = (size: number) =>
          setFailure({ Message: "This file is too large to preview.", TooLarge: size });
        tooLarge(download.TooLarge);
        if (download.TooLarge > 0) return;
        const size = await readFilePreviewSize(asked.Src, controller.signal);
        if (size !== undefined && !controller.signal.aborted) tooLarge(size);
        return;
      }
      if (asked.Unlimited) startTimeout();
      task = openPdf(download.Bytes);
      task.onPassword = (update: (password: string) => void, reason: number) => {
        if (controller.signal.aborted) return;
        clearTimeout(timeout);
        submitPassword = (entered) => {
          submitPassword = null;
          startTimeout();
          update(entered);
        };
        setPassword(reason === PasswordResponses.INCORRECT_PASSWORD ? "incorrect" : "wanted");
      };
      const opened = await task.promise;
      if (opened.numPages > MAX_PAGES)
        throw new Error("Preview limited to 2,000 pages. Save this PDF to read it in full.");
      const sizeOf = async (index: number) =>
        (await opened.getPage(index + 1)).getViewport({ scale: 1 });
      const first = await sizeOf(0);
      // The pages above the saved place are measured, so it's found at once.
      const measured = await Promise.all(
        Array.from({ length: Math.min((saved?.Page ?? 0) + 1, opened.numPages) }, async (_, at) => {
          const size = await sizeOf(at);
          return size.height / size.width;
        }),
      );
      if (controller.signal.aborted) return;
      setPageWidth(first.width);
      setRatios(
        savedRatios?.length === opened.numPages
          ? savedRatios
          : Array.from(
              { length: opened.numPages },
              (_, at) => measured[at] ?? first.height / first.width,
            ),
      );
      setPdf(opened);
    };
    if (!asked.Unlimited) startTimeout();
    load()
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setFailure({ Message: messageOf(cause, "Unable to open PDF."), TooLarge: null });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      submitPassword = null;
      controller.abort();
      clearTimeout(timeout);
      void task?.destroy();
    };
  });
  const restart = async () => {
    setFailure(null);
    setPassword(null);
    setPdf(null);
    setScrolled(null);
    await props.onRenew();
    flush();
    setRequest({ Src: props.src, Cache: "reload", Unlimited: unlimited });
  };
  const retry = () => {
    closeFind();
    void restart();
  };
  createEffect(
    () => props.reconnects,
    () => {
      const waiting = untrack(
        () => pdf() === null && password() === null && (failure()?.TooLarge ?? null) === null,
      );
      if (waiting) void restart();
    },
    { defer: true },
  );

  const size = createMemo(() => pdfPageWidth(viewport().Width, pageWidth(), zoom()));
  const width = () => size().width;
  const scale = () => size().scale;
  const offsets = createMemo(() => pdfPageOffsets(ratios(), width()));
  // A new width moves every page, so the place in view has a new offset before the DOM scrolls.
  const scrollTop = createMemo(() => {
    const held = scrolled();
    if (held === null) return 0;
    return held.Width === width()
      ? held.Top
      : pdfResizedScrollTop(ratios(), { top: held.Top, width: held.Width }, width());
  });
  const current = createMemo(() => currentPdfPage(offsets(), ratios().length, scrollTop()));
  const visible = createMemo(() =>
    visiblePdfPages(ratios(), offsets(), scrollTop(), viewport().Height).map(({ index }) => index),
  );
  const pageLeft = () => Math.max(PDF_PAGE_GAP, (viewport().Width - width()) / 2);

  const save = () => {
    if (pdf() === null) return;
    const page = currentPdfPage(offsets(), ratios().length, scroller.scrollTop);
    positions.set(props.positionKey, {
      Page: page,
      Offset: Math.max(0, scroller.scrollTop - pdfPageScrollTop(offsets(), page)),
      Zoom: zoom(),
      Left: scroller.scrollLeft,
      Width: width(),
      Ratios: ratios(),
      Revision: props.revision,
    });
  };
  const showPage = (index: number) =>
    scroller.scrollTo({ top: pdfPageScrollTop(untrack(offsets), index) });

  createEffect(pdf, (opened) => {
    if (opened === null) return;
    untrack(() => {
      if (saved !== undefined)
        scroller.scrollTo({
          top: pdfRestoredScrollTop(
            ratios(),
            width(),
            { page: saved.Page, offset: saved.Offset },
            saved.Width,
          ),
          left: saved.Left,
        });
      setScrolled({ Top: scroller.scrollTop, Width: width() });
      save();
    });
  });
  createEffect(
    () => ({ Width: width(), Zoom: zoom(), Ratios: ratios() }),
    ({ Width }) => {
      const held = anchor;
      anchor = null;
      untrack(() => {
        const from = scrolled();
        if (pdf() === null || from === null) return;
        if (held !== null && held.Width !== Width) {
          const ratio = Width / held.Width;
          const top = offsets()[held.Page]!;
          lastPinch = held.Point === null ? null : held;
          // The toolbar's zoom label can rewrap it and move the pages, so measure again.
          const rect = scroller.getBoundingClientRect();
          scroller.scrollTo(
            held.Point === null
              ? { top: top - PDF_PAGE_GAP + held.Offset * ratio }
              : {
                  top: top + held.Point.Y * ratio - (held.Point.ClientY - rect.top),
                  left: pageLeft() + held.Point.X * ratio - (held.Point.ClientX - rect.left),
                },
          );
        } else if (from.Width !== Width) scroller.scrollTo({ top: scrollTop() });
        else return save();
        setScrolled({ Top: scroller.scrollTop, Width });
        save();
      });
    },
  );

  const stepPage = (delta: -1 | 1) => {
    const next = current() + delta;
    // The button about to be disabled would drop the focus.
    if (delta < 0 ? next <= 0 : next + 1 >= ratios().length)
      scroller.focus({ preventScroll: true });
    showPage(next);
  };
  const changeZoom = (value: number | null, client: IPoint | null = null) => {
    if (value === zoom()) return;
    const rect = scroller.getBoundingClientRect();
    const top = scroller.scrollTop + (client === null ? 0 : client.ClientY - rect.top);
    // Scrolling can clamp at an edge, so a pinch that goes on at one spot keeps its first point.
    const last = lastPinch?.Point ?? null;
    const same =
      client !== null &&
      last !== null &&
      last.ClientX === client.ClientX &&
      last.ClientY === client.ClientY &&
      client.Time - last.Time < PINCH_PAUSE_MS;
    const page = same
      ? lastPinch!.Page
      : client === null
        ? current()
        : currentPdfPage(offsets(), ratios().length, top);
    const grown = same ? width() / lastPinch!.Width : 1;
    anchor = {
      Page: page,
      Offset: top - pdfPageScrollTop(offsets(), page),
      Width: width(),
      Zoom: value,
      Point: client && {
        ...client,
        X: same ? last.X * grown : scroller.scrollLeft + client.ClientX - rect.left - pageLeft(),
        Y: same ? last.Y * grown : top - offsets()[page]!,
      },
    };
    setZoom(value);
  };
  const zoomBy = (factor: number, client: IPoint) => {
    if (pdf() === null) return;
    // Several pinch events can arrive before the last zoom is laid out.
    const from = anchor?.Zoom ?? scale();
    // Fit width can sit outside the range, and a pinch further out would jump to the limit.
    if (factor === 1 || (factor < 1 ? from <= PDF_MIN_ZOOM : from >= PDF_MAX_ZOOM)) return;
    const next = Math.min(PDF_MAX_ZOOM, Math.max(PDF_MIN_ZOOM, from * factor));
    if (next === from) return;
    if (anchor === null) {
      changeZoom(next, client);
      return;
    }
    anchor.Zoom = next;
    setZoom(next);
  };
  const stepZoom = (direction: -1 | 1) => {
    const next = stepPdfZoom(scale(), direction);
    if (direction < 0 ? next <= PDF_MIN_ZOOM : next >= PDF_MAX_ZOOM)
      scroller.focus({ preventScroll: true });
    changeZoom(next);
  };
  const setup = cleanupRef((node: HTMLDivElement) => {
    scroller = node;
    const observer = new ResizeObserver(() =>
      setViewport({ Width: node.clientWidth, Height: node.clientHeight }),
    );
    observer.observe(node);
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || pdf() === null) return;
      event.preventDefault();
      const delta = Math.max(-25, Math.min(25, event.deltaY));
      zoomBy(Math.exp(-delta / 100), {
        ClientX: event.clientX,
        ClientY: event.clientY,
        Time: event.timeStamp,
      });
    };
    // Safari reports a pinch as gesture events with a running scale, not as a ctrl wheel.
    let gestureScale = 1;
    const onGesture = (event: Event) => {
      if (pdf() === null) return;
      event.preventDefault();
      const gesture = event as Event & { scale?: number; clientX?: number; clientY?: number };
      const next = gesture.scale;
      if (next === undefined || !Number.isFinite(next) || next <= 0) return;
      const factor = next / gestureScale;
      gestureScale = next;
      if (event.type === "gesturestart") return;
      zoomBy(factor, {
        ClientX: gesture.clientX ?? 0,
        ClientY: gesture.clientY ?? 0,
        Time: event.timeStamp,
      });
    };
    // Solid's own listeners could be passive, and only an active one can stop the page zooming.
    const active = { passive: false };
    node.addEventListener("wheel", onWheel, active);
    node.addEventListener("gesturestart", onGesture, active);
    node.addEventListener("gesturechange", onGesture, active);
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("gesturestart", onGesture);
      node.removeEventListener("gesturechange", onGesture);
    };
  });

  const closeFind = () => {
    scroller.focus({ preventScroll: true });
    setFindOpen(false);
    setQuery("");
    setMatches([]);
    setFindError(null);
    setFinding(false);
  };
  createEffect(
    () => findOpen() && ready() !== null,
    (open) => {
      if (open) field?.focus({ preventScroll: true });
    },
  );
  createEffect(
    () => matches()[0],
    (first) => {
      if (first !== undefined) showPage(first);
    },
  );
  createEffect(
    () => ({ Pdf: pdf(), Query: query() }),
    ({ Pdf: searched, Query }) => {
      if (searched === null || Query.trim() === "") {
        findText = null;
        setFinding(false);
        return;
      }
      let cancelled = false;
      const scan = async () => {
        if (findText?.Pdf !== searched) findText = { Pdf: searched, Pages: [] };
        const { Pages } = findText;
        const found: number[] = [];
        const measured: number[] = [];
        let length = 0;
        for (let index = 0; index < searched.numPages; index++) {
          const page = await searched.getPage(index + 1);
          if (cancelled) return;
          const natural = page.getViewport({ scale: 1 });
          measured.push(natural.height / natural.width);
          let text = Pages[index];
          if (text === undefined) {
            const extracted = pdfPageText((await page.getTextContent()).items);
            if (cancelled) return;
            text = { Length: extracted.length, Folded: foldPdfPageText(extracted) };
          }
          length += text.Length;
          if (length > MAX_FIND_TEXT)
            throw new Error(
              "This PDF has too much text to search. Save it to search in another app.",
            );
          Pages[index] = text;
          if (!pdfFindIncludes(text.Folded, Query)) continue;
          found.push(index);
          if (found.length > 1) continue;
          // Every page above the first hit is measured by now, so its jump lands right.
          setRatios((held) => [...measured, ...held.slice(measured.length)]);
          setMatches([index]);
        }
        setRatios(measured);
        setMatches(found);
      };
      const timer = setTimeout(() => {
        setFinding(true);
        setFindError(null);
        setMatches([]);
        setMatch(0);
        scan()
          .catch((cause: unknown) => {
            if (!cancelled) setFindError(messageOf(cause, "Could not search this PDF."));
          })
          .finally(() => {
            if (!cancelled) setFinding(false);
          });
      }, FIND_DELAY_MS);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    },
  );
  const moveMatch = (direction: -1 | 1) => {
    const found = matches();
    if (found.length === 0) return;
    const next = (match() + direction + found.length) % found.length;
    setMatch(next);
    showPage(found[next]!);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (ready() === null || event.defaultPrevented || event.isComposing || event.keyCode === 229)
      return;
    if (findOpen() && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeFind();
      return;
    }
    const command = resolveShortcutCommand(
      event,
      environmentKeybindings(),
      {
        terminalFocus: false,
        editableFocus: false,
        previewFocus: true,
        previewOpen: true,
        rightPanelOpen: true,
      },
      navigator.platform,
    );
    if (command !== "preview.find") return;
    event.preventDefault();
    event.stopPropagation();
    if (findOpen()) {
      field?.focus({ preventScroll: true });
      field?.select();
    } else setFindOpen(true);
  };
  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" onKeyDown={onKeyDown}>
      <Show when={ready()}>
        {(opened) => (
          <div class="flex min-h-10 shrink-0 flex-wrap items-center gap-y-1 border-b border-border/60 px-1 py-1 text-xs">
            <span class="mr-auto px-1 whitespace-nowrap tabular-nums" aria-live="polite">
              {`${current() + 1} / ${opened().numPages} ${opened().numPages === 1 ? "page" : "pages"}`}
            </span>
            <SurfaceAction
              label="Previous page"
              disabled={current() === 0}
              onPress={() => stepPage(-1)}
            >
              <ChevronUp class="size-3.5" />
            </SurfaceAction>
            <SurfaceAction
              label="Next page"
              disabled={current() + 1 >= opened().numPages}
              onPress={() => stepPage(1)}
            >
              <ChevronDown class="size-3.5" />
            </SurfaceAction>
            <SurfaceAction
              label="Zoom out"
              disabled={scale() <= PDF_MIN_ZOOM}
              onPress={() => stepZoom(-1)}
            >
              <Minus class="size-3.5" />
            </SurfaceAction>
            <Button
              size="xs"
              variant="ghost"
              class="shrink-0"
              aria-label="Fit width"
              onClick={() => {
                changeZoom(null);
                scroller.scrollTo({ left: 0 });
              }}
            >
              {zoom() === null ? "Fit width" : `${Math.round(scale() * 100)}%`}
            </Button>
            <SurfaceAction
              label="Zoom in"
              disabled={scale() >= PDF_MAX_ZOOM}
              onPress={() => stepZoom(1)}
            >
              <Plus class="size-3.5" />
            </SurfaceAction>
          </div>
        )}
      </Show>
      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <Show when={findOpen() && ready() !== null}>
          <div class="absolute top-2 right-3 z-10 w-[min(18rem,calc(100%-1.5rem))]">
            <InputGroup variant="popover" size="lg" role="search" aria-label="Find in PDF">
              <InputGroupInput
                ref={(element: HTMLInputElement) => (field = element)}
                size="sm"
                type="text"
                role="searchbox"
                aria-label="Find in PDF"
                placeholder="Find in PDF"
                spellcheck={false}
                autocomplete="off"
                value={query()}
                onInput={(event) => {
                  setQuery(event.currentTarget.value);
                  setMatches([]);
                  setFindError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
                  event.preventDefault();
                  event.stopPropagation();
                  moveMatch(event.shiftKey ? -1 : 1);
                }}
              />
              <InputGroupAddon align="inline-end" inset="pill">
                <Show when={query() !== ""}>
                  <Show when={findError() === null}>
                    <span role="status" class="pr-1 text-xs tabular-nums text-muted-foreground">
                      {finding()
                        ? "Searching…"
                        : `${matches().length === 0 ? 0 : match() + 1}/${matches().length}`}
                    </span>
                  </Show>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Next matching page"
                    disabled={matches().length === 0}
                    onClick={() => moveMatch(1)}
                  >
                    <ChevronDown />
                  </Button>
                </Show>
                <Button size="icon-xs" variant="ghost" aria-label="Close find" onClick={closeFind}>
                  <X />
                </Button>
              </InputGroupAddon>
            </InputGroup>
            <Show when={findError()}>
              {(message) => (
                <p role="status" class="mt-1 rounded-md bg-popover p-2 text-xs text-destructive">
                  {message()}
                </p>
              )}
            </Show>
          </div>
        </Show>
        <div
          ref={setup}
          role="region"
          aria-label={props.title}
          tabindex={0}
          aria-keyshortcuts="Space Shift+Space"
          class={[
            "relative scrollbar-gutter-stable min-h-0 w-full min-w-0 flex-1 overflow-auto bg-muted/40",
            ready() === null && "flex flex-col",
          ]}
          onScroll={() => {
            if (scrolled() === null) return;
            setScrolled({ Top: scroller.scrollTop, Width: width() });
            save();
          }}
          onKeyDown={(event) => {
            if (ready() === null || event.defaultPrevented) return;
            if (!isSelectAllKey(event, isMacPlatform(navigator.platform))) return;
            event.preventDefault();
            scroller.ownerDocument.getSelection()?.selectAllChildren(scroller);
          }}
        >
          <Switch fallback={<SurfaceLoading />}>
            <Match when={failure()}>
              {(held) => (
                <SurfaceFailure
                  message={held().Message}
                  detail={
                    (held().TooLarge ?? 0) > 0
                      ? formatAttachmentSize(held().TooLarge!, undefined, undefined)
                      : undefined
                  }
                  {...(held().TooLarge === null
                    ? { onRetry: retry }
                    : unlimited
                      ? {}
                      : {
                          action: "Load anyway",
                          onRetry: () => {
                            unlimited = true;
                            retry();
                          },
                        })}
                />
              )}
            </Match>
            <Match when={password()}>
              {(state) => (
                <FilePasswordPrompt
                  incorrect={state() === "incorrect"}
                  onSubmit={(entered) => {
                    setPassword(null);
                    submitPassword?.(entered);
                  }}
                />
              )}
            </Match>
            <Match when={pdf()} keyed>
              {(opened) => (
                <div
                  class="relative"
                  style={{
                    // Room past the last page lets it scroll to the top of the view.
                    height: `max(${offsets().at(-1) ?? 0}px, calc(100% + ${(offsets().at(-2) ?? PDF_PAGE_GAP) - PDF_PAGE_GAP}px))`,
                    "min-width": `${width() + 2 * PDF_PAGE_GAP}px`,
                  }}
                >
                  <For each={visible()}>
                    {(index) => (
                      <div
                        class="absolute bg-white shadow-sm"
                        style={{
                          top: `${offsets()[index] ?? 0}px`,
                          left: `${pageLeft()}px`,
                          width: `${width()}px`,
                          height: `${width() * (ratios()[index] ?? 1)}px`,
                          "--total-scale-factor": "1",
                        }}
                      >
                        <PdfPage
                          pdf={opened}
                          index={index}
                          width={width()}
                          query={query()}
                          onSize={(at, ratio) =>
                            setRatios((held) =>
                              held[at] === ratio
                                ? held
                                : held.map((value, other) => (other === at ? ratio : value)),
                            )
                          }
                          onError={(message) => setFailure({ Message: message, TooLarge: null })}
                          onPageLink={showPage}
                        />
                      </div>
                    )}
                  </For>
                </div>
              )}
            </Match>
          </Switch>
        </div>
      </div>
    </div>
  );
}
