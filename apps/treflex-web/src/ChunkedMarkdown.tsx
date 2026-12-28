import {
  findFootnoteRefChunkIndex,
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  type MarkdownFootnotes,
  splitMarkdown,
  withMarkdownDefinitions,
} from "@t3tools/shared/markdownChunks";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import {
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
  useContext,
} from "solid-js";

import { OfferFocus } from "./fileFocus";
import { createPositionMemory } from "./filePreview";
import { Markdown, useFileLinkHost, useMathReader } from "./Markdown";
import { anchorIds, findAnchor, fragmentOf } from "./markdownAnchors";
import { openFragment, readMarkdownFile, shownMarkdownText } from "./markdownFile";
import { FRAGMENT_PREFIX, type IAnchor } from "./markdownFileTokens";
import { footnoteKey, type IFootnoteScope } from "./markdownFootnotes";
import { RenderedMarkdownFind } from "./RenderedMarkdownFind";
import { Spinner } from "./ui/Spinner";
import { cleanupRef } from "./ui/cleanupRef";

// Follows apps/web/src/components/files/ChunkedMarkdown.tsx, on an IntersectionObserver rather than
// a list library: a piece off screen is an empty box of its last height.

const ESTIMATED_LINE_PX = 24;
const AHEAD_PX = 1_500;

const FOOTNOTE_LINK = new RegExp(`^${FRAGMENT_PREFIX}fn(ref)?-(\\d+)(?:-(\\d+))?$`);

const positions = createPositionMemory<{ Piece: number; Into: number }>();

interface IPiece {
  Text: string;
  Lines: number;
  /** Null when the file's notes stay in their own pieces. */
  Notes: (() => IFootnoteScope) | null;
}

/** What find and links need to know of a piece, whether or not it's in the page. */
interface IPieceIndex {
  Shown: string;
  Anchors: readonly IAnchor[];
  Ids: readonly string[];
}

function footnoteScopes({ chunkRefs }: MarkdownFootnotes) {
  const defined = new Set(chunkRefs.flat().map(footnoteKey));
  return (piece: number): IFootnoteScope => ({
    Defined: defined,
    Prior: chunkRefs.slice(0, piece).flat().map(footnoteKey),
    Section: piece === chunkRefs.length,
  });
}

export default function ChunkedMarkdown(props: {
  text: string;
  loading: boolean;
  files: { Cwd: string | undefined; BaseDir: string | undefined };
  positionKey: string | null;
}) {
  const math = useMathReader(() => props.text, true);
  const split = createMemo(() => splitMarkdown(props.text, undefined, { math: math() !== null }));
  /** The file's notes, when they're split off, are the last piece. */
  const pieces = createMemo((): IPiece[] => {
    const { chunks, footnotes } = split();
    const scopeOf = footnotes === undefined ? null : footnoteScopes(footnotes);
    const held = chunks.map((chunk, index) => ({
      Text: chunk.text,
      Lines: chunk.lines,
      Notes: scopeOf === null ? null : () => scopeOf(index),
    }));
    if (footnotes === undefined || scopeOf === null || !footnotes.chunkRefs.some((refs) => refs[0]))
      return held;
    const { definitions } = footnotes;
    const Lines = definitions.split("\n").length;
    return [...held, { Text: definitions, Lines, Notes: () => scopeOf(chunks.length) }];
  });
  const sourceOf = (text: string) =>
    maskMarkdownFrontmatter(withMarkdownDefinitions(text, split().definitions));
  const host = useFileLinkHost();
  const indexed = new WeakMap<IPiece, IPieceIndex>();
  const indexOf = (piece: IPiece): IPieceIndex => {
    const held = indexed.get(piece);
    if (held !== undefined) return held;
    let index: IPieceIndex = { Shown: piece.Text, Anchors: [], Ids: [] };
    if (piece.Text.length <= LARGE_MARKDOWN_CHUNK_MAX_CHARS) {
      const source = sourceOf(piece.Text);
      const file = readMarkdownFile(source, piece.Notes?.(), math());
      const shown = shownMarkdownText(file, source, { ...props.files, Host: host() });
      index = { Shown: shown, Anchors: file.Anchors, Ids: file.Ids };
    }
    indexed.set(piece, index);
    return index;
  };
  const mounts = new Map<number, (near: boolean) => void>();
  const showPiece = (index: number) => {
    moved = true;
    mounts.get(index)?.(true);
    const element = scroller.querySelector<HTMLElement>(`[data-piece="${index}"]`);
    if (element !== null) scroller.scrollTop = element.offsetTop;
    return element;
  };
  const showPlace = (piece: number, id: string) => {
    const element = showPiece(piece);
    flush();
    [...(element?.querySelectorAll("[id]") ?? [])]
      .find((place) => place.id === id)
      ?.scrollIntoView({ block: "start" });
  };
  const followFragment = (href: string, piece: Element) => {
    const { footnotes } = split();
    const note = FOOTNOTE_LINK.exec(fragmentOf(href));
    if (note !== null) {
      // The piece has its own notes when they weren't split off.
      if (footnotes === undefined) return openFragment(href, piece);
      const last = pieces().length - 1;
      if (note[1] === undefined) return showPlace(last, note[0]);
      // A note can hold a reference too, which no piece of the body has.
      const from = findFootnoteRefChunkIndex(footnotes, Number(note[2]), Number(note[3] ?? 1));
      return showPlace(from ?? last, note[0]);
    }
    const places = pieces().flatMap((piece, index) => {
      const { Anchors, Ids } = indexOf(piece);
      return Anchors.map((anchor, at) => ({ Anchor: anchor, Piece: index, Id: Ids[at]! }));
    });
    // Repeated headings are numbered through the file, but each piece numbers its own.
    const place = places[findAnchor(anchorIds(places.map(({ Anchor }) => Anchor)), href)];
    if (place !== undefined) showPlace(place.Piece, place.Id);
  };
  let scroller!: HTMLDivElement;
  const offerFocus = useContext(OfferFocus);
  const attachScroller = cleanupRef((element: HTMLDivElement) => {
    scroller = element;
    return offerFocus?.(() => element.focus({ preventScroll: true }));
  });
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
          if (!entry.isIntersecting && selecting) continue;
          // Focus lost with its piece would take the find shortcut and the scrolling keys with it.
          if (!entry.isIntersecting && entry.target.contains(document.activeElement))
            scroller.focus({ preventScroll: true });
          watched.get(entry.target)?.(entry.isIntersecting);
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

  function Piece(own: { index: number; text: string; lines: number; notes: IPiece["Notes"] }) {
    const [near, setNear] = createSignal(false);
    const attach = cleanupRef((element: HTMLDivElement) => {
      watched.set(element, setNear);
      mounts.set(own.index, setNear);
      observer?.observe(element);
      resize?.observe(element);
      return () => {
        watched.delete(element);
        mounts.delete(own.index);
        observer?.unobserve(element);
        resize?.unobserve(element);
      };
    });
    const height = () => heights.get(own.index) ?? own.lines * ESTIMATED_LINE_PX;
    return (
      <div
        ref={attach}
        data-piece={own.index}
        data-markdown-find-row={near() ? own.index : undefined}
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
              text={sourceOf(own.text)}
              fromUser={false}
              files={{
                ...props.files,
                Read: (math) => readMarkdownFile(sourceOf(own.text), own.notes?.(), math),
                OpenFragment: followFragment,
              }}
            />
          </Show>
        </Show>
      </div>
    );
  }

  return (
    <RenderedMarkdownFind
      content={pieces()}
      rowCount={pieces().length}
      rowText={(row) => {
        const piece = pieces()[row];
        return piece === undefined ? "" : indexOf(piece).Shown;
      }}
      showRow={showPiece}
      loading={props.loading}
    >
      <div
        ref={attachScroller}
        class="relative min-h-0 flex-1 overflow-auto overscroll-contain py-5"
        onWheel={() => (moved = true)}
        onPointerDown={() => (moved = true)}
        onTouchStart={() => (moved = true)}
        onKeyDown={() => (moved = true)}
        tabindex={0}
      >
        <For each={pieces()} keyed={false}>
          {(piece, index) => (
            <Piece index={index} text={piece().Text} lines={piece().Lines} notes={piece().Notes} />
          )}
        </For>
        <Show when={props.loading}>
          <div class="flex justify-center py-4">
            <Spinner size="md" tone="muted" />
          </div>
        </Show>
      </div>
    </RenderedMarkdownFind>
  );
}
