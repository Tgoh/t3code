import { readFilePreviewSize } from "@t3tools/client-runtime/file-preview";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import type { AssetResource } from "@t3tools/contracts";
import { decodeFilePreviewText, filePreviewKind } from "@t3tools/shared/filePreview";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { textDirection } from "@t3tools/shared/textDirection";
import {
  createEffect,
  createSignal,
  flush,
  For,
  lazy,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { SurfaceAction } from "./FileHeader";
import { FilePasswordPrompt } from "./FilePasswordPrompt";
import type { IBinaryKind } from "./filePreview";
import {
  counted,
  NOTICE,
  selectContents,
  SourceView,
  SUBHEADER,
  SurfaceFailure,
  SurfaceLoading,
  useReconnects,
  useSignedMedia,
} from "./fileSurface";
import { ChevronLeft, ChevronRight, File, Folder } from "./icons";
import { errorText, failureText } from "./previewFailureText";
import { PreviewImage } from "./PreviewImage";
import { wordWrap } from "./Settings";
import {
  archiveImageUrl,
  type BinaryWorkerRequest,
  type BinaryWorkerResult,
  isPreviewError,
  loadBinaryProtocol,
  readBoundedDocument,
  startBinaryWorker,
} from "./stockFiles";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

// Follows BinaryViewer.tsx and BinaryFilePreview.tsx in apps/web/src/components/files.

const OPEN_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 15_000;
const TOOK_TOO_LONG = "This file took too long to preview. Close it and try again.";

type IArchive = Extract<BinaryWorkerResult, { type: "archive" }>;
type IDatabase = Extract<BinaryWorkerResult, { type: "sqlite" }>;
type IRows = Extract<BinaryWorkerResult, { type: "rows" }>;
type IEntry = Extract<BinaryWorkerResult, { type: "entry" }>;
type IProtocol = Awaited<ReturnType<typeof loadBinaryProtocol>>;
type IArchiveRow = ReturnType<IProtocol["listArchiveFolderRows"]>[number];

interface IFailure {
  Message: string;
  TooLarge: boolean;
  SizeBytes?: number | undefined;
}

const sizeText = (bytes: number) => formatAttachmentSize(bytes, undefined, undefined);

const TEXT_KINDS = new Set(["text", "markdown", "html", "mermaid", "ipynb", "rtf", "unsupported"]);

function textOf(entry: IEntry) {
  if (!TEXT_KINDS.has(filePreviewKind({ name: entry.path }))) return null;
  try {
    return decodeFilePreviewText(entry.bytes);
  } catch {
    return null;
  }
}

/** One file out of an archive. Nothing in it is opened as more than text or an image. */
function ArchiveFile(props: { entry: IEntry }) {
  const environment = useProvider(Environment);
  const wrap = useSelect(wordWrap, environment);
  const { entry, image, text } = untrack(() => {
    const isImage = filePreviewKind({ name: props.entry.path }) === "image";
    return {
      entry: props.entry,
      image: isImage ? archiveImageUrl(props.entry.path, props.entry.bytes) : null,
      text: textOf(props.entry),
    };
  });
  onCleanup(() => image?.revoke());
  if (image !== null) return <PreviewImage src={image.url} name={entry.path} />;
  if (text === null)
    return <SurfaceFailure message="Only UTF-8 text and images can be opened inside an archive." />;
  return (
    <>
      <Show when={text.truncated}>
        <div role="status" class={NOTICE}>
          Preview limited to the first 1 MB.
        </div>
      </Show>
      <SourceView
        name={entry.path}
        text={text.text}
        wrap={wrap()}
        revealLine={null}
        revealId={0}
        revealedId={0}
        onRevealed={() => undefined}
        positionKey={null}
      />
    </>
  );
}

function ArchiveList(props: {
  rows: readonly IArchiveRow[];
  folder: string;
  modified: (date: string | null) => string;
  ref: (list: HTMLDivElement) => void;
  onOpen: (row: IArchiveRow) => void;
}) {
  return (
    <div
      ref={(list: HTMLDivElement) => props.ref(list)}
      tabindex={-1}
      aria-keyshortcuts="Space Shift+Space"
      onKeyDown={(event) => selectContents(event, event.currentTarget)}
      class="scrollbar-gutter-both min-h-0 flex-1 overflow-auto outline-none"
    >
      <table aria-label="Archive entries" class="w-full border-separate border-spacing-0 text-xs">
        <thead class="sticky top-0 bg-background text-muted-foreground">
          <tr>
            <th scope="col" class="px-3 py-2 text-left font-normal">
              Name
            </th>
            <th scope="col" class="px-3 py-2 text-right font-normal">
              Size
            </th>
            <th scope="col" class="px-3 py-2 text-right font-normal">
              Modified
            </th>
          </tr>
        </thead>
        <tbody>
          <For each={props.rows}>
            {(row) => {
              const name = untrack(() => row.path.slice(props.folder.length));
              return (
                <tr class="hover:bg-muted/40">
                  <td class="max-w-0 border-b border-border/60">
                    <button
                      type="button"
                      class="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11"
                      onClick={() => props.onOpen(row)}
                    >
                      <Show
                        when={row.directory}
                        fallback={<File class="size-4 shrink-0 text-muted-foreground" />}
                      >
                        <Folder class="size-4 shrink-0 text-muted-foreground" />
                      </Show>
                      <span class="truncate" dir={textDirection(name)}>
                        {name}
                      </span>
                      <Show when={row.link}>
                        <span dir="ltr" class="min-w-0 shrink-[4] truncate text-muted-foreground">
                          → {row.link}
                        </span>
                      </Show>
                    </button>
                  </td>
                  <td class="w-20 border-b border-border/60 px-3 py-2 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                    {sizeText(row.size)}
                  </td>
                  <td class="w-28 border-b border-border/60 px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
                    {props.modified(row.modified)}
                  </td>
                </tr>
              );
            }}
          </For>
        </tbody>
      </table>
      <Show when={props.rows.length === 0}>
        <p class="p-6 text-xs text-muted-foreground">This folder is empty.</p>
      </Show>
    </div>
  );
}

function RowsTable(props: { name: string; rows: IRows }) {
  return (
    <div
      tabindex={0}
      aria-keyshortcuts="Space Shift+Space"
      onKeyDown={(event) => selectContents(event, event.currentTarget)}
      class="scrollbar-gutter-both min-h-0 flex-1 overflow-auto"
    >
      <table
        aria-label={`${props.name}: ${props.rows.table}`}
        class="min-w-full border-separate border-spacing-0 text-xs"
      >
        <thead class="sticky top-0 bg-background">
          <tr>
            <For each={props.rows.columns}>
              {(column) => (
                <th
                  scope="col"
                  class="border-r border-b border-border/60 px-3 py-2 text-left font-medium whitespace-nowrap"
                >
                  {column}
                </th>
              )}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={props.rows.rows} keyed={false}>
            {(row) => (
              <tr class="even:bg-muted/30">
                <For each={row()} keyed={false}>
                  {(cell) => {
                    const text = () => {
                      const value = cell();
                      return typeof value === "string"
                        ? value
                        : `[blob: ${value.blob} ${value.blob === 1 ? "byte" : "bytes"}]`;
                    };
                    return (
                      <td class="max-w-80 min-w-32 border-r border-b border-border/60 px-3 py-1.5 align-top break-words whitespace-pre-wrap tabular-nums">
                        {text()}
                      </td>
                    );
                  }}
                </For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
      <Show when={props.rows.rows.length === 0}>
        <p class="p-6 text-xs text-muted-foreground">This table is empty.</p>
      </Show>
    </div>
  );
}

interface IViewerProps {
  src: string;
  name: string;
  kind: IBinaryKind;
  /** Undefined when unknown. */
  sizeBytes: number | undefined;
  unlimited: boolean;
  /** Counts returns of the connection: a file that hadn't opened by then opens again. */
  reconnects: number;
  onRestart: (unlimited: boolean) => void;
}

/** One opening of an archive or database. Remount it to open the file again. */
function OpenedFile(props: IViewerProps & { protocol: IProtocol }) {
  const {
    BINARY_PREVIEW_MAX_BYTES,
    createArchiveModifiedDateFormatter,
    listArchiveFolderRows,
    SQLITE_PAGE_SIZE,
  } = untrack(() => props.protocol);
  const modified = createArchiveModifiedDateFormatter();
  const [archive, setArchive] = createSignal<IArchive | null>(null);
  const [database, setDatabase] = createSignal<IDatabase | null>(null);
  const [size, setSize] = createSignal<number | null>(null);
  const [folder, setFolder] = createSignal("");
  const [openPath, setOpenPath] = createSignal<string | null>(null);
  const [entry, setEntry] = createSignal<IEntry | null>(null);
  const [tableName, setTableName] = createSignal("");
  const [page, setPage] = createSignal(0);
  const [rows, setRows] = createSignal<IRows | null>(null);
  const [password, setPassword] = createSignal<{ Incorrect: boolean } | null>(null);
  const [failure, setFailure] = createSignal<IFailure | null>(null);
  const [busy, setBusy] = createSignal(true);
  const controller = new AbortController();
  let worker: Worker | null = null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let lastEntryId = 0;
  let activeEntryId: number | null = null;
  let header: HTMLDivElement | undefined;
  let list: HTMLDivElement | undefined;
  let listScrollTop = 0;

  const stop = () => {
    controller.abort();
    worker?.terminate();
    worker = null;
    activeEntryId = null;
    clearTimeout(timeout);
  };
  const fail = (failed: IFailure) => {
    if (controller.signal.aborted) return;
    stop();
    setFailure(failed);
    setBusy(false);
  };
  const failWith = (message: string) => fail({ Message: message, TooLarge: false });
  const startTimeout = (duration: number) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => failWith(TOOK_TOO_LONG), duration);
  };
  const send = (request: BinaryWorkerRequest) => {
    if (worker === null) {
      setFailure({ Message: TOOK_TOO_LONG, TooLarge: false });
      return;
    }
    setFailure(null);
    setBusy(true);
    startTimeout(REQUEST_TIMEOUT_MS);
    worker.postMessage(request, []);
  };
  const showRows = (table: string, at: number) => {
    setTableName(table);
    setPage(at);
    setRows(null);
    send({ type: "rows", table, page: at });
  };
  const receive = ({ data }: MessageEvent<BinaryWorkerResult>) => {
    if (controller.signal.aborted) return;
    if (data.type === "entry" || (data.type === "error" && data.id !== undefined)) {
      if (data.id !== activeEntryId) return;
      activeEntryId = null;
    }
    clearTimeout(timeout);
    setBusy(false);
    if (data.type === "password") setPassword({ Incorrect: data.incorrect });
    else if (data.type === "error")
      setFailure({
        Message: failureText(data),
        TooLarge: data.code === "document-too-large",
        SizeBytes: data.code === "document-too-large" ? data.sizeBytes : undefined,
      });
    else if (data.type === "archive") {
      setArchive(data);
      if (data.sizeBytes !== undefined) setSize(data.sizeBytes);
    } else if (data.type === "entry") setEntry(data);
    else if (data.type === "rows") setRows(data);
    else {
      setDatabase(data);
      if (data.tables[0]) showRows(data.tables[0].name, 0);
    }
  };

  // Read here because a conditional prop's first read makes a memo, which throws in onSettled.
  const { src, name, kind, sizeBytes, unlimited } = untrack(() => ({
    src: props.src,
    name: props.name,
    kind: props.kind,
    sizeBytes: props.sizeBytes,
    unlimited: props.unlimited,
  }));
  onSettled(() => {
    const opened = startBinaryWorker();
    worker = opened;
    opened.addEventListener("error", () =>
      failWith("Could not load the file viewer. Close it and try again."),
    );
    opened.addEventListener("message", receive);
    const limit = unlimited ? Infinity : BINARY_PREVIEW_MAX_BYTES;
    if (kind === "archive" && /\.dmg$/i.test(name)) {
      startTimeout(OPEN_TIMEOUT_MS);
      opened.postMessage(
        { type: "open", name, kind, src, fullDownloadLimit: limit } satisfies BinaryWorkerRequest,
        [],
      );
      return stop;
    }
    const load = async () => {
      const bytes = await readBoundedDocument(src, controller.signal, limit, { sizeBytes });
      if (controller.signal.aborted) return;
      if (unlimited) startTimeout(OPEN_TIMEOUT_MS);
      setSize(bytes.byteLength);
      opened.postMessage({ type: "open", name, kind, bytes } satisfies BinaryWorkerRequest, [
        bytes,
      ]);
    };
    const refuse = async (cause: unknown) => {
      if (controller.signal.aborted) return;
      const message = errorText(cause, "Could not read this file.");
      if (!isPreviewError(cause) || cause.code !== "document-too-large") return failWith(message);
      clearTimeout(timeout);
      const known = cause.sizeBytes ?? (await readFilePreviewSize(src, controller.signal));
      fail({ Message: message, TooLarge: true, SizeBytes: known });
    };
    if (!unlimited) startTimeout(OPEN_TIMEOUT_MS);
    void load().catch(refuse);
    return stop;
  });
  createEffect(
    () => props.reconnects,
    () => {
      const waiting = untrack(
        () =>
          archive() === null &&
          database() === null &&
          password() === null &&
          failure()?.TooLarge !== true,
      );
      if (waiting) untrack(() => props.onRestart(props.unlimited));
    },
    { defer: true },
  );

  const focusHeader = () =>
    header?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  const openRow = (row: IArchiveRow) => {
    if (row.directory) {
      setFolder(`${row.path}/`);
      flush();
      if (list) list.scrollTop = 0;
    } else {
      listScrollTop = list?.scrollTop ?? 0;
      activeEntryId = ++lastEntryId;
      setOpenPath(row.path);
      setEntry(null);
      send({ type: "entry", id: activeEntryId, path: row.entryPath });
      flush();
    }
    focusHeader();
  };
  const back = () => {
    const leavingFile = openPath() !== null;
    const next = leavingFile ? folder() : folder().replace(/(?:[^/]+)?\/$/, "");
    if (activeEntryId !== null) {
      worker?.postMessage(
        { type: "cancel-entry", id: activeEntryId } satisfies BinaryWorkerRequest,
        [],
      );
      activeEntryId = null;
      clearTimeout(timeout);
      setBusy(false);
    }
    setFailure(null);
    setEntry(null);
    setOpenPath(null);
    setFolder(next);
    flush();
    if (list) list.scrollTop = leavingFile ? listScrollTop : 0;
    if (next === "") list?.focus({ preventScroll: true });
  };

  const sizeSuffix = () => (size() === null ? "" : ` · ${sizeText(size()!)}`);
  const table = () => database()?.tables.find((held) => held.name === tableName());
  const pageText = (count: number) => {
    if (count === 0) return "0 rows";
    const first = page() * SQLITE_PAGE_SIZE + 1;
    const last = Math.min(count, (page() + 1) * SQLITE_PAGE_SIZE);
    return `${first.toLocaleString()}–${last.toLocaleString()} of ${count.toLocaleString()}`;
  };
  const tableLabel = (held: { name: string; count: number }) =>
    `${held.name} (${counted(held.count, "row")})`;
  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <Show when={archive()}>
        {(held) => {
          const heading = () => openPath() ?? (folder() || held().volume || "Archive contents");
          return (
            <div
              ref={(element: HTMLDivElement) => (header = element)}
              class={`${SUBHEADER} text-xs`}
            >
              <SurfaceAction
                label={openPath() === null ? "Parent folder" : "Back to archive"}
                disabled={openPath() === null && folder() === ""}
                onPress={back}
              >
                <ChevronLeft class="size-3.5" />
              </SurfaceAction>
              <span class="min-w-0 flex-1 truncate" dir={textDirection(heading())}>
                {heading()}
              </span>
              <span class="shrink-0 text-muted-foreground">
                {counted(held().entries.length, "entry", "entries")}
                {sizeSuffix()}
              </span>
            </div>
          );
        }}
      </Show>
      <Show when={table()}>
        {(held) => (
          <>
            <div class="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-border/60 px-3 py-1 text-xs">
              <div class="flex min-w-32 flex-1">
                <Select
                  value={tableName()}
                  onValueChange={(value) => {
                    if (!busy()) showRows(value, 0);
                  }}
                >
                  <SelectTrigger
                    size="xs"
                    class="max-w-full"
                    aria-label="Table"
                    aria-busy={busy() ? "true" : undefined}
                  >
                    <SelectValue>{tableLabel(held())}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <For each={database()?.tables}>
                      {(item) => <SelectItem value={item.name}>{tableLabel(item)}</SelectItem>}
                    </For>
                  </SelectPopup>
                </Select>
              </div>
              <SurfaceAction
                label="Previous rows"
                disabled={busy() || page() === 0}
                focusableWhenDisabled
                onPress={() => showRows(tableName(), page() - 1)}
              >
                <ChevronLeft class="size-3.5" />
              </SurfaceAction>
              <span class="shrink-0 tabular-nums" aria-live="polite">
                {pageText(held().count)}
              </span>
              <SurfaceAction
                label="Next rows"
                disabled={busy() || (page() + 1) * SQLITE_PAGE_SIZE >= held().count}
                focusableWhenDisabled
                onPress={() => showRows(tableName(), page() + 1)}
              >
                <ChevronRight class="size-3.5" />
              </SurfaceAction>
            </div>
            <div
              role="status"
              class="border-b border-border/60 px-3 py-2 text-xs text-muted-foreground tabular-nums"
            >
              {counted(held().count, "row")} ·{" "}
              {rows() ? counted(rows()!.columns.length, "column") : "… columns"}
              {sizeSuffix()}
            </div>
            <div role="status" class={NOTICE}>
              Read-only. Up to 50 columns and 1,024 characters per cell. Blob contents are omitted.
            </div>
          </>
        )}
      </Show>
      <Switch
        fallback={
          <p class="p-6 text-xs text-muted-foreground">This database has no readable tables.</p>
        }
      >
        <Match when={password()}>
          {(held) => (
            <FilePasswordPrompt
              incorrect={held().Incorrect}
              onSubmit={(value) => {
                setPassword(null);
                send({ type: "unlock", password: value });
              }}
            />
          )}
        </Match>
        <Match when={failure()}>
          {(held) => (
            <SurfaceFailure
              message={held().Message}
              detail={held().SizeBytes === undefined ? undefined : sizeText(held().SizeBytes!)}
              {...(held().TooLarge && { action: "Load anyway" })}
              onRetry={() => props.onRestart(held().TooLarge || props.unlimited)}
            />
          )}
        </Match>
        <Match when={busy()}>
          <SurfaceLoading />
        </Match>
        <Match when={entry()} keyed>
          {(held) => <ArchiveFile entry={held} />}
        </Match>
        <Match when={archive()}>
          {(held) => (
            <ArchiveList
              rows={listArchiveFolderRows(held().entries, folder())}
              folder={folder()}
              modified={modified}
              ref={(element) => (list = element)}
              onOpen={openRow}
            />
          )}
        </Match>
        <Match when={rows()}>{(held) => <RowsTable name={props.name} rows={held()} />}</Match>
      </Switch>
    </div>
  );
}

const BinaryViewer = lazy(async () => {
  const protocol = await loadBinaryProtocol();
  return { default: (props: IViewerProps) => <OpenedFile {...props} protocol={protocol} /> };
});

export default function BinaryFile(props: {
  resource: AssetResource;
  name: string;
  kind: IBinaryKind;
  /** 0 when unknown. */
  sizeBytes: number;
  /** The workspace changes seen since the file opened; 0 for an attachment. */
  revision: number;
}) {
  const { media, latest, revisionKey } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const reconnects = useReconnects();
  // A file on this machine costs no transfer, so its size isn't limited.
  const [opening, setOpening] = createSignal({ Unlimited: isLocalLoopbackHost(location.hostname) });
  const restart = async (unlimited: boolean) => {
    await media.reload();
    flush();
    setOpening({ Unlimited: unlimited });
  };
  return (
    <Show
      when={!media.state.Failed}
      fallback={
        <SurfaceFailure message="This file is unavailable." onRetry={() => void media.retry()} />
      }
    >
      <Show when={latest() !== null} fallback={<SurfaceLoading />}>
        {/* A renewed URL for the same revision leaves the open file alone. */}
        <Show when={revisionKey() ?? "unknown"} keyed>
          {(_revision) => (
            <Show when={opening()} keyed>
              {(held) => (
                <BinaryViewer
                  src={latest() ?? ""}
                  name={props.name}
                  kind={props.kind}
                  sizeBytes={props.sizeBytes === 0 ? undefined : props.sizeBytes}
                  unlimited={held.Unlimited}
                  reconnects={reconnects()}
                  onRestart={(unlimited) => void restart(unlimited)}
                />
              )}
            </Show>
          )}
        </Show>
      </Show>
    </Show>
  );
}
