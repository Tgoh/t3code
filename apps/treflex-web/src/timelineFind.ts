import {
  collectFindRuns,
  findHighlights,
  firstMatchBelow,
  type IRowMatches,
  matchRange,
  matchRuns,
  revealFolded,
} from "./findRuns";

// Follows useThreadFindHighlights and readThreadFindPosition in apps/web/src/components/chat.

const ROW_SELECTOR = "[data-find-row]";
const TEXT_SELECTOR = ".chat-markdown, [data-find-text]";

/** One match by its row, counted among the row's matches from the first. */
export interface IRowMatch {
  RowId: string;
  Occurrence: number;
}

/** A row's searched text, which leaves out its times, buttons and labels. */
const matchRow = (row: Element, query: string): IRowMatches =>
  matchRuns(
    [...row.querySelectorAll(TEXT_SELECTOR)]
      .filter((scope) => scope.parentElement?.closest(TEXT_SELECTOR) == null)
      .flatMap(collectFindRuns),
    query,
  );

/** Where a search from what's on screen starts, or null with no searched row there. */
export function findStart(scroller: HTMLElement, query: string): IRowMatch | null {
  const view = scroller.getBoundingClientRect();
  for (const row of scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
    const { top, bottom } = row.getBoundingClientRect();
    if (bottom <= view.top) continue;
    if (top >= view.bottom) return null;
    return {
      RowId: row.dataset["findRow"]!,
      Occurrence: firstMatchBelow(matchRow(row, query), view.top),
    };
  }
  return null;
}

export interface ITimelinePainter {
  /** Marks the match the reader is on. `reveal` scrolls to it too, once its row can show it. */
  select: (match: IRowMatch | null, reveal: boolean) => void;
  stop: () => void;
}

/**
 * Highlights a query in the rows within a screen of the view, as they scroll in and change.
 * `show` scrolls to a match, or to its row when the row's text doesn't have it.
 */
export function paintTimeline(
  scroller: HTMLElement,
  query: string,
  show: (target: Range | HTMLElement) => void,
): ITimelinePainter {
  const highlights = findHighlights("t3-thread-find");
  const held = new Map<HTMLElement, IRowMatches>();
  let selected: IRowMatch | null = null;
  let revealing = false;
  let active: { Row: HTMLElement; Index: number; Range: Range } | null = null;
  let frame: number | null = null;
  const clearActive = () => {
    if (active !== null) highlights?.Active.delete(active.Range);
    active = null;
  };
  const drop = (row: HTMLElement) => {
    for (const range of held.get(row)?.Painted ?? []) highlights?.All.delete(range);
    if (active?.Row === row) clearActive();
    held.delete(row);
  };
  const hold = (row: HTMLElement): IRowMatches => {
    let matches = held.get(row);
    if (matches === undefined) {
      held.set(row, (matches = matchRow(row, query)));
      for (const range of matches.Painted) highlights?.All.add(range);
    }
    return matches;
  };
  const sync = () => {
    const row =
      selected === null
        ? null
        : scroller.querySelector<HTMLElement>(`[data-find-row="${CSS.escape(selected.RowId)}"]`);
    if (selected === null || row === null) {
      clearActive();
      return;
    }
    const matches = hold(row);
    const index = Math.min(selected.Occurrence, matches.Offsets.length - 1);
    if (index < 0) clearActive();
    else if (active?.Row !== row || active.Index !== index) {
      clearActive();
      const range = matchRange(matches, index);
      if (range !== null) {
        active = { Row: row, Index: index, Range: range };
        highlights?.Active.add(range);
      }
    }
    if (!revealing) return;
    // Opening a fold changes the DOM, and the repaint after it comes back here.
    if (active !== null && revealFolded(active.Range, scroller)) return;
    revealing = false;
    show(active?.Range ?? row);
  };
  const repaint = () => {
    frame = null;
    const view = scroller.getBoundingClientRect();
    const near = new Set<HTMLElement>();
    for (const row of scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom > view.top - view.height && top < view.bottom + view.height) near.add(row);
    }
    for (const row of held.keys()) if (!near.has(row)) drop(row);
    for (const row of near) hold(row);
    sync();
  };
  const schedule = () => {
    frame ??= requestAnimationFrame(repaint);
  };
  const observer = new MutationObserver((records) => {
    let changed = false;
    for (const { target, type } of records) {
      const element = target instanceof Element ? target : target.parentElement;
      const row = element?.closest<HTMLElement>(ROW_SELECTOR);
      if (row) drop(row);
      if (row || type === "childList") changed = true;
    }
    if (changed) schedule();
  });
  observer.observe(scroller, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["hidden", "open", "data-wrap"],
  });
  scroller.addEventListener("scroll", schedule, { passive: true });
  repaint();
  return {
    select: (match, reveal) => {
      selected = match;
      if (reveal) revealing = match !== null;
      sync();
    },
    stop: () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", schedule);
      if (frame !== null) cancelAnimationFrame(frame);
      for (const row of held.keys()) drop(row);
    },
  };
}
