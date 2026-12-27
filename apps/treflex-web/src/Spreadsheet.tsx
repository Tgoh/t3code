import { textDirection } from "@t3tools/shared/textDirection";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";

import { NOTICE, SurfaceLoading } from "./fileSurface";
import {
  type CellAddr,
  columnName,
  createWorkerClient,
  lastCell,
  type OfficeWorkerResult,
  type Selection,
  type SheetMethods,
  type SheetTab,
  startSheetWorker,
} from "./officeStock";
import { type IOpenSheet, type IReaderCell, mountSheet } from "./sheetGrid";

// Follows apps/web/src/components/files/office/Spreadsheet.tsx.

export type IWorkbookView = NonNullable<
  Extract<OfficeWorkerResult, { bytes: ArrayBuffer }>["view"]
>;

const CANNOT_OPEN = "This sheet could not be opened.";

type IShown = IOpenSheet & { Tabs: readonly SheetTab[] };

interface ISelected {
  Sheet: number;
  Selection: Selection;
}

function SheetGrid(props: {
  opened: IOpenSheet;
  ref: (scroller: HTMLDivElement) => void;
  onSelect: (selected: ISelected) => void;
  onNavigate: (sheet: string, cell: CellAddr) => void;
}) {
  let scroller!: HTMLDivElement;
  let canvas!: HTMLCanvasElement;
  let spacer!: HTMLDivElement;
  let columnHeaders!: HTMLDivElement;
  let rowHeaders!: HTMLDivElement;
  const [notice, setNotice] = createSignal("");
  const [reader, setReader] = createSignal<readonly IReaderCell[]>([]);
  const [active, setActive] = createSignal<CellAddr>({ row: 0, col: 0 });
  const readerRows = createMemo(() => {
    const rows = new Map<number, IReaderCell[]>();
    for (const cell of reader()) {
      const row = rows.get(cell.Row);
      if (row) row.push(cell);
      else rows.set(cell.Row, [cell]);
    }
    return [...rows];
  });
  createEffect(
    () => props.opened,
    (opened) =>
      mountSheet(
        {
          Scroller: scroller,
          Canvas: canvas,
          Spacer: spacer,
          ColumnHeaders: columnHeaders,
          RowHeaders: rowHeaders,
        },
        opened,
        {
          onNotice: setNotice,
          onReader: setReader,
          onSelect: (selection) => {
            setActive(selection.focus);
            props.onSelect({ Sheet: opened.Layout.info.activeSheet, Selection: selection });
          },
          onNavigate: (sheet, cell) => props.onNavigate(sheet, cell),
        },
      ),
  );
  const info = () => props.opened.Layout.info;
  return (
    <div class="relative flex min-h-0 flex-1">
      <div
        ref={(element: HTMLDivElement) => {
          scroller = element;
          untrack(() => props.ref)(element);
        }}
        dir="ltr"
        tabindex={0}
        aria-keyshortcuts="Space Shift+Space"
        role="grid"
        aria-label={info().sheetNames[info().activeSheet]}
        data-sheet={info().activeSheet}
        aria-readonly="true"
        aria-multiselectable="true"
        aria-rowcount={lastCell.row + 1}
        aria-colcount={lastCell.col + 1}
        aria-activedescendant={`office-cell-${active().row}-${active().col}`}
        // The sheet is white in every theme, so its scrollbars keep the light theme's thumb.
        class="relative min-h-0 min-w-0 flex-1 overflow-auto bg-white scheme-light outline-none select-none [--app-scrollbar-thumb-hover:rgb(191_191_191)] [--app-scrollbar-thumb:rgb(217_217_217)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div
          ref={(element: HTMLDivElement) => (spacer = element)}
          aria-hidden="true"
          class="pointer-events-none absolute top-0 left-0"
        />
        <div aria-hidden="true" class="sticky top-0 left-0 h-0 w-0">
          <canvas
            ref={(element: HTMLCanvasElement) => (canvas = element)}
            class="absolute top-0 left-0 block max-w-none"
          />
          <div
            ref={(element: HTMLDivElement) => (columnHeaders = element)}
            class="absolute top-0 left-11 h-5 touch-none"
          />
          <div
            ref={(element: HTMLDivElement) => (rowHeaders = element)}
            class="absolute top-5 left-0 w-11 touch-none"
          />
        </div>
        <div class="sr-only">
          <For each={readerRows()} keyed={false}>
            {(entry) => (
              <div role="row" aria-rowindex={entry()[0] + 1}>
                <For each={entry()[1]} keyed={false}>
                  {(cell) => (
                    <span
                      role="gridcell"
                      id={`office-cell-${cell().Row}-${cell().Column}`}
                      aria-colindex={cell().Column + 1}
                      aria-label={`${columnName(cell().Column)}${cell().Row + 1}`}
                    >
                      {cell().Text}
                    </span>
                  )}
                </For>
              </div>
            )}
          </For>
        </div>
      </div>
      <Show when={notice() !== ""}>
        <div
          role="status"
          class="absolute inset-x-3 bottom-3 rounded-md bg-background p-2 text-xs text-foreground shadow-md"
        >
          {notice()}
        </div>
      </Show>
    </div>
  );
}

/** The sheet a workbook opens on, when not the one it was saved on. */
interface IResume {
  Sheet: number;
  Target: CellAddr | null;
  Error: string | null;
}

export default function Spreadsheet(props: {
  bytes: ArrayBuffer;
  view: IWorkbookView;
  onDetails: (details: string) => void;
  onError: (cause: unknown) => void;
}) {
  const [shown, setShown] = createSignal<IShown | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  /** Set to open the workbook again in a new worker, after one that stopped. */
  const [resume, setResume] = createSignal<IResume | null>(null);
  let scroller: HTMLDivElement | null = null;
  let selected: ISelected | null = null;
  let picking: AbortController | null = null;

  const gridFocused = () => scroller !== null && scroller.ownerDocument.activeElement === scroller;

  createEffect(resume, (wanted) => {
    const controller = new AbortController();
    const { signal } = controller;
    const { bytes: source, view } = untrack(() => ({ bytes: props.bytes, view: props.view }));
    const worker = startSheetWorker();
    const engine = createWorkerClient<SheetMethods>(worker);
    const fail = (cause: unknown) => {
      if (!signal.aborted) props.onError(cause);
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    const open = async () => {
      const bytes = source.slice(0);
      const workbook = await engine.call("open", { bytes, view }, { transfer: [bytes], signal });
      if (!workbook) throw new Error("This workbook has no visible sheets.");
      let layout = workbook.layout;
      let message = wanted?.Error ?? null;
      if (wanted && wanted.Sheet !== layout.info.activeSheet) {
        const switched = await engine
          .call("show", { sheet: wanted.Sheet }, { signal })
          .catch(() => null);
        if (signal.aborted) return;
        if (switched) layout = switched;
        else {
          message = CANNOT_OPEN;
          // The new worker stopped too: open once more on the sheet that needs no switch.
          if (engine.failed()) {
            setResume({ Sheet: layout.info.activeSheet, Target: null, Error: message });
            return;
          }
        }
      }
      if (signal.aborted) return;
      const sheet = layout.info.activeSheet;
      const target = wanted?.Sheet === sheet ? wanted.Target : null;
      // The sheet still on screen keeps its place and its selection.
      const kept = wanted && !target && scroller?.dataset.sheet === String(sheet);
      if (kept)
        layout = {
          ...layout,
          info: {
            ...layout.info,
            initialScrollX: scroller!.scrollLeft,
            initialScrollY: scroller!.scrollTop,
          },
        };
      setShown({
        Engine: engine,
        Tabs: workbook.tabs,
        Layout: layout,
        Target: target,
        Selection: kept && selected?.Sheet === sheet ? selected.Selection : null,
        Focus: target !== null && gridFocused(),
      });
      setError(message);
      const count = workbook.tabs.length;
      props.onDetails(`${count} ${count === 1 ? "sheet" : "sheets"}`);
    };
    void open().catch(fail);
    return () => {
      controller.abort();
      picking?.abort();
      engine.close();
    };
  });

  const show = async (sheet: number, target: CellAddr | null = null) => {
    const held = shown();
    if (held === null) return;
    picking?.abort();
    if (held.Engine.failed()) {
      setResume({ Sheet: sheet, Target: target, Error: null });
      return;
    }
    if (sheet === held.Layout.info.activeSheet) return;
    const controller = new AbortController();
    picking = controller;
    try {
      const layout = await held.Engine.call("show", { sheet }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setShown({
        ...held,
        Layout: layout,
        Target: target,
        Selection: null,
        Focus: target !== null && gridFocused(),
      });
      setError(null);
    } catch {
      if (controller.signal.aborted) return;
      setError(CANNOT_OPEN);
      if (held.Engine.failed())
        setResume({ Sheet: held.Layout.info.activeSheet, Target: null, Error: CANNOT_OPEN });
    }
  };
  const activeSheet = createMemo(() => shown()?.Layout.info.activeSheet ?? null);
  const onTabKeyDown = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing)
      return;
    const tabs = shown()?.Tabs ?? [];
    // Focus moves before the worker answers with the sheet.
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const current = buttons.findIndex((button) => button === event.target);
    const moves: Record<string, number> = {
      ArrowRight: (current + 1) % tabs.length,
      ArrowLeft: (current + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const tab = tabs[moves[event.key] ?? -1];
    if (!tab) return;
    event.preventDefault();
    void show(tab.index);
    buttons[moves[event.key]!]?.focus();
  };
  return (
    <Show when={shown() !== null} fallback={<SurfaceLoading />}>
      <Show when={error()}>
        {(message) => (
          <div role="status" class={NOTICE}>
            {message()}
          </div>
        )}
      </Show>
      {/* A string, because sheet 0 would hide the grid. */}
      <Show when={String(activeSheet())} keyed>
        {(_sheet) => (
          <SheetGrid
            opened={shown()!}
            ref={(element) => (scroller = element)}
            onSelect={(next) => (selected = next)}
            onNavigate={(name, cell) => {
              const tab = shown()?.Tabs.find(
                (held) => held.name.toLowerCase() === name.toLowerCase(),
              );
              if (tab) void show(tab.index, cell);
            }}
          />
        )}
      </Show>
      <div
        role="tablist"
        aria-label="Sheets"
        class="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-t border-border px-2"
        onKeyDown={onTabKeyDown}
      >
        <For each={shown()!.Tabs}>
          {(tab) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab.index === activeSheet() ? "true" : "false"}
              tabindex={tab.index === activeSheet() ? 0 : -1}
              onClick={() => void show(tab.index)}
              dir={textDirection(tab.name)}
              class="h-7 shrink-0 cursor-pointer rounded-md px-2.5 text-xs text-muted-foreground hover:bg-accent aria-selected:bg-accent aria-selected:text-foreground forced-colors:aria-selected:outline-2 forced-colors:aria-selected:-outline-offset-2 forced-colors:aria-selected:outline-solid forced-colors:aria-selected:focus-visible:outline-4 forced-colors:aria-selected:focus-visible:-outline-offset-4"
            >
              {tab.name}
            </button>
          )}
        </For>
      </div>
    </Show>
  );
}
