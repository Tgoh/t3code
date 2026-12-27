import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { hasRightToLeftLetter, textDirection } from "@t3tools/shared/textDirection";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import { EpubNarration } from "./EpubNarration";
import Environment from "./Environment";
import { SurfaceAction } from "./FileHeader";
import { SurfaceLoading } from "./fileSurface";
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from "./icons";
import { colorScheme } from "./Preferences";
import { failureText } from "./previewFailureText";
import {
  type EpubLocation,
  type EpubPage,
  epubSource,
  externalUrl,
  type OfficeWorkerRequest,
  type OfficeWorkerResult,
  prepareEpubDocument,
} from "./stockFiles";
import { cleanupRef } from "./ui/cleanupRef";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

// Follows apps/web/src/components/files/EpubViewer.tsx.

type IBook = Extract<OfficeWorkerResult, { type: "epub" }>;
type IPageResponse = Extract<OfficeWorkerResult, { type: "epub-page" }>;

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.25;

const titleDirection = (title: string) =>
  hasRightToLeftLetter(title) ? textDirection(title) : undefined;

function goToAnchor(inner: Document, anchor: string | undefined) {
  if (anchor === undefined) inner.defaultView?.scrollTo(0, 0);
  else (inner.getElementById(anchor) ?? inner.getElementsByName(anchor)[0])?.scrollIntoView();
}

/** Follows a link in a chapter's `inner` document, which the sandbox stops from navigating. */
function followLink(
  event: MouseEvent,
  inner: Document,
  current: number,
  navigate: (location: EpubLocation) => void,
) {
  // The chapter's elements belong to its own window's classes.
  const frameElement = inner.defaultView?.Element;
  if (frameElement === undefined || !(event.target instanceof frameElement)) return;
  const link = event.target.closest("a[href]");
  if (link === null) return;
  event.preventDefault();
  const external = link.getAttribute("data-epub-external");
  if (external !== null) {
    const url = externalUrl(external);
    if (url && event.isTrusted) window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const target = link.getAttribute("data-epub-index");
  if (target === null) return;
  const index = Number(target);
  const anchor = link.getAttribute("data-epub-anchor") ?? undefined;
  // Again for a link to the anchor already chosen, which changes no state.
  if (index === current) goToAnchor(inner, anchor);
  navigate({ index, ...(anchor === undefined ? {} : { anchor }) });
}

/** One chapter, as untrusted markup the worker has cleaned. Remount it for another. */
function Chapter(props: {
  page: EpubPage;
  title: string;
  location: EpubLocation;
  zoom: number;
  onNavigate: (location: EpubLocation) => void;
}) {
  const environment = useProvider(Environment);
  const scheme = useSelect(colorScheme, environment);
  const page = untrack(() => props.page);
  const fixed = page.fixed;
  const [size, setSize] = createSignal({ Width: 0, Height: 0 });
  let frame: HTMLIFrameElement | undefined;
  const inner = () => frame?.contentDocument ?? null;

  const measure = cleanupRef((box: HTMLElement) => {
    if (fixed === undefined) return undefined;
    const observer = new ResizeObserver(() =>
      setSize({ Width: box.clientWidth, Height: box.clientHeight }),
    );
    observer.observe(box);
    return () => observer.disconnect();
  });
  const scale = () =>
    fixed === undefined
      ? 1
      : Math.min(size().Width / fixed.width, size().Height / fixed.height) * props.zoom;
  const applyZoom = (zoom: number) => {
    if (fixed === undefined)
      inner()?.documentElement?.style.setProperty("zoom", String(zoom), "important");
  };
  createEffect(() => props.zoom, applyZoom, { defer: true });
  createEffect(
    () => props.location.anchor,
    (anchor) => {
      const held = inner();
      if (held?.body) goToAnchor(held, anchor);
    },
    { defer: true },
  );
  const dark = () => scheme() === "dark" && !page.styles?.length && fixed === undefined;
  const source = createMemo(() => epubSource(page, dark()));
  const load = (event: { currentTarget: HTMLIFrameElement }) => {
    const held = event.currentTarget.contentDocument;
    if (!held?.body) return;
    prepareEpubDocument(held);
    applyZoom(props.zoom);
    goToAnchor(held, props.location.anchor);
    held.addEventListener("click", (click) =>
      followLink(click, held, props.location.index, props.onNavigate),
    );
  };
  return (
    <>
      <Show when={page.narration?.length ? page.narration : null}>
        {(cues) => <EpubNarration cues={cues()} document={inner} />}
      </Show>
      <div ref={measure} class="scrollbar-gutter-both min-h-0 flex-1 overflow-auto">
        <div
          class={fixed === undefined ? "size-full" : "mx-auto overflow-hidden"}
          style={
            fixed === undefined
              ? undefined
              : { width: `${fixed.width * scale()}px`, height: `${fixed.height * scale()}px` }
          }
        >
          {/* A new frame for each source: one given a new srcdoc adds a step to the browser's history. */}
          <Show when={source()} keyed>
            {(html) => (
              <iframe
                ref={(held) => (frame = held)}
                title={props.title}
                srcdoc={html}
                // Same-origin access lets this page follow links; scripts remain blocked.
                sandbox="allow-same-origin"
                onLoad={load}
                class={`block border-0 ${fixed === undefined ? "size-full" : "origin-top-left"} ${dark() ? "" : "bg-white"}`}
                style={
                  fixed === undefined
                    ? undefined
                    : {
                        width: `${fixed.width}px`,
                        height: `${fixed.height}px`,
                        transform: `scale(${scale()})`,
                      }
                }
              />
            )}
          </Show>
        </div>
      </div>
    </>
  );
}

/** An open EPUB. Its worker holds the book and the chapter on screen's images and sound. */
export default function EpubView(props: {
  book: IBook;
  name: string;
  sizeBytes: number;
  worker: Worker;
}) {
  const book = untrack(() => props.book);
  const [Back, Forward] = book.rtl ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight];
  const [location, setLocation] = createSignal<EpubLocation>({ index: book.first });
  const [response, setResponse] = createSignal<IPageResponse | null>(null);
  const [zoom, setZoom] = createSignal(1);
  let reader: HTMLElement | undefined;
  const request = (index: number) =>
    props.worker.postMessage({ type: "epub-page", index } satisfies OfficeWorkerRequest, []);
  onSettled(() => {
    const { worker } = untrack(() => ({ worker: props.worker }));
    const receive = ({ data }: MessageEvent<OfficeWorkerResult>) => {
      if (data.type === "epub-page") setResponse(data);
    };
    worker.addEventListener("message", receive);
    untrack(() => request(book.first));
    return () => worker.removeEventListener("message", receive);
  });
  const go = (to: EpubLocation) => {
    const { index } = location();
    setLocation(to);
    if (to.index !== index) request(to.index);
  };

  const index = () => location().index;
  const result = () => {
    const held = response();
    return held?.index === index() ? held.result : null;
  };
  const page = () => {
    const held = result();
    return held !== null && "html" in held ? held : null;
  };
  const failure = () => {
    const held = result();
    return held !== null && "message" in held ? held : null;
  };
  const chapterLabel = (at: number) =>
    book.chapters[at]?.title ?? (at === index() ? page()?.title : undefined) ?? `Chapter ${at + 1}`;
  const named = new Set(book.contents.map((item) => item.index));
  const options = createMemo(
    () =>
      [
        ...book.contents,
        ...book.chapters.flatMap((_, at) =>
          named.has(at) ? [] : [{ index: at, title: chapterLabel(at) }],
        ),
      ].sort((a: EpubLocation, b: EpubLocation) => a.index - b.index) as (EpubLocation & {
        title: string;
      })[],
  );
  const selected = () => {
    const { index: at, anchor } = location();
    const exact = options().findIndex((option) => option.index === at && option.anchor === anchor);
    return exact < 0 ? options().findIndex((option) => option.index === at) : exact;
  };
  const title = () => options()[selected()]?.title ?? chapterLabel(index());
  const previous = () =>
    book.chapters.findLastIndex((chapter, at) => at < index() && chapter.linear);
  const next = () => book.chapters.findIndex((chapter, at) => at > index() && chapter.linear);

  // A button that disables itself when pressed would drop keyboard focus out of the reader.
  const keepFocusIf = (disables: boolean) => {
    if (disables) reader?.focus({ preventScroll: true });
  };
  const step = (target: number) => {
    const forward = target > index();
    const further = book.chapters.some(
      (chapter, at) => chapter.linear && (forward ? at > target : at < target),
    );
    keepFocusIf(!further);
    go({ index: target });
  };
  const changeZoom = (value: number, limit: number) => {
    keepFocusIf(value === limit);
    setZoom(value);
  };
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <Show when={book.chapters.length > 1 || book.contents.length > 1}>
        <div
          class="flex min-h-10 shrink-0 items-center gap-2 border-b border-border/60 px-3 text-xs max-sm:py-1 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11"
          dir={book.rtl ? "rtl" : "ltr"}
        >
          <SurfaceAction
            label="Previous chapter"
            disabled={previous() < 0}
            onPress={() => step(previous())}
          >
            <Back class="size-3.5" />
          </SurfaceAction>
          <div class="min-w-0 flex-1">
            <Select
              value={String(selected())}
              onValueChange={(value) => {
                const option = options()[Number(value)];
                if (option) go(option);
              }}
            >
              <SelectTrigger size="xs" aria-label="Chapter">
                <SelectValue>
                  <span class="block truncate" dir={titleDirection(title())}>
                    {title()}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <For each={options()}>
                  {(option, at) => (
                    <SelectItem value={String(at())}>
                      <span dir={titleDirection(option.title)}>{option.title}</span>
                    </SelectItem>
                  )}
                </For>
              </SelectPopup>
            </Select>
          </div>
          <SurfaceAction label="Next chapter" disabled={next() < 0} onPress={() => step(next())}>
            <Forward class="size-3.5" />
          </SurfaceAction>
        </div>
      </Show>
      <div class="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-border/60 px-3 py-1 text-xs text-muted-foreground max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11">
        <span class="min-w-0 flex-1 tabular-nums" role="status">
          {`Chapter ${index() + 1} of ${book.chapters.length} · ${formatAttachmentSize(props.sizeBytes, undefined, undefined)}`}
        </span>
        <SurfaceAction
          label="Decrease reading size"
          disabled={zoom() <= MIN_ZOOM}
          onPress={() => changeZoom(zoom() - ZOOM_STEP, MIN_ZOOM)}
        >
          <Minus class="size-3.5" />
        </SurfaceAction>
        <span class="min-w-10 text-center tabular-nums">{Math.round(zoom() * 100)}%</span>
        <SurfaceAction
          label="Increase reading size"
          disabled={zoom() >= MAX_ZOOM}
          onPress={() => changeZoom(zoom() + ZOOM_STEP, MAX_ZOOM)}
        >
          <Plus class="size-3.5" />
        </SurfaceAction>
        <SurfaceAction
          label="Reset reading size"
          disabled={zoom() === 1}
          onPress={() => changeZoom(1, 1)}
        >
          <RotateCcw class="size-3.5" />
        </SurfaceAction>
      </div>
      <div
        ref={(held) => (reader = held)}
        role="region"
        aria-label={props.name}
        tabindex={-1}
        class="flex min-h-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Switch fallback={<SurfaceLoading />}>
          <Match when={page()} keyed>
            {(held) => (
              <Chapter
                page={held}
                title={`${props.name}: ${chapterLabel(index())}`}
                location={location()}
                zoom={zoom()}
                onNavigate={go}
              />
            )}
          </Match>
          <Match when={failure()}>
            {(held) => (
              <div
                role="alert"
                class="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center"
              >
                <p class="text-sm font-medium">No preview for this file</p>
                <p class="max-w-sm text-xs text-muted-foreground">{failureText(held())}</p>
              </div>
            )}
          </Match>
        </Switch>
      </div>
    </div>
  );
}
