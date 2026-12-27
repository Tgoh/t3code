import {
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  splitMarkdown,
  withMarkdownDefinitions,
} from "@t3tools/shared/markdownChunks";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";

import { createPositionMemory } from "./filePreview";
import { Markdown } from "./Markdown";
import { Spinner } from "./ui/Spinner";
import { cleanupRef } from "./ui/cleanupRef";

// Follows apps/web/src/components/files/ChunkedMarkdown.tsx, on an IntersectionObserver rather than
// a list library: a piece off screen is an empty box of its last height.

const ESTIMATED_LINE_PX = 24;
const AHEAD_PX = 1_500;

const positions = createPositionMemory<{ Piece: number; Into: number }>();

export default function ChunkedMarkdown(props: {
  text: string;
  loading: boolean;
  files: { Cwd: string | undefined; BaseDir: string | undefined };
  positionKey: string | null;
}) {
  const split = createMemo(() => splitMarkdown(props.text, undefined, { math: false }));
  /** This client shows a footnote's definition as text, so the ones split off go last. */
  const pieces = createMemo(() => {
    const { chunks, footnotes } = split();
    const held = chunks.map((chunk) => ({ Text: chunk.text, Lines: chunk.lines }));
    const notes = footnotes?.definitions;
    return notes ? [...held, { Text: notes, Lines: notes.split("\n").length }] : held;
  });
  let scroller!: HTMLDivElement;
  let moved = false;
  const heights = new Map<number, number>();
  const watched = new Map<Element, (near: boolean) => void>();
  let observer: IntersectionObserver | undefined;
  let resize: ResizeObserver | undefined;

  onSettled(() => {
    observer = new IntersectionObserver(
      (entries) => {
        const selecting = document.getSelection()?.isCollapsed === false;
        for (const entry of entries) {
          // A selection can start in a piece that has left the screen.
          if (entry.isIntersecting || !selecting) watched.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { root: scroller, rootMargin: `${AHEAD_PX}px 0px` },
    );
    // Safari has no scroll anchoring, so a piece above the view that turns out taller moves the text.
    const anchors = CSS.supports("overflow-anchor", "auto");
    resize = new ResizeObserver((entries) => {
      const top = scroller.getBoundingClientRect().top;
      let shift = 0;
      for (const { target } of entries) {
        const piece = Number((target as HTMLElement).dataset.piece);
        const bounds = target.getBoundingClientRect();
        const before = heights.get(piece);
        heights.set(piece, bounds.height);
        if (before !== undefined && bounds.top + before <= top) shift += bounds.height - before;
      }
      if (!anchors && shift !== 0) scroller.scrollTop += shift;
    });
    for (const element of watched.keys()) {
      observer.observe(element);
      resize.observe(element);
    }
    restore();
  });
  const kept = positions.get(untrack(() => props.positionKey));
  const restore = () => {
    if (kept === undefined || moved) return;
    const element = scroller.querySelector<HTMLElement>(`[data-piece="${kept.Piece}"]`);
    if (element !== null) scroller.scrollTop = element.offsetTop + kept.Into;
  };
  onCleanup(() => {
    observer?.disconnect();
    resize?.disconnect();
    if (!moved) return;
    const top = scroller.getBoundingClientRect().top;
    for (const element of scroller.querySelectorAll<HTMLElement>("[data-piece]")) {
      const bounds = element.getBoundingClientRect();
      if (bounds.bottom <= top) continue;
      positions.set(
        untrack(() => props.positionKey),
        { Piece: Number(element.dataset.piece), Into: top - bounds.top },
      );
      return;
    }
  });

  function Piece(own: { index: number; text: string; lines: number }) {
    const [near, setNear] = createSignal(false);
    const attach = cleanupRef((element: HTMLDivElement) => {
      watched.set(element, setNear);
      observer?.observe(element);
      resize?.observe(element);
      return () => {
        watched.delete(element);
        observer?.unobserve(element);
        resize?.unobserve(element);
      };
    });
    const height = () => heights.get(own.index) ?? own.lines * ESTIMATED_LINE_PX;
    return (
      <div
        ref={attach}
        data-piece={own.index}
        class="mx-auto max-w-4xl px-6 pb-5"
        style={{ height: near() ? undefined : `${height()}px` }}
      >
        <Show when={near()}>
          <Show
            when={own.text.length <= LARGE_MARKDOWN_CHUNK_MAX_CHARS}
            fallback={
              <pre class="overflow-x-auto font-mono text-xs whitespace-pre">{own.text}</pre>
            }
          >
            <Markdown
              text={maskMarkdownFrontmatter(withMarkdownDefinitions(own.text, split().definitions))}
              fromUser={false}
              files={props.files}
            />
          </Show>
        </Show>
      </div>
    );
  }

  return (
    <div
      ref={(node) => (scroller = node)}
      class="relative min-h-0 flex-1 overflow-auto overscroll-contain py-5"
      onWheel={() => (moved = true)}
      onPointerDown={() => (moved = true)}
      onTouchStart={() => (moved = true)}
      onKeyDown={() => (moved = true)}
      tabindex={0}
    >
      <For each={pieces()} keyed={false}>
        {(piece, index) => <Piece index={index} text={piece().Text} lines={piece().Lines} />}
      </For>
      <Show when={props.loading}>
        <div class="flex justify-center py-4">
          <Spinner size="md" tone="muted" />
        </div>
      </Show>
    </div>
  );
}
