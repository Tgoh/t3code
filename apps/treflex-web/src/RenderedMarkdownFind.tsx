import type { JSX } from "@solidjs/web";
import {
  countThreadSearchOccurrences,
  findThreadSearchOccurrences,
} from "@t3tools/shared/threadSearch";
import { createEffect, createMemo, createSignal, flush, Show, untrack } from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import Environment, { keybindings } from "./Environment";
import { collectFindRuns, findRunRange, type IFindRun, revealFolded } from "./findRuns";
import { ChevronDown, ChevronUp, X } from "./icons";
import { resolveShortcutCommand } from "./keybindings";
import { MarkdownFinding } from "./Markdown";
import {
  EMPTY_FIND_SEARCH,
  findCountAt,
  type FindMatch,
  formatThreadFindCount,
  stepFindMatch,
  withActiveFindMatch,
} from "./stockFiles";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";

// Follows apps/web/src/components/files/RenderedMarkdownFind.tsx.

const ROW_SELECTOR = "[data-markdown-find-row]";
const PANEL_SELECTOR = 'aside, [role="dialog"]';
const LABEL = "Find in file";
const SLICE_MS = 8;
const REVEAL_MARGIN_PX = 24;
// Blink rebuilds every registered range on a DOM or style change, so a row with more matches than
// this paints only the active one.
const MAX_PAINTED_PER_ROW = 2000;
const MAX_SCANNED_FOR_VIEW = 64;

/** One mounted row's matches, without an object for each: a dense row has too many. */
interface IRowMatches {
  Runs: readonly IFindRun[];
  /** Each match's offset in the text of its run. */
  Offsets: readonly number[];
  Lengths: readonly number[];
  /** The index of each run's first match. */
  RunStarts: readonly number[];
  Painted: readonly Range[];
}

function matchRange(matches: Omit<IRowMatches, "Painted">, index: number): Range | null {
  let low = 0;
  let high = matches.Runs.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (matches.RunStarts[mid]! <= index) low = mid;
    else high = mid - 1;
  }
  const run = matches.Runs[low];
  return run === undefined
    ? null
    : findRunRange(run, matches.Offsets[index]!, matches.Lengths[index]!);
}

function indexRow(row: Element, query: string): IRowMatches {
  const runs = collectFindRuns(row);
  const offsets: number[] = [];
  const lengths: number[] = [];
  const runStarts: number[] = [];
  for (const run of runs) {
    runStarts.push(offsets.length);
    for (const offset of findThreadSearchOccurrences(run.Text, query, lengths))
      offsets.push(offset);
  }
  const matches = { Runs: runs, Offsets: offsets, Lengths: lengths, RunStarts: runStarts };
  const painted =
    offsets.length > MAX_PAINTED_PER_ROW
      ? []
      : offsets.flatMap((_, index) => matchRange(matches, index) ?? []);
  return { ...matches, Painted: painted };
}

/** The first match whose bottom is below `top`, or the match count when there is none. */
function firstMatchBelow(matches: IRowMatches, top: number): number {
  const count = matches.Offsets.length;
  const rectOf = (index: number) => matchRange(matches, index)?.getBoundingClientRect();
  if (count <= MAX_SCANNED_FOR_VIEW) {
    for (let index = 0; index < count; index++)
      if ((rectOf(index)?.bottom ?? 0) > top) return index;
    return count;
  }
  // A hidden match, such as one in a diagram's source, has an empty box out of order.
  const firstShown = (index: number, end: number): [number, DOMRect | null] => {
    for (; index < end; index++) {
      const rect = rectOf(index);
      if (rect?.height) return [index, rect];
    }
    return [end, null];
  };
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const [probe, rect] = firstShown(mid, high);
    if (rect === null || rect.bottom > top) high = mid;
    else low = probe + 1;
  }
  return firstShown(low, count)[0];
}

/** Two previews share these, so each removes only its own ranges. */
function fileHighlights() {
  if (typeof Highlight === "undefined" || !("highlights" in CSS)) return null;
  const register = (name: string, priority: number) => {
    const held = CSS.highlights.get(name);
    if (held !== undefined) return held;
    const highlight = new Highlight();
    highlight.priority = priority;
    CSS.highlights.set(name, highlight);
    return highlight;
  };
  return { All: register("t3-file-find", 0), Active: register("t3-file-find-active", 1) };
}

/** Scrolls every scroller around a match, such as the file and a wide code block, to show it. */
function scrollRangeIntoView(range: Range, surface: HTMLElement) {
  for (
    let element = range.startContainer.parentElement;
    element !== null && element !== surface;
    element = element.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(element);
    const scrollsY = /auto|scroll/.test(overflowY) && element.scrollHeight > element.clientHeight;
    const scrollsX = /auto|scroll/.test(overflowX) && element.scrollWidth > element.clientWidth;
    if (!scrollsY && !scrollsX) continue;
    const match = range.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (
      scrollsY &&
      (match.top < box.top + REVEAL_MARGIN_PX || match.bottom > box.bottom - REVEAL_MARGIN_PX)
    )
      element.scrollTop += match.top - box.top - box.height / 3;
    if (scrollsX && (match.left < box.left || match.right > box.right))
      element.scrollLeft += match.left - box.left - box.width / 3;
  }
}

/**
 * Find for rendered Markdown. A searchable row is an element whose `data-markdown-find-row` is its
 * index. Mounted rows are searched in the DOM; `rowText` counts the others.
 */
export function RenderedMarkdownFind(props: {
  /** Changes when the text of the rows does. */
  content: unknown;
  rowCount: number;
  /** The shown text of a row that may be outside the DOM. Fixed for the mount. */
  rowText?: (row: number) => string;
  /** Mounts a row and brings it into view. */
  showRow?: (row: number) => void;
  /** More text is still to come, so counting waits for it. */
  loading?: boolean;
  children: JSX.Element;
}) {
  const environment = useProvider(Environment);
  const environmentKeybindings = useSelect(keybindings, environment);
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [search, setSearch] = createSignal(EMPTY_FIND_SEARCH);
  const content = createMemo(() => props.content);
  const rowCount = createMemo(() => props.rowCount);
  const searching = createMemo(() => open() && query() !== "" && props.loading !== true);
  const indexes = untrack(() => props.rowText) !== undefined;
  let surface!: HTMLDivElement;
  let bar: HTMLDivElement | undefined;
  let field: HTMLInputElement | undefined;
  let previousFocus: Element | null = null;
  // Set by the reader's own searches and steps: text that only changes must not scroll.
  let pendingReveal = false;
  let painter: { sync: () => void; firstInView: () => FindMatch } | null = null;

  const paint = (wanted: string, rows: number) => {
    const highlights = fileHighlights();
    const held = new Map<HTMLElement, IRowMatches>();
    const reported = new Map<number, number>();
    let active: { Row: HTMLElement; Index: number; Range: Range } | null = null;
    let requested: number | null = null;
    let frame: number | null = null;
    const rowIndex = (row: HTMLElement) => Number(row.dataset.markdownFindRow);
    const clearActive = () => {
      if (active !== null) highlights?.Active.delete(active.Range);
      active = null;
    };
    const drop = (row: HTMLElement) => {
      for (const range of held.get(row)?.Painted ?? []) highlights?.All.delete(range);
      if (active?.Row === row) clearActive();
      held.delete(row);
    };
    const sync = () => {
      const match = untrack(search).active;
      const row =
        match === null
          ? null
          : surface.querySelector<HTMLElement>(`[data-markdown-find-row="${match.row}"]`);
      const matches = row === null ? undefined : held.get(row);
      const index = Math.min(match?.occurrence ?? 0, (matches?.Offsets.length ?? 0) - 1);
      if (row === null || matches === undefined || index < 0) clearActive();
      else if (active?.Row !== row || active.Index !== index) {
        clearActive();
        const range = matchRange(matches, index);
        if (range !== null) {
          active = { Row: row, Index: index, Range: range };
          highlights?.Active.add(range);
        }
      }
      if (match === null || !pendingReveal) return;
      if (row === null) {
        if (requested === match.row) return;
        requested = match.row;
        untrack(() => props.showRow)?.(match.row);
        return;
      }
      requested = null;
      // Opening a fold changes the DOM, and the repaint after it comes back here.
      if (active === null || revealFolded(active.Range, surface)) return;
      pendingReveal = false;
      scrollRangeIntoView(active.Range, surface);
    };
    /** The first match in view, or the row after the mounted ones. */
    const firstInView = (): FindMatch => {
      const { top } = surface.getBoundingClientRect();
      let last = -1;
      for (const row of [...held.keys()].sort((a, b) => rowIndex(a) - rowIndex(b))) {
        last = rowIndex(row);
        if (row.getBoundingClientRect().bottom <= top) continue;
        const matches = held.get(row)!;
        const occurrence = firstMatchBelow(matches, top);
        if (occurrence < matches.Offsets.length) return { row: last, occurrence };
      }
      return { row: last + 1, occurrence: 0 };
    };
    const repaint = () => {
      frame = null;
      const mounted = new Set(surface.querySelectorAll<HTMLElement>(ROW_SELECTOR));
      for (const row of held.keys()) if (!mounted.has(row)) drop(row);
      const changed = new Map<number, number>();
      for (const row of mounted) {
        let matches = held.get(row);
        if (matches === undefined) {
          held.set(row, (matches = indexRow(row, wanted)));
          for (const range of matches.Painted) highlights?.All.add(range);
        }
        const count = matches.Offsets.length;
        const index = rowIndex(row);
        if (reported.get(index) === count) continue;
        reported.set(index, count);
        changed.set(index, count);
      }
      if (changed.size > 0) {
        const from = firstInView();
        setSearch((current) =>
          withActiveFindMatch(
            { ...current, measured: new Map([...current.measured, ...changed]) },
            from,
            rows,
            !indexes || current.indexed !== null,
          ),
        );
      }
      sync();
    };
    const observer = new MutationObserver((records) => {
      let changed = false;
      for (const { target, type } of records) {
        const element = target instanceof Element ? target : target.parentElement;
        const row = element?.closest<HTMLElement>(ROW_SELECTOR);
        if (row) drop(row);
        if (row || type === "childList") changed = true;
      }
      if (changed && frame === null) frame = requestAnimationFrame(repaint);
    });
    observer.observe(surface, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["hidden", "open", "data-wrap"],
    });
    painter = { sync, firstInView };
    repaint();
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      for (const row of held.keys()) drop(row);
      painter = null;
    };
  };

  /** Counts the rows outside the DOM a slice at a time, so typing stays responsive. */
  const count = async (wanted: string, rows: number, cancelled: () => boolean) => {
    const counts: number[] = [];
    let sliceEnd = performance.now() + SLICE_MS;
    for (let row = 0; row < rows; row++) {
      if (performance.now() > sliceEnd) {
        await new Promise((resolve) => setTimeout(resolve));
        if (cancelled()) return;
        sliceEnd = performance.now() + SLICE_MS;
      }
      counts.push(
        countThreadSearchOccurrences(
          untrack(() => props.rowText!(row)),
          wanted,
        ),
      );
    }
    const from = painter?.firstInView() ?? { row: 0, occurrence: 0 };
    setSearch((current) => withActiveFindMatch({ ...current, indexed: counts }, from, rows, true));
  };

  createEffect(
    () => {
      content();
      return searching() ? { Query: query(), Rows: rowCount() } : null;
    },
    (wanted) => {
      if (wanted === null) return;
      // An edit keeps the reader's place while the matches are counted again.
      setSearch((current) => ({ ...current, indexed: null, measured: new Map() }));
      let cancelled = false;
      const stop = paint(wanted.Query, wanted.Rows);
      if (indexes) void count(wanted.Query, wanted.Rows, () => cancelled);
      return () => {
        cancelled = true;
        stop();
      };
    },
  );
  createEffect(
    () => ({ Active: search().active, Reveal: search().revealId }),
    () => painter?.sync(),
  );

  const openFind = () => {
    // The bar unmounts on close, so focus in it is never the place to return to.
    if (bar?.contains(document.activeElement) !== true || !open())
      previousFocus = document.activeElement;
    setOpen(true);
    flush();
    field?.focus({ preventScroll: true });
    field?.select();
  };
  const closeFind = () => {
    pendingReveal = false;
    const target =
      previousFocus instanceof HTMLElement && previousFocus.isConnected
        ? previousFocus
        : surface.querySelector<HTMLElement>("[tabindex]");
    previousFocus = null;
    target?.focus({ preventScroll: true });
    setOpen(false);
    setQuery("");
    setSearch(EMPTY_FIND_SEARCH);
  };
  const step = (direction: 1 | -1) => {
    pendingReveal = true;
    setSearch((current) => ({
      ...current,
      active: stepFindMatch(current, direction, rowCount()),
      revealId: current.revealId + 1,
    }));
  };

  const listen = cleanupRef((element: HTMLDivElement) => {
    surface = element;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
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
      const panel = surface.closest(PANEL_SELECTOR);
      // The file tree is a panel of its own inside this one, with its own search.
      if (panel === null || document.activeElement?.closest(PANEL_SELECTOR) !== panel) return;
      event.preventDefault();
      event.stopPropagation();
      openFind();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  });

  const counting = () => props.loading === true || (indexes && search().indexed === null);
  const place = createMemo(() => {
    const held = search();
    let total = 0;
    let index = held.active?.occurrence ?? 0;
    for (let row = 0; row < rowCount(); row++) {
      const found = findCountAt(held, row);
      if (held.active !== null && row < held.active.row) index += found;
      total += found;
    }
    return { Total: total, Index: index };
  });
  const cannotStep = () => counting() || place().Total === 0;

  return (
    <div
      class="flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (!open() || event.key !== "Escape" || event.defaultPrevented) return;
        if (event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        closeFind();
      }}
    >
      <Show when={open()}>
        <div ref={(element) => (bar = element)} class="flex shrink-0 justify-end px-3 pt-2">
          <InputGroup
            variant="popover"
            size="lg"
            role="search"
            aria-label={LABEL}
            class="w-full max-w-80"
          >
            <InputGroupInput
              ref={(element: HTMLInputElement) => (field = element)}
              size="sm"
              type="text"
              role="searchbox"
              aria-label={LABEL}
              placeholder={LABEL}
              maxlength={200}
              spellcheck={false}
              autocomplete="off"
              value={query()}
              onInput={(event) => {
                pendingReveal = true;
                setQuery(event.currentTarget.value);
                setSearch(EMPTY_FIND_SEARCH);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                event.stopPropagation();
                if (!cannotStep()) step(event.shiftKey ? -1 : 1);
              }}
            />
            <InputGroupAddon align="inline-end" inset="pill">
              <Show when={query() !== ""}>
                <span
                  role="status"
                  class={[
                    "min-w-10 text-center text-xs tabular-nums",
                    cannotStep() && !counting() ? "text-destructive" : "text-muted-foreground",
                  ]}
                >
                  {counting() ? "Searching…" : formatThreadFindCount(place().Index, place().Total)}
                </span>
              </Show>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Previous match"
                disabled={cannotStep()}
                onClick={() => step(-1)}
              >
                <ChevronUp />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Next match"
                disabled={cannotStep()}
                onClick={() => step(1)}
              >
                <ChevronDown />
              </Button>
              <Button size="icon-xs" variant="ghost" aria-label="Close find" onClick={closeFind}>
                <X />
              </Button>
            </InputGroupAddon>
          </InputGroup>
        </div>
      </Show>
      <div
        ref={listen}
        class="flex min-h-0 min-w-0 flex-1 flex-col"
        // Turns on the highlight rules in styles.css, under this preview only.
        data-file-find-highlights={searching() ? "" : undefined}
      >
        <MarkdownFinding value={searching}>{props.children}</MarkdownFinding>
      </div>
    </div>
  );
}
