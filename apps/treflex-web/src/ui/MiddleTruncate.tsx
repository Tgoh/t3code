import { createMemo, Show } from "solid-js";

const DEFAULT_TAIL = 10;
const MAX_SEGMENT_TAIL = 16;
const MIN_WORD_TAIL = 4;
const WORD_BREAK = /[-_./]/;

let graphemes: Intl.Segmenter | undefined;
const graphemesOf = (value: string) => {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(graphemes.segment(value), (held) => held.segment);
};

// Follows splitForMiddleTruncate in apps/web/src/components/ui/middle-truncate.tsx.
/** Splits off the end that stays readable: the last path segment, or whole words of a long one. */
export function splitForMiddleTruncate(value: string): { Head: string; Tail: string } | null {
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

/** One line of text that gives way in the middle, so both of its ends stay readable. */
export function MiddleTruncate(props: { value: string }) {
  const split = createMemo(() => splitForMiddleTruncate(props.value));
  return (
    <Show when={split()} fallback={<span class="min-w-0 truncate">{props.value}</span>}>
      {(held) => (
        <span class="flex min-w-0 whitespace-nowrap">
          <span class="min-w-0 truncate whitespace-pre">{held().Head}</span>
          <span class="shrink-0 whitespace-pre">{held().Tail}</span>
        </span>
      )}
    </Show>
  );
}
