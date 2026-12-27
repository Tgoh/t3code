import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";

import { SurfaceAction } from "./FileHeader";
import { NOTICE, SUBHEADER } from "./fileSurface";
import { ChevronLeft, ChevronRight } from "./icons";
import { PREVIEW_PAGE_ROWS } from "./largeText";
import { columnName, type OfficeWorkerRequest, type OfficeWorkerResult } from "./officeStock";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { VirtualTable } from "./VirtualTable";

// Follows ExtendedOfficeViewer in apps/web/src/components/files/OfficeViewer.tsx.

type ISheets = Extract<OfficeWorkerResult, { type: "ods" }>["sheets"];
type IRows = readonly (readonly string[])[];

const counted = (count: number, noun: string) =>
  `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

function SheetTable(props: {
  name: string;
  sheet: ISheets[number];
  sheetIndex: number;
  positionKey: string;
  worker: Worker;
}) {
  const [pages, setPages] = createSignal<ReadonlyMap<number, IRows>>(
    new Map([[0, untrack(() => props.sheet.rows)]]),
  );
  const [copyText, setCopyText] = createSignal<string | null>(null);
  const requested = new Set([0]);
  const send = (message: OfficeWorkerRequest) => props.worker.postMessage(message, []);
  onSettled(() => {
    const { worker, sheetIndex } = untrack(() => ({
      worker: props.worker,
      sheetIndex: props.sheetIndex,
    }));
    const receive = ({ data }: MessageEvent<OfficeWorkerResult>) => {
      if (data.type === "sheet-copy" && data.sheet === sheetIndex) setCopyText(data.text);
      if (data.type === "sheet-page" && data.sheet === sheetIndex)
        setPages((held) => new Map(held).set(data.index, data.rows));
    };
    worker.addEventListener("message", receive);
    untrack(() => send({ type: "sheet-copy", sheet: sheetIndex }));
    return () => worker.removeEventListener("message", receive);
  });
  const header = createMemo(() =>
    Array.from({ length: props.sheet.columns }, (_, column) =>
      columnName(props.sheet.columnIndexes?.[column] ?? column),
    ),
  );
  const need = (page: number) => {
    if (requested.has(page) || page * PREVIEW_PAGE_ROWS >= props.sheet.rowCount) return;
    requested.add(page);
    send({ type: "sheet-page", sheet: props.sheetIndex, index: page });
  };
  return (
    <VirtualTable
      name={props.name}
      count={props.sheet.rowCount + 1}
      columns={props.sheet.columns}
      header={header()}
      evenColumns
      rowNumber={(index) => (props.sheet.rowIndexes?.[index - 1] ?? index - 1) + 1}
      row={(index) => {
        const at = index - 1;
        return pages().get(Math.floor(at / PREVIEW_PAGE_ROWS))?.[at % PREVIEW_PAGE_ROWS];
      }}
      onNeed={(page) => {
        // The table counts its header as a row, so its first row of a page ends the sheet's last.
        if (page > 0) need(page - 1);
        need(page);
      }}
      indexing={false}
      wrap={false}
      revealLine={null}
      revealId={0}
      revealedId={0}
      onRevealed={() => undefined}
      positionKey={`sheet-${props.sheetIndex}:${props.positionKey}`}
      onCopyAll={
        copyText() === null ? null : (clipboard) => clipboard.setData("text/plain", copyText()!)
      }
    />
  );
}

/** An OpenDocument spreadsheet's cell values. `worker` holds the rows past each sheet's first. */
export default function SheetValues(props: {
  sheets: ISheets;
  name: string;
  sizeBytes: number;
  positionKey: string;
  worker: Worker;
}) {
  const [index, setIndex] = createSignal(0);
  const nameOf = (at: number) => props.sheets[at]?.name ?? `Sheet ${at + 1}`;
  return (
    <Show when={props.sheets[index()]} keyed>
      {(sheet) => (
        <>
          <div class={SUBHEADER}>
            <SurfaceAction
              label="Previous sheet"
              disabled={index() === 0}
              onPress={() => setIndex(index() - 1)}
            >
              <ChevronLeft class="size-3.5" />
            </SurfaceAction>
            <div class="flex min-w-0 flex-1">
              <Select
                value={String(index())}
                onValueChange={(value) => {
                  if (value !== null) setIndex(Number(value));
                }}
              >
                <SelectTrigger size="compact" class="max-w-full" aria-label="Sheet">
                  <SelectValue>{nameOf(index())}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <For each={props.sheets}>
                    {(_, at) => <SelectItem value={String(at())}>{nameOf(at())}</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
            </div>
            <SurfaceAction
              label="Next sheet"
              disabled={index() + 1 >= props.sheets.length}
              onPress={() => setIndex(index() + 1)}
            >
              <ChevronRight class="size-3.5" />
            </SurfaceAction>
          </div>
          <div
            role="status"
            class="flex min-h-10 shrink-0 flex-wrap items-center border-b border-border/60 px-3 py-2 text-xs text-muted-foreground tabular-nums"
          >
            {[
              `Sheet ${index() + 1} of ${props.sheets.length}`,
              counted(sheet.rowCount, "row"),
              counted(sheet.columns, "column"),
              formatAttachmentSize(props.sizeBytes, undefined, undefined),
            ].join(" · ")}
          </div>
          <div role="status" class={NOTICE}>
            Cell values only. Charts, images, and formatting are not shown.
            {sheet.truncated ? " Limited to 500 rows and 50 columns." : ""}
          </div>
          <Show
            when={sheet.rowCount > 0}
            fallback={
              <p class="p-6 text-xs text-muted-foreground">
                {sheet.truncated
                  ? "This sheet has values beyond the previewed columns."
                  : "This sheet is empty."}
              </p>
            }
          >
            <SheetTable
              name={`${props.name}: ${nameOf(index())}`}
              sheet={sheet}
              sheetIndex={props.sheets.indexOf(sheet)}
              positionKey={props.positionKey}
              worker={props.worker}
            />
          </Show>
        </>
      )}
    </Show>
  );
}
