import { textDirection } from "@t3tools/shared/textDirection";
import { createEffect, createMemo, Show } from "solid-js";

import { cleanupRef } from "./cleanupRef";

const DEFAULT_TAIL = 10;
const MAX_SEGMENT_TAIL = 16;
const MIN_WORD_TAIL = 4;
const WORD_BREAK = /[-_./]/;

let graphemes: Intl.Segmenter | undefined;
const graphemesOf = (value: string) => {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(graphemes.segment(value), (held) => held.segment);
};

interface ISplit {
  Head: string;
  Tail: string;
}

// Follows apps/web/src/components/ui/middle-truncate.tsx.
/** Splits off the end that stays readable: the last path segment, or whole words of a long one. */
export function splitForMiddleTruncate(value: string): ISplit | null {
  const chars = graphemesOf(value);
  const slash = chars.lastIndexOf("/");
  const segment = chars.length - slash - 1;
  const keep = slash > 0 && segment > 0 && segment <= MAX_SEGMENT_TAIL ? segment : DEFAULT_TAIL;
  if (chars.length <= keep + 4) return null;
  const startsWord = (index: number) => WORD_BREAK.test(chars[index - 1]!);
  let cut = chars.length - keep;
  if (!startsWord(cut)) {
    const shorter = [];
    for (let index = cut + 1; index <= chars.length - MIN_WORD_TAIL; index++) shorter.push(index);
    const longer = [];
    for (let index = cut - 1; index >= chars.length - MAX_SEGMENT_TAIL && index > 4; index--)
      longer.push(index);
    cut = [...shorter, ...longer].find(startsWord) ?? cut;
  }
  return { Head: chars.slice(0, cut).join(""), Tail: chars.slice(cut).join("") };
}

/** Collapses white space as CSS would; the parts are `pre` so a space at the cut survives. */
function collapse(split: ISplit): ISplit {
  const single = (text: string) => text.replace(/[ \t\n\r\f]+/g, " ");
  const Head = single(split.Head).replace(/^ /, "");
  const Tail = single(split.Tail).replace(/ $/, "");
  return { Head, Tail: Head.endsWith(" ") ? Tail.replace(/^ /, "") : Tail };
}

// Heads queued together are fitted together, all reads before all writes, so a list of them
// costs one layout.
const queued = new Set<HTMLElement>();
function scheduleFit(head: HTMLElement) {
  if (queued.size === 0) queueMicrotask(fitQueued);
  queued.add(head);
}

/**
 * Cuts an overflowing head after its last whole character and slides the tail over the gap.
 * Neither changes layout, so the head's size stays the width there is to fill.
 */
function fitQueued() {
  const heads = [...queued].filter((head) => head.isConnected);
  queued.clear();
  // The tail's ellipsis would keep a head that now fits overflowing.
  for (const head of heads) head.removeAttribute("data-overflow");
  const overflowing = heads.map((head) => head.scrollWidth > head.clientWidth);
  heads.forEach((head, index) => head.toggleAttribute("data-overflow", overflowing[index]));
  const slacks = heads.map((head, index) => (overflowing[index] ? slackOf(head) : 0));
  heads.forEach((head, index) => {
    const slack = slacks[index]!;
    head.style.clipPath = slack > 0 ? `inset(-0.25em ${slack}px -0.25em 0)` : "";
    const tail = head.nextElementSibling;
    if (tail instanceof HTMLElement) tail.style.translate = slack > 0 ? `-${slack}px 0` : "";
  });
}

function slackOf(head: HTMLElement): number {
  const text = head.firstChild;
  if (!(text instanceof Text)) return 0;
  const range = document.createRange();
  // Range rects shrink with an opening popup's scale, which ends without a resize.
  const { left, width } = head.getBoundingClientRect();
  const scale = width / head.clientWidth;
  if (!(scale > 0)) return 0;
  const widthTo = (end: number) => {
    range.setStart(text, 0);
    range.setEnd(text, end);
    return range.getBoundingClientRect().right - left;
  };
  const ends = [0];
  for (const part of graphemesOf(text.data)) ends.push(ends.at(-1)! + part.length);
  let fits = 0;
  let over = ends.length - 1;
  while (over - fits > 1) {
    const middle = (fits + over) >> 1;
    if (widthTo(ends[middle]!) <= width) fits = middle;
    else over = middle;
  }
  return Math.max(0, width - widthTo(ends[fits]!)) / scale;
}

let sizes: ResizeObserver | undefined;
const observed = (head: HTMLElement) => {
  sizes ??= new ResizeObserver((entries) => {
    for (const entry of entries) scheduleFit(entry.target as HTMLElement);
  });
  sizes.observe(head);
  return () => sizes?.unobserve(head);
};

/** The head and tail are flex items, so Chromium copies a line break between them. */
function copyInOneRun(event: ClipboardEvent & { currentTarget: HTMLElement }) {
  const selection = document.getSelection();
  if (selection?.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  if (!event.currentTarget.contains(range.commonAncestorContainer)) return;
  const text = range.toString();
  if (text === "") return;
  event.clipboardData?.setData("text/plain", text);
  event.preventDefault();
}

function SplitText(props: { split: ISplit }) {
  let head: HTMLSpanElement | undefined;
  const watch = cleanupRef(observed);
  // A new head can keep the same box, which the observer doesn't report.
  createEffect(
    () => props.split.Head,
    () => {
      if (head !== undefined) scheduleFit(head);
    },
  );
  return (
    <>
      <span
        ref={(element) => {
          head = element;
          watch(element);
        }}
        class="peer min-w-0 overflow-hidden whitespace-pre"
      >
        {props.split.Head}
      </span>
      <span class="shrink-0 whitespace-pre peer-data-overflow:before:content-['…']">
        {props.split.Tail}
      </span>
    </>
  );
}

const OVERFLOW = {
  default: "overflow-hidden",
  // The padding keeps descenders inside the box, so the cut doesn't clip them.
  "cap-aligned":
    "overflow-x-clip overflow-y-visible [&>span]:[text-box:trim-both_cap_alphabetic] [&>span]:-mb-1 [&>span]:pb-1 [&>span]:overflow-x-clip [&>span]:overflow-y-visible",
};

/** One line of text that gives way in the middle, so both of its ends stay readable. */
export function MiddleTruncate(props: {
  value: string;
  /** Off where something around it already shows the whole value. */
  showTitle?: boolean;
  /** Lines its capitals up with text in another font beside it. */
  variant?: "default" | "cap-aligned";
}) {
  const direction = () => textDirection(props.value);
  // The parts lie left to right, so right-to-left text is cut at its end instead.
  const split = createMemo(() => {
    const parts = direction() === "rtl" ? null : splitForMiddleTruncate(props.value);
    return parts === null ? null : collapse(parts);
  });
  return (
    <span
      class={`flex max-w-full min-w-0 whitespace-nowrap ${OVERFLOW[props.variant ?? "default"]}`}
      data-tip={props.showTitle === false ? undefined : props.value}
      onCopy={copyInOneRun}
    >
      <Show
        when={split()}
        fallback={
          <span class="min-w-0 truncate" dir={direction()}>
            {props.value}
          </span>
        }
      >
        {(held) => <SplitText split={held()} />}
      </Show>
    </span>
  );
}
