import { isMacPlatform } from "@t3tools/shared/keybindings";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js";

import { createPositionMemory, isSelectAllKey } from "./filePreview";
import { PREVIEW_PAGE_ROWS } from "./largeText";
import { rowTrack } from "./rowTrack";
import { cleanupRef } from "./ui/cleanupRef";

// Follows apps/web/src/components/files/VirtualTablePreview.tsx. One scroller moves both ways, with
// a sticky header, where stock nests two. Past WIDE_COLUMNS a cell shows one line, so a row's height
// needs no measuring of the columns that aren't mounted.

const WIDE_COLUMNS = 30;
const SAMPLE_ROWS = 20;
const MAX_PASSES = 12;

interface IRowPosition {
  Row: number;
  /** Pixels of the row above the top of the view. */
  Into: number;
}

const positions = createPositionMemory<IRowPosition>();

type ITarget = IRowPosition & { Align: "start" | "center" | "end"; Tries: number };

const SCROLL_KEYS = new Set([
  "Shift+ ",
  "Alt+ArrowDown",
  "Alt+ArrowUp",
  "Control+Home",
  "Control+End",
]);

export function VirtualTable(props: {
  name: string;
  /** Counts the header row, which is row 0. */
  count: number;
  columns: number;
  /** Null shows plain lines. */
  header: readonly string[] | null;
  /** Gives every column one width, instead of measuring what's in it. */
  evenColumns?: boolean;
  /** What a row is numbered, when that isn't its place in the table. */
  rowNumber?: (index: number) => number;
  row: (index: number) => readonly string[] | undefined;
  /** Asked for each page with a row on screen that `row` doesn't have. */
  onNeed: (page: number) => void;
  /** More rows may still come. */
  indexing: boolean;
  wrap: boolean;
  revealLine: number | null;
  revealId: number;
  revealedId: number | null;
  onRevealed: (id: number) => void;
  /** Names the file, so its reading position outlives the view; null forgets it. */
  positionKey: string | null;
  /** Copies the whole table; null copies the rows on screen, as the browser would. */
  onCopyAll: ((clipboard: DataTransfer) => void) | null;
}) {
  let scroller: HTMLDivElement | undefined;
  let track!: HTMLDivElement;
  let content!: HTMLDivElement;
  let measure: HTMLTableElement | undefined;
  const table = untrack(() => props.header !== null);
  const headerRows = table ? 1 : 0;
  // One line's height: the same calc(1.75rem+1px) the header and rows below are given.
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const rowPx = 1.75 * rem + 1;
  const headerPx = headerRows * rowPx;
  const wide = () => table && props.columns > WIDE_COLUMNS;

  const [size, setSize] = createSignal(
    { Width: 0, Height: 0 },
    { equals: (a, b) => a.Width === b.Width && a.Height === b.Height },
  );
  const numberPx = () => Math.max(3.5, 1 + 0.5 * String(props.count).length) * rem;
  const available = () => size().Width - numberPx();
  const [measured, setMeasured] = createSignal<readonly number[] | null>(null);
  const evenPx = () => Math.max(128, Math.min(320, available() / Math.min(props.columns, 6)));
  const widths = createMemo((): readonly number[] | null => {
    if (!table) return [];
    if (!wide() && props.evenColumns !== true) return measured();
    return Array.from({ length: props.columns }, evenPx);
  });
  const tableWidth = () =>
    Math.max(size().Width, numberPx() + (widths() ?? []).reduce((sum, width) => sum + width, 0));

  const [range, setRange] = createSignal(
    { First: headerRows, End: headerRows },
    { equals: (a, b) => a.First === b.First && a.End === b.End },
  );
  const indexes = createMemo(() => {
    const { First, End } = range();
    return Array.from(
      { length: Math.max(0, Math.min(End, props.count) - First) },
      (_, i) => First + i,
    );
  });
  const [columnRange, setColumnRange] = createSignal(
    { First: 0, End: 0 },
    { equals: (a, b) => a.First === b.First && a.End === b.End },
  );
  const shownColumns = createMemo(() => {
    if (!table) return [0];
    const { First, End } = wide() ? columnRange() : { First: 0, End: props.columns };
    return Array.from({ length: Math.min(End, props.columns) - First }, (_, i) => First + i);
  });
  const skippedPx = () => (wide() ? columnRange().First * evenPx() : 0);

  /** Where the track is scrolled to. `scrollTop` rounds, which on a scaled track is many rows. */
  let exact = 0;
  let target: ITarget | null = null;
  let anchor: IRowPosition | null = null;
  let moved = false;
  let disposed = false;
  let shape = "";

  const view = () => Math.max(0, untrack(size).Height - headerPx);
  const layout = () => rowTrack(untrack(() => props.count) - headerRows, view(), rowPx);
  const rowElement = (row: number) =>
    content.querySelector<HTMLElement>(`[data-preview-row="${row}"]`);
  const firstHeight = () => rowElement(untrack(range).First)?.offsetHeight || rowPx;
  const inTail = () => untrack(range).First - headerRows === layout().MaxFirst;
  /** Track pixels for one pixel of the rows on screen, above the tail, where they're equal. */
  const factor = () => (layout().Scale * rowPx) / firstHeight();
  /** The track position `delta` pixels of rows away. */
  const travel = (delta: number) => {
    const { MaxFirst, Scale } = layout();
    const tail = MaxFirst * Scale * rowPx;
    const room = inTail() ? tail - exact : (tail - exact) / factor();
    if (inTail()) return delta < room ? tail + (delta - room) * factor() : exact + delta;
    return delta > room ? tail + delta - room : exact + delta * factor();
  };

  const scrollTo = (top: number) => {
    if (scroller === undefined) return;
    exact = Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight));
    scroller.scrollTop = exact;
  };
  const showRows = () => {
    const { MaxFirst, Scale } = layout();
    const first = Math.min(MaxFirst, Math.floor(exact / Scale / rowPx)) + headerRows;
    setRange({ First: first, End: first + Math.ceil(view() / rowPx) + 1 });
    if (untrack(wide)) {
      const width = untrack(evenPx);
      const left = Math.max(0, Math.floor((scroller!.scrollLeft - untrack(numberPx)) / width));
      setColumnRange({ First: left, End: left + Math.ceil(untrack(size).Width / width) + 2 });
    }
    flush();
  };
  const place = () => {
    const { MaxFirst, Scale, Track } = layout();
    const at = exact / Scale / rowPx;
    const top = inTail()
      ? MaxFirst * Scale * rowPx
      : scroller!.scrollTop - (at % 1) * firstHeight();
    content.style.top = `${headerPx + top}px`;
    track.style.height = `${headerPx + (inTail() ? Math.max(Track, top + content.offsetHeight) : Track)}px`;
  };
  const readAnchor = (): IRowPosition | null => {
    const top = scroller!.getBoundingClientRect().top + headerPx;
    for (const row of content.querySelectorAll<HTMLElement>("[data-preview-row]")) {
      const bounds = row.getBoundingClientRect();
      if (bounds.bottom > top + 0.5)
        return { Row: Number(row.dataset.previewRow), Into: Math.max(0, top - bounds.top) };
    }
    return null;
  };
  /** Moves towards the target; true when the rows must be laid out again. */
  const approach = (): boolean => {
    if (target === null) return false;
    const last = untrack(() => props.count) - 1;
    if (target.Row > last && untrack(() => props.indexing)) return false;
    const { Into, Align } = target;
    const Row = Math.min(target.Row, last);
    const element = rowElement(Row);
    if (element !== null && untrack(() => props.row(Row)) === undefined) return false;
    if (target.Tries >= MAX_PASSES) {
      target = null;
      return false;
    }
    target.Tries += 1;
    const before = exact;
    if (element === null) {
      scrollTo((Row - headerRows) * rowPx * layout().Scale);
      return true;
    }
    const bounds = element.getBoundingClientRect();
    const top = scroller!.getBoundingClientRect().top + headerPx;
    const delta =
      Align === "start"
        ? bounds.top - top + Math.min(Into, bounds.height - 1)
        : Align === "center"
          ? bounds.top - top - Math.max(0, (view() - bounds.height) / 2)
          : bounds.bottom - top - view();
    if (Math.abs(delta) >= 1) scrollTo(travel(delta));
    if (Math.abs(delta) < 1 || exact === before) {
      target = null;
      return false;
    }
    return true;
  };
  const update = () => {
    if (disposed || scroller === undefined || untrack(size).Height === 0) return;
    const { MaxFirst, Scale } = layout();
    const next = `${MaxFirst}:${Scale}`;
    // The track was rescaled under the reader, so go back to the row that was on top.
    if (shape !== "" && next !== shape && target === null && anchor !== null && exact > 0)
      target = { ...anchor, Align: "start", Tries: 0 };
    shape = next;
    let again = true;
    while (again) {
      showRows();
      place();
      again = approach();
    }
    if (target === null) anchor = readAnchor();
  };
  // Effects can't flush, so theirs lay out just after them, still before the next paint.
  const updateSoon = () => queueMicrotask(update);

  const aim = (next: Omit<ITarget, "Tries">) => {
    target = { ...next, Tries: 0 };
    updateSoon();
  };
  const reader = () => {
    moved = true;
    target = null;
  };
  const kept = positions.get(untrack(() => props.positionKey));
  if (kept !== undefined) target = { ...kept, Align: "start", Tries: 0 };

  const scrollBy = (delta: number) => {
    scrollTo(travel(delta));
    update();
  };
  const attach = cleanupRef((node: HTMLDivElement) => {
    scroller = node;
    const observer = new ResizeObserver(() => {
      setSize({ Width: node.clientWidth, Height: node.clientHeight });
      updateSoon();
    });
    observer.observe(node);
    // Rows the track doesn't match in height would pass at the wrong speed.
    const wheel = (event: WheelEvent) => {
      reader();
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))
        return;
      if (Math.abs(factor() - 1) < 0.02) return;
      const unit = event.deltaMode === 1 ? rowPx : event.deltaMode === 2 ? view() : 1;
      event.preventDefault();
      scrollBy(event.deltaY * unit);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", wheel);
    };
  });
  const attachContent = cleanupRef((node: HTMLDivElement) => {
    content = node;
    const observer = new ResizeObserver(updateSoon);
    observer.observe(node);
    return () => observer.disconnect();
  });
  onCleanup(() => {
    disposed = true;
    if (moved && anchor !== null)
      positions.set(
        untrack(() => props.positionKey),
        anchor,
      );
  });

  createEffect(
    () => [size().Width, props.header, wide()] as const,
    ([width, , isWide]) => {
      if (width === 0 || isWide || measure === undefined) return;
      setMeasured(
        [...measure.querySelectorAll("thead th")].map((cell) => cell.getBoundingClientRect().width),
      );
    },
  );
  createEffect(
    () => [props.count, props.wrap, widths(), indexes().map((index) => props.row(index))],
    updateSoon,
  );
  createEffect(
    () => [
      ...new Set(
        indexes()
          .filter((index) => props.row(index) === undefined)
          .map((index) => Math.floor(index / PREVIEW_PAGE_ROWS)),
      ),
    ],
    (pages) => {
      for (const page of pages) props.onNeed(page);
    },
  );
  const revealRow = () =>
    props.revealLine === null ? null : Math.min(props.count, Math.max(1, props.revealLine)) - 1;
  createEffect(
    () => ({
      Row: revealRow(),
      Id: props.revealId,
      Known: !props.indexing || (props.revealLine ?? 0) <= props.count,
    }),
    ({ Row, Id, Known }) => {
      if (Row === null || !Known || Id === untrack(() => props.revealedId)) return;
      moved = true;
      aim({ Row, Into: 0, Align: "center" });
      props.onRevealed(Id);
    },
  );

  let allSelected = false;
  const onKeyDown = (event: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
    if (event.defaultPrevented) return;
    if (isSelectAllKey(event, isMacPlatform(navigator.platform))) {
      event.preventDefault();
      event.currentTarget.ownerDocument.getSelection()?.selectAllChildren(content);
      allSelected = true;
      return;
    }
    const modifiers =
      (event.altKey ? "Alt+" : "") +
      (event.ctrlKey ? "Control+" : "") +
      (event.metaKey ? "Meta+" : "") +
      (event.shiftKey ? "Shift+" : "");
    if (modifiers !== "" && !SCROLL_KEYS.has(modifiers + event.key)) return;
    const deltas: Record<string, number> = {
      ArrowDown: rowPx,
      ArrowUp: -rowPx,
      PageDown: view(),
      PageUp: -view(),
      " ": event.shiftKey ? -view() : view(),
    };
    const delta = deltas[event.key];
    if (delta === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    reader();
    if (delta !== undefined) scrollBy(delta);
    else if (event.key === "End") aim({ Row: props.count - 1, Into: 0, Align: "end" });
    else {
      scrollTo(0);
      update();
    }
  };

  const cellClass = () =>
    `shrink-0 border-r border-border/40 px-3 py-1.5 tabular-nums ${
      wide() ? "truncate whitespace-pre" : "break-words whitespace-pre-wrap"
    }`;
  const sample = createMemo(() => {
    const rows: (readonly string[])[] = [];
    for (let index = 1; index < Math.min(SAMPLE_ROWS, props.count); index += 1) {
      const row = props.row(index);
      if (row !== undefined) rows.push(row);
    }
    return rows;
  });

  return (
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <Show when={table && !wide() && props.evenColumns !== true && size().Width > 0}>
        <div class="invisible absolute size-0 overflow-hidden" aria-hidden="true">
          <table
            ref={(node) => (measure = node)}
            class="border-separate border-spacing-0 text-xs"
            style={{ width: `${Math.max(available(), props.columns * 128)}px` }}
          >
            <thead>
              <tr>
                <For each={Array.from({ length: props.columns }, (_, i) => i)}>
                  {(column) => (
                    <th class="max-w-80 min-w-32 px-3 py-1.5 text-left font-medium whitespace-nowrap">
                      {props.header?.[column]}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For each={untrack(sample)}>
                {(row) => (
                  <tr>
                    <For each={row}>
                      {(cell) => (
                        <td class="max-w-80 px-3 py-1.5 break-words whitespace-pre-wrap tabular-nums">
                          {cell}
                        </td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
      <div
        ref={attach}
        role={table ? "table" : "region"}
        aria-label={props.name}
        aria-rowcount={table ? props.count : undefined}
        aria-colcount={table ? props.columns : undefined}
        tabindex={0}
        class="min-h-0 flex-1 overflow-auto text-xs outline-none [overflow-anchor:none]"
        onScroll={(event) => {
          const at = event.currentTarget.scrollTop;
          if (Math.abs(at - exact) > 1) {
            const { MaxFirst, Scale } = layout();
            const end = event.currentTarget.scrollHeight - event.currentTarget.clientHeight;
            exact = at >= end - 1 ? Math.max(at, MaxFirst * Scale * rowPx) : at;
          }
          update();
        }}
        onPointerDown={() => {
          reader();
          allSelected = false;
        }}
        onTouchStart={reader}
        onKeyDown={onKeyDown}
        onCopy={(event) => {
          if (!allSelected || event.clipboardData === null || props.onCopyAll === null) return;
          event.preventDefault();
          props.onCopyAll(event.clipboardData);
        }}
      >
        <div
          ref={(node) => (track = node)}
          class="relative min-w-full"
          style={{ width: table ? `${tableWidth()}px` : "max-content" }}
        >
          <Show when={table}>
            <div
              role="row"
              class="sticky top-0 z-10 flex h-[calc(1.75rem+1px)] border-b border-border bg-background font-medium"
            >
              <div
                class="sticky left-0 z-10 shrink-0 border-r border-border bg-background"
                style={{ width: `${numberPx()}px` }}
              />
              <div class="shrink-0" style={{ width: `${skippedPx()}px` }} />
              <For each={widths() === null ? [] : shownColumns()}>
                {(column) => (
                  <div
                    role="columnheader"
                    aria-colindex={column + 1}
                    class="shrink-0 truncate border-r border-border/40 bg-muted/60 px-3 py-1.5 whitespace-pre"
                    style={{ width: `${widths()?.[column] ?? 0}px` }}
                    data-tip={props.header?.[column] || undefined}
                  >
                    {props.header?.[column]}
                  </div>
                )}
              </For>
            </div>
          </Show>
          <div
            ref={attachContent}
            class={`absolute ${table || props.wrap ? "inset-x-0" : "w-max min-w-full"}`}
          >
            <Show when={widths() !== null}>
              <For each={indexes()}>
                {(index) => (
                  <div
                    data-preview-row={index}
                    role={table ? "row" : undefined}
                    aria-rowindex={table ? index + 1 : undefined}
                    class={[
                      "flex min-h-[calc(1.75rem+1px)]",
                      table ? "border-b border-border/60" : "font-mono",
                      table && index % 2 === 0 ? "bg-muted/30" : "",
                      revealRow() === index ? "bg-primary/10" : "",
                    ].join(" ")}
                  >
                    <div
                      role={table ? "rowheader" : undefined}
                      class="sticky left-0 z-1 shrink-0 border-r border-border bg-background px-2 py-1.5 text-right text-muted-foreground tabular-nums select-none"
                      style={{ width: `${numberPx()}px` }}
                    >
                      {props.rowNumber?.(index) ?? index + 1 - headerRows}
                    </div>
                    <Show
                      when={table}
                      fallback={
                        <div
                          class={`min-w-0 flex-1 px-3 py-1.5 ${
                            props.wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre"
                          }`}
                        >
                          {props.row(index)?.[0]}
                        </div>
                      }
                    >
                      <div class="shrink-0" style={{ width: `${skippedPx()}px` }} />
                      <For each={shownColumns()}>
                        {(column) => (
                          <div
                            role="cell"
                            aria-colindex={column + 1}
                            class={cellClass()}
                            style={{ width: `${widths()?.[column] ?? 0}px` }}
                            data-tip={wide() ? props.row(index)?.[column] || undefined : undefined}
                          >
                            {props.row(index)?.[column]}
                          </div>
                        )}
                      </For>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>
      </div>
    </div>
  );
}
