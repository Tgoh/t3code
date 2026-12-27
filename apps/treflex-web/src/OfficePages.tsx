import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, onCleanup, Show, untrack } from "solid-js";

import { isSelectAllKey } from "./filePreview";
import { rasterize, type VectorBitmap, type VectorRequest } from "./officeStock";
import { cleanupRef } from "./ui/cleanupRef";

// Follows OfficePages.tsx and the paint functions of WordDocument.tsx and Presentation.tsx, in
// apps/web/src/components/files/office.

const PAGE_MARGIN = 24;
const FIRST_PAGES = 6;
const PAGES_ADDED = 50;
const REPAINT_DELAY_MS = 150;

export interface IPageSize {
  readonly width: number;
  readonly height: number;
  readonly background?: string | undefined;
}

export type IPaintPage = (
  index: number,
  canvas: HTMLCanvasElement,
  scale: number,
  signal: AbortSignal,
) => Promise<void>;

/** Scrolls to a page, `y` page pixels down it; a page not laid out yet is scrolled to once it is. */
export type IShowPage = (index: number, y?: number) => void;

interface IPaintedPage {
  readonly bitmap: ImageBitmap;
  readonly vectors: readonly VectorRequest[];
}

/** Draws a page, then once more with the SVG pictures its worker couldn't decode. */
export async function paintPage(input: {
  canvas: HTMLCanvasElement;
  signal: AbortSignal;
  paint: () => Promise<IPaintedPage | null>;
  sendVectors: (
    bitmaps: readonly VectorBitmap[],
    options: { transfer: Transferable[]; signal: AbortSignal },
  ) => Promise<unknown>;
}): Promise<void> {
  const { canvas, signal } = input;
  const draw = async () => {
    const painted = await input.paint();
    if (painted === null) return [];
    const context = signal.aborted ? null : canvas.getContext("bitmaprenderer");
    if (context === null) {
      painted.bitmap.close();
      if (signal.aborted) return [];
      throw new Error("This browser cannot draw this document.");
    }
    canvas.width = painted.bitmap.width;
    canvas.height = painted.bitmap.height;
    context.transferFromImageBitmap(painted.bitmap);
    return painted.vectors;
  };
  const vectors = await draw();
  if (vectors.length === 0) return;
  const bitmaps = await Promise.all(vectors.map(rasterize));
  if (signal.aborted) {
    for (const { bitmap } of bitmaps) bitmap?.close();
    return;
  }
  await input.sendVectors(bitmaps, {
    transfer: bitmaps.flatMap(({ bitmap }) => (bitmap ? [bitmap] : [])),
    signal,
  });
  if (!signal.aborted) await draw();
}

function OfficePage(props: {
  page: IPageSize;
  label: string;
  index: number;
  scroller: HTMLElement;
  scale: number;
  /** Follows `scale` once the width settles, so a drag doesn't repaint at every step. */
  paintScale: number;
  paint: IPaintPage;
  overlay: ((index: number) => JSX.Element) | undefined;
  footer: ((index: number) => JSX.Element) | undefined;
  register: (row: HTMLDivElement) => () => void;
  onError: (cause: unknown) => void;
}) {
  let canvas!: HTMLCanvasElement;
  const [near, setNear] = createSignal(false);
  const [ratio, setRatio] = createSignal(window.devicePixelRatio || 1);
  const setup = cleanupRef((row: HTMLDivElement) => {
    const observer = new IntersectionObserver(
      (entries) => setNear(entries.at(-1)?.isIntersecting ?? false),
      { root: untrack(() => props.scroller), rootMargin: "100% 0px" },
    );
    observer.observe(row);
    const unregister = props.register(row);
    return () => {
      observer.disconnect();
      unregister();
    };
  });
  createEffect(ratio, (current) => {
    const query = matchMedia(`(resolution: ${current}dppx)`);
    const onChange = () => setRatio(window.devicePixelRatio || 1);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  });
  createEffect(
    () => ({ Near: near(), Page: props.page, Scale: props.paintScale, Ratio: ratio() }),
    ({ Near, Scale }) => {
      if (!Near) {
        // A page off screen gives back its bitmap's memory.
        canvas.width = 0;
        canvas.height = 0;
        return;
      }
      if (Scale <= 0) return;
      const controller = new AbortController();
      untrack(() => {
        const { onError } = props;
        void props.paint(props.index, canvas, Scale, controller.signal).catch((cause: unknown) => {
          if (!controller.signal.aborted) onError(cause);
        });
      });
      return () => controller.abort();
    },
  );
  return (
    <div
      class="flex shrink-0 flex-col gap-3"
      style={{ width: `${props.page.width * props.scale}px` }}
    >
      <div
        ref={setup}
        role="group"
        aria-label={props.label}
        class="relative shrink-0 shadow-md"
        style={{
          width: `${props.page.width * props.scale}px`,
          height: `${props.page.height * props.scale}px`,
          background: props.page.background ?? "#fff",
        }}
      >
        <canvas
          ref={(element: HTMLCanvasElement) => (canvas = element)}
          aria-hidden="true"
          class="absolute inset-0 block size-full"
        />
        <Show when={near()}>{props.overlay?.(props.index)}</Show>
      </div>
      {props.footer?.(props.index)}
    </div>
  );
}

/** A document's pages in one column, fitted to its width and painted as they come near. */
export function OfficePages(props: {
  pages: readonly IPageSize[];
  paint: IPaintPage;
  /** What a page is called, such as "Slide". */
  noun: string;
  overlay?: (index: number) => JSX.Element;
  footer?: (index: number) => JSX.Element;
  /** Given the way to scroll to a page, before any page shows. */
  onReady?: (show: IShowPage) => void;
  onPageChange?: (index: number) => void;
  /** Told each scroll, the reader's or a jump's. */
  onScroll?: (top: number) => void;
  onError: (cause: unknown) => void;
}) {
  const [scroller, setScroller] = createSignal<HTMLDivElement | null>(null);
  const [width, setWidth] = createSignal(0);
  const [settledWidth, setSettledWidth] = createSignal(0);
  const [mounted, setMounted] = createSignal(FIRST_PAGES);
  const rows = new Map<number, HTMLDivElement>();
  /** A jump to a page with no row yet, dropped once the reader scrolls. */
  let pending: { Index: number; Y: number; Top: number } | null = null;
  // The caller already chose the page for a jump, which can stop short of it at the bottom.
  let jumpedTo: number | null = null;

  const scaleAt = (across: number, page: IPageSize) =>
    Math.min(1, Math.max(0, across - 2 * PAGE_MARGIN) / page.width);
  const scrollTo = (row: HTMLDivElement, page: IPageSize, y: number) => {
    const root = scroller();
    if (root === null) return;
    const before = root.scrollTop;
    root.scrollTo({ top: row.offsetTop + y * scaleAt(width(), page) - PAGE_MARGIN });
    if (root.scrollTop !== before) jumpedTo = root.scrollTop;
  };
  untrack(() => props.onReady)?.((index, y = 0) =>
    untrack(() => {
      const row = rows.get(index);
      const page = props.pages[index];
      if (row && page) {
        pending = null;
        scrollTo(row, page, y);
      } else if (page) pending = { Index: index, Y: y, Top: scroller()?.scrollTop ?? 0 };
    }),
  );
  const register = (index: number) => (row: HTMLDivElement) => {
    rows.set(index, row);
    const wanted = pending;
    if (wanted?.Index === index) {
      pending = null;
      // The row is measured once it's in the page.
      requestAnimationFrame(() =>
        untrack(() => {
          const page = props.pages[index];
          if (page && rows.get(index) === row && scroller()?.scrollTop === wanted.Top)
            scrollTo(row, page, wanted.Y);
        }),
      );
    }
    return () => {
      if (rows.get(index) === row) rows.delete(index);
    };
  };
  const cancelPending = () => {
    pending = null;
  };

  const setup = cleanupRef((node: HTMLDivElement) => {
    setScroller(node);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      const next = node.clientWidth;
      const first = untrack(width) === 0;
      setWidth(next);
      clearTimeout(timer);
      if (first) setSettledWidth(next);
      else timer = setTimeout(() => setSettledWidth(next), REPAINT_DELAY_MS);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  });
  // Pages are added a batch at a time, so a long document doesn't hold the page up.
  let batch: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(batch));
  createEffect(
    () => width() > 0 && mounted() < props.pages.length,
    (more) => {
      if (!more) return;
      const add = () => {
        const total = untrack(() => props.pages.length);
        const next = Math.min(total, untrack(mounted) + PAGES_ADDED);
        setMounted(next);
        if (next < total) batch = setTimeout(add);
      };
      batch = setTimeout(add);
      return () => clearTimeout(batch);
    },
  );
  const shown = () => (width() === 0 ? [] : props.pages.slice(0, mounted()));

  const onScroll = () => {
    const root = scroller()!;
    props.onScroll?.(root.scrollTop);
    const jump = jumpedTo;
    jumpedTo = null;
    if (jump !== null && Math.abs(root.scrollTop - jump) <= 1) return;
    if (!props.onPageChange) return;
    if (
      root.scrollHeight > root.clientHeight &&
      root.scrollTop + root.clientHeight >= root.scrollHeight - 1
    ) {
      props.onPageChange(shown().length - 1);
      return;
    }
    for (let index = 0; index < shown().length; index += 1) {
      const row = rows.get(index);
      if (row && row.offsetTop + row.offsetHeight > root.scrollTop + PAGE_MARGIN) {
        props.onPageChange(index);
        return;
      }
    }
  };
  return (
    <div
      ref={setup}
      tabindex={0}
      aria-keyshortcuts="Space Shift+Space"
      class="relative min-h-0 flex-1 overflow-auto bg-muted/60 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onWheel={cancelPending}
      onPointerDown={cancelPending}
      onKeyDown={(event) => {
        cancelPending();
        if (event.defaultPrevented || !isSelectAllKey(event, isMacPlatform(navigator.platform)))
          return;
        event.preventDefault();
        event.currentTarget.ownerDocument.getSelection()?.selectAllChildren(event.currentTarget);
      }}
      onScroll={onScroll}
    >
      <div class="flex flex-col items-center gap-4 py-6">
        <For each={shown()} keyed={false}>
          {(page, index) => (
            <OfficePage
              page={page()}
              label={`${props.noun} ${index + 1}`}
              index={index}
              scroller={untrack(scroller)!}
              scale={scaleAt(width(), page())}
              paintScale={scaleAt(settledWidth(), page())}
              paint={props.paint}
              overlay={props.overlay}
              footer={props.footer}
              register={register(index)}
              onError={props.onError}
            />
          )}
        </For>
      </div>
    </div>
  );
}
