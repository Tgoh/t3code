import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { createMemo, createSignal, onCleanup, onSettled, Show, untrack } from "solid-js";

import {
  FULL_TEXT_MAX_BYTES,
  type IDelimiter,
  type ILargeTextFailure,
  type ILargeTextRequest,
  type ILargeTextResult,
  LARGE_TEXT_FAILURES,
  LARGE_TEXT_MAX_COLUMNS,
  PREVIEW_PAGE_ROWS,
  textRows,
} from "./largeText";
import LargeTextWorker from "./largeText.worker.ts?worker";
import { NOTICE, SurfaceFailure, SurfaceLoading } from "./fileSurface";
import { Spinner } from "./ui/Spinner";
import { toastManager } from "./ui/toastStore";
import { VirtualTable } from "./VirtualTable";

// Follows apps/web/src/components/files/LargeTextViewer.tsx. The first megabyte is already here, so
// it stands in for stock's 16 KB range request while the worker indexes the file.

const HELD_PAGES = 12;

/** What Copy reads: the whole file's text, or a rejection saying why not yet. */
export interface ICopySource {
  current: (() => Promise<string>) | null;
}

export interface ILargeTextPosition {
  revealLine: number | null;
  revealId: number;
  revealedId: number | null;
  onRevealed: (id: number) => void;
  positionKey: string | null;
}

const plural = (count: number, noun: string) =>
  `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

/** Rows of a file as a table, or as plain lines with no `delimiter`. Fixed for the mount. */
export function LargeTextView(
  props: ILargeTextPosition & {
    name: string;
    /** The whole text, or with `src` its first part. */
    text: string;
    /** Where the worker downloads the whole file; null when `text` is all of it. */
    src: string | null;
    sizeBytes: number;
    delimiter: IDelimiter | null;
    wrap: boolean;
    /** The file is on this machine, so its size costs no transfer. */
    local: boolean;
    copy: ICopySource;
    onRetry: () => void;
  },
) {
  const { src, delimiter } = untrack(() => ({ src: props.src, delimiter: props.delimiter }));
  const first = createMemo(() => textRows(props.text, delimiter, src === null));
  const [index, setIndex] = createSignal<Extract<ILargeTextResult, { Type: "ready" }> | null>(null);
  const [pages, setPages] = createSignal<ReadonlyMap<number, string[][]>>(new Map());
  const [failure, setFailure] = createSignal<ILargeTextFailure | null>(null);

  const requested = new Set<number>();
  let worker: Worker | null = null;
  let copying: { resolve: (text: string) => void; reject: (cause: Error) => void } | null = null;
  const send = (request: ILargeTextRequest) => worker?.postMessage(request, []);
  const endCopy = (message: string) => {
    copying?.reject(new Error(message));
    copying = null;
  };
  const stop = () => {
    worker?.terminate();
    worker = null;
    requested.clear();
    endCopy("Preview closed.");
  };
  const receive = (result: ILargeTextResult) => {
    if (result.Type === "ready") setIndex(result);
    else if (result.Type === "copy") {
      copying?.resolve(result.Text);
      copying = null;
    } else if (result.Type === "error") {
      endCopy(LARGE_TEXT_FAILURES[result.Code]);
      if (result.During !== "copy") setFailure(result.Code);
    } else {
      requested.delete(result.Index);
      setPages((held) => {
        const next = new Map(held).set(result.Index, result.Rows);
        // Page 0 holds a table's header.
        if (next.size > HELD_PAGES) next.delete([...next.keys()].find((key) => key !== 0)!);
        return next;
      });
    }
  };
  const start = (allowLarge: boolean) => {
    stop();
    setFailure(null);
    worker = new LargeTextWorker();
    worker.addEventListener("message", (event: MessageEvent<ILargeTextResult>) =>
      receive(event.data),
    );
    worker.addEventListener("error", () => {
      endCopy("The text viewer stopped.");
      setFailure("read-failed");
    });
    send({
      Type: "open",
      Src: new URL(src!, location.href).href,
      SizeBytes: untrack(() => props.sizeBytes),
      AllowLarge: allowLarge,
      Delimiter: delimiter,
    });
  };

  const readWhole = (): Promise<string> => {
    if (src === null) return Promise.resolve(props.text);
    if (worker === null)
      return Promise.reject(new Error(LARGE_TEXT_FAILURES["document-unavailable"]));
    if (copying !== null) return Promise.reject(new Error("Another copy is in progress."));
    return new Promise((resolve, reject) => {
      copying = { resolve, reject };
      send({ Type: "copy" });
    });
  };
  onSettled(() => {
    if (src !== null) start(untrack(() => props.local));
    const { copy } = props;
    copy.current = readWhole;
    return () => {
      if (copy.current === readWhole) copy.current = null;
    };
  });
  onCleanup(stop);

  let staged: string | null = null;
  // A clipboard write has to start inside the copy event, before the worker has read the file.
  const copyAll = (clipboard: DataTransfer) => {
    const ready = src === null ? props.text : staged;
    if (ready !== null) {
      clipboard.setData("text/plain", ready);
      staged = null;
      return;
    }
    const text = readWhole();
    const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
    const written = navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })])
      : Promise.reject(new Error("Clipboard API unavailable."));
    void written.catch(async () => {
      try {
        staged = await text;
        toastManager.add({ type: "info", title: "File ready to copy. Press Copy again." });
      } catch (cause) {
        toastManager.add({
          type: "error",
          title: "Could not copy file",
          description: cause instanceof Error ? cause.message : "Try again.",
        });
      }
    });
    void blob.catch(() => undefined);
  };

  const row = (at: number): readonly string[] | undefined =>
    pages().get(Math.floor(at / PREVIEW_PAGE_ROWS))?.[at % PREVIEW_PAGE_ROWS] ?? first()[at];
  const indexing = () => src !== null && index() === null;
  const count = () => index()?.Count ?? first().length;
  const widest = createMemo(
    () => index()?.Columns ?? first().reduce((most, held) => Math.max(most, held.length), 1),
  );
  const columns = () => Math.min(LARGE_TEXT_MAX_COLUMNS, widest());
  const summary = () => {
    if (indexing()) return "";
    const bytes = index()?.SizeBytes ?? new TextEncoder().encode(props.text).length;
    const shape =
      delimiter === null
        ? plural(count(), "line")
        : `${plural(Math.max(0, count() - 1), "row")} · ${plural(count() === 0 ? 0 : widest(), "column")}`;
    return `${shape} · ${bytes === 0 ? "0 bytes" : formatAttachmentSize(bytes, undefined, undefined)}`;
  };
  return (
    <Show
      when={failure()}
      fallback={
        <Show when={count() > 0 || !indexing()} fallback={<SurfaceLoading />}>
          <div class="relative flex min-h-0 flex-1 flex-col">
            <div
              role="status"
              class="flex min-h-10 shrink-0 flex-wrap items-center border-b border-border/60 px-3 py-2 text-xs text-muted-foreground tabular-nums"
            >
              {summary()}
            </div>
            <Show when={indexing()}>
              <div class="pointer-events-none absolute right-4 bottom-3 z-20">
                <Spinner size="md" tone="muted" />
              </div>
            </Show>
            <Show when={widest() > LARGE_TEXT_MAX_COLUMNS}>
              <div role="status" class={NOTICE}>
                Showing the first 1,024 columns. Source and Save retain every column.
              </div>
            </Show>
            <Show
              when={count() > 0}
              fallback={
                <div class="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                  This file is empty.
                </div>
              }
            >
              <VirtualTable
                name={props.name}
                count={count()}
                columns={columns()}
                header={delimiter === null ? null : (row(0) ?? [])}
                row={row}
                onNeed={(page) => {
                  if (untrack(indexing) || requested.has(page)) return;
                  requested.add(page);
                  send({ Type: "page", Index: page });
                }}
                indexing={indexing()}
                wrap={props.wrap}
                revealLine={props.revealLine}
                revealId={props.revealId}
                revealedId={props.revealedId}
                onRevealed={props.onRevealed}
                positionKey={
                  props.positionKey === null
                    ? null
                    : `${delimiter === null ? "lines" : "table"}:${props.positionKey}`
                }
                onCopyAll={copyAll}
              />
            </Show>
          </div>
        </Show>
      }
    >
      {(code) => (
        <SurfaceFailure
          message={LARGE_TEXT_FAILURES[code()]}
          detail={
            code() === "document-too-large" && props.sizeBytes > 0
              ? formatAttachmentSize(props.sizeBytes, undefined, undefined)
              : undefined
          }
          {...(code() === "document-too-large"
            ? { action: "Load anyway", onRetry: () => start(true) }
            : { onRetry: props.onRetry })}
        />
      )}
    </Show>
  );
}

/** Whether the file goes to the worker's viewer rather than the main thread. */
export const needsWorker = (delimiter: IDelimiter | null, sizeBytes: number) =>
  delimiter !== null || sizeBytes > FULL_TEXT_MAX_BYTES;
