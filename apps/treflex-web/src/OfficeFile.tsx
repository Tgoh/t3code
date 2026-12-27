import { readFilePreviewSize } from "@t3tools/client-runtime/file-preview";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import type { AssetResource } from "@t3tools/contracts";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import {
  createEffect,
  createSignal,
  flush,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { FilePasswordPrompt } from "./FilePasswordPrompt";
import type { IOfficeKind } from "./filePreview";
import {
  NOTICE,
  SUBHEADER,
  SurfaceFailure,
  SurfaceLoading,
  useReconnects,
  useSignedMedia,
} from "./fileSurface";
import { errorText, failureText } from "./previewFailureText";
import {
  isPreviewError,
  officePreviewDownloadLimit,
  type OfficeWorkerRequest,
  type OfficeWorkerResult,
  readBoundedDocument,
  startOfficeWorker,
} from "./stockFiles";

const NotebookView = lazy(() => import("./NotebookView"));
const WordDocument = lazy(() => import("./WordDocument"));
const Spreadsheet = lazy(() => import("./Spreadsheet"));
const Presentation = lazy(() => import("./Presentation"));
const DocumentPages = lazy(() => import("./DocumentPages"));
const SheetValues = lazy(() => import("./SheetValues"));
const EpubView = lazy(() => import("./EpubView"));

// Follows OfficeFilePreview.tsx, ExtendedOfficeViewer in OfficeViewer.tsx and OpenXmlOfficeViewer.tsx,
// in apps/web/src/components/files.

const LOAD_TIMEOUT_MS = 30_000;

type INotebook = Extract<OfficeWorkerResult, { type: "notebook" }>;
/** A Word, Excel or PowerPoint file, cut down to stock's limits. */
type IPrepared = Extract<OfficeWorkerResult, { bytes: ArrayBuffer }>;
/** An OpenDocument text or presentation, or a rich text file. */
type IPages = Extract<OfficeWorkerResult, { type: "document" }>;
type ISheets = Extract<OfficeWorkerResult, { type: "ods" }>["sheets"];
type IBook = Extract<OfficeWorkerResult, { type: "epub" }>;

type IState =
  | { Kind: "loading" }
  | { Kind: "password"; Incorrect: boolean }
  | { Kind: "failed"; Message: string }
  /** `SizeBytes` is undefined while unknown. */
  | { Kind: "too-large"; Message: string; SizeBytes: number | undefined }
  | { Kind: "notebook"; Notebook: INotebook; SizeBytes: number }
  | { Kind: "document"; Document: IPrepared }
  | { Kind: "pages"; Pages: IPages; SizeBytes: number }
  | { Kind: "sheets"; Sheets: ISheets; SizeBytes: number; Worker: Worker }
  | { Kind: "book"; Book: IBook; SizeBytes: number; Worker: Worker };

function PreparedDocument(props: { document: IPrepared; onError: (cause: unknown) => void }) {
  const [details, setDetails] = createSignal("");
  return (
    <>
      <Show when={details() !== ""}>
        <div class={SUBHEADER}>
          <span class="text-xs text-muted-foreground" aria-live="polite">
            {props.document.type === "xlsx" ? details() : `${details()} · Fit to width`}
          </span>
        </div>
      </Show>
      <Show when={props.document.truncated}>
        <div role="status" class={NOTICE}>
          Preview limited. Save it or open it in another app to read the full document.
        </div>
      </Show>
      <Loading fallback={<SurfaceLoading />}>
        <Switch>
          <Match when={props.document.view}>
            {(view) => (
              <Spreadsheet
                bytes={props.document.bytes}
                view={view()}
                onDetails={setDetails}
                onError={props.onError}
              />
            )}
          </Match>
          <Match when={props.document.type === "docx"}>
            <WordDocument
              bytes={props.document.bytes}
              onDetails={setDetails}
              onError={props.onError}
            />
          </Match>
          <Match when={props.document.type === "pptx"}>
            <Presentation
              bytes={props.document.bytes}
              onDetails={setDetails}
              onError={props.onError}
            />
          </Match>
        </Switch>
      </Loading>
    </>
  );
}

/** One revision of a document. Remount it for another file or revision. */
function OfficeViewer(props: {
  src: string;
  name: string;
  kind: IOfficeKind;
  /** Undefined when unknown. */
  sizeBytes: number | undefined;
  /** The file is on this machine, so its size costs no transfer. */
  local: boolean;
  /** Counts returns of the connection: a document that hadn't loaded by then loads again. */
  reconnects: number;
  positionKey: string;
  /** Signs `src` again. */
  onRenew: () => Promise<void>;
}) {
  const [request, setRequest] = createSignal(
    untrack(() => ({ Src: props.src, Unlimited: props.local })),
  );
  const [state, setState] = createSignal<IState>({ Kind: "loading" });
  let unlock: ((password: string) => void) | null = null;

  createEffect(request, (asked) => {
    const controller = new AbortController();
    const worker = startOfficeWorker();
    const kind = untrack(() => props.kind);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      controller.abort();
      worker.terminate();
      clearTimeout(timeout);
    };
    const finish = (state: IState) => {
      if (controller.signal.aborted) return;
      setState(state);
      stop();
    };
    const fail = (message: string) => finish({ Kind: "failed", Message: message });
    const startTimeout = () => {
      timeout = setTimeout(
        () => fail("This document took too long to preview. Open it in another app."),
        LOAD_TIMEOUT_MS,
      );
    };
    const send = (message: OfficeWorkerRequest, transfer: Transferable[] = []) =>
      worker.postMessage(message, transfer);
    let sizeBytes = 0;
    worker.addEventListener("error", () =>
      fail("Could not load the Office viewer. Close the file and try again."),
    );
    worker.addEventListener("messageerror", () =>
      fail("Could not read the Office viewer response."),
    );
    worker.addEventListener("message", ({ data }: MessageEvent<OfficeWorkerResult>) => {
      if (controller.signal.aborted) return;
      if (data.type === "password") {
        clearTimeout(timeout);
        setState({ Kind: "password", Incorrect: data.incorrect });
      } else if (data.type === "error") fail(failureText(data));
      else if (data.type === "notebook")
        finish({ Kind: "notebook", Notebook: data, SizeBytes: sizeBytes });
      else if ("bytes" in data) finish({ Kind: "document", Document: data });
      else if (data.type === "document")
        finish({ Kind: "pages", Pages: data, SizeBytes: sizeBytes });
      else if (data.type === "ods") {
        clearTimeout(timeout);
        setState({ Kind: "sheets", Sheets: data.sheets, SizeBytes: sizeBytes, Worker: worker });
      } else if (data.type === "epub") {
        clearTimeout(timeout);
        setState({ Kind: "book", Book: data, SizeBytes: sizeBytes, Worker: worker });
      }
    });
    unlock = (password) => {
      setState({ Kind: "loading" });
      startTimeout();
      send({ type: "unlock", password });
    };
    const load = async () => {
      const bytes = await readBoundedDocument(
        asked.Src,
        controller.signal,
        asked.Unlimited ? Infinity : officePreviewDownloadLimit(kind),
        { sizeBytes: untrack(() => props.sizeBytes) },
      );
      if (controller.signal.aborted) return;
      if (asked.Unlimited) startTimeout();
      sizeBytes = bytes.byteLength;
      send({ type: "open", kind, bytes }, [bytes]);
    };
    const refuse = async (cause: unknown) => {
      if (controller.signal.aborted) return;
      const message = errorText(cause, "Could not read this file.");
      if (!isPreviewError(cause) || cause.code !== "document-too-large") {
        fail(message);
        return;
      }
      clearTimeout(timeout);
      const tooLarge = (size: number | undefined) =>
        setState({ Kind: "too-large", Message: message, SizeBytes: size });
      tooLarge(cause.sizeBytes);
      if (cause.sizeBytes !== undefined) return;
      const size = await readFilePreviewSize(asked.Src, controller.signal);
      if (size !== undefined && !controller.signal.aborted) tooLarge(size);
    };
    if (!asked.Unlimited) startTimeout();
    void load().catch(refuse);
    return () => {
      unlock = null;
      stop();
    };
  });

  const restart = async (unlimited: boolean) => {
    setState({ Kind: "loading" });
    await props.onRenew();
    flush();
    setRequest({ Src: props.src, Unlimited: unlimited });
  };
  createEffect(
    () => props.reconnects,
    () => {
      const { Kind: kind } = untrack(state);
      if (kind === "loading" || kind === "failed") void restart(untrack(request).Unlimited);
    },
    { defer: true },
  );
  const only = <K extends IState["Kind"]>(kind: K) => {
    const held = state();
    return held.Kind === kind ? (held as Extract<IState, { Kind: K }>) : null;
  };
  return (
    <Switch fallback={<SurfaceLoading />}>
      <Match when={only("too-large")}>
        {(held) => (
          <SurfaceFailure
            message={held().Message}
            detail={
              held().SizeBytes === undefined
                ? undefined
                : formatAttachmentSize(held().SizeBytes!, undefined, undefined)
            }
            action="Load anyway"
            onRetry={() => void restart(true)}
          />
        )}
      </Match>
      <Match when={only("failed")}>
        {(held) => (
          <div
            role="alert"
            class="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center"
          >
            <p class="text-sm font-medium">No preview for this file</p>
            <p class="max-w-sm text-xs leading-relaxed text-muted-foreground">
              {held().Message} Save it or open it in another app.
            </p>
          </div>
        )}
      </Match>
      <Match when={only("password")}>
        {(held) => (
          <FilePasswordPrompt
            incorrect={held().Incorrect}
            onSubmit={(password) => unlock?.(password)}
          />
        )}
      </Match>
      <Match when={only("notebook")}>
        {(held) => (
          <Loading fallback={<SurfaceLoading />}>
            <NotebookView
              notebook={untrack(held).Notebook}
              sizeBytes={held().SizeBytes}
              positionKey={props.positionKey}
            />
          </Loading>
        )}
      </Match>
      <Match when={only("pages")}>
        {(held) => (
          <Loading fallback={<SurfaceLoading />}>
            <DocumentPages document={held().Pages} name={props.name} sizeBytes={held().SizeBytes} />
          </Loading>
        )}
      </Match>
      <Match when={only("sheets")}>
        {(held) => (
          <Loading fallback={<SurfaceLoading />}>
            <SheetValues
              sheets={held().Sheets}
              name={props.name}
              sizeBytes={held().SizeBytes}
              positionKey={props.positionKey}
              worker={held().Worker}
            />
          </Loading>
        )}
      </Match>
      <Match when={only("book")}>
        {(held) => (
          <Loading fallback={<SurfaceLoading />}>
            <EpubView
              book={held().Book}
              name={props.name}
              sizeBytes={held().SizeBytes}
              worker={held().Worker}
            />
          </Loading>
        )}
      </Match>
      <Match when={only("document")?.Document} keyed>
        {(document) => (
          <PreparedDocument
            document={document}
            onError={(cause) => {
              if (only("document")?.Document !== document) return;
              const message = errorText(cause, "Could not render this Office document.");
              setState({ Kind: "failed", Message: message });
            }}
          />
        )}
      </Match>
    </Switch>
  );
}

export default function OfficeFile(props: {
  resource: AssetResource;
  name: string;
  kind: IOfficeKind;
  /** 0 when unknown. */
  sizeBytes: number;
  /** The workspace changes seen since the file opened; 0 for an attachment. */
  revision: number;
  positionKey: string;
}) {
  const { media, latest, revisionKey } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const reconnects = useReconnects();
  return (
    <Show
      when={!media.state.Failed}
      fallback={
        <SurfaceFailure message="This file is unavailable." onRetry={() => void media.retry()} />
      }
    >
      <Show when={latest() !== null} fallback={<SurfaceLoading />}>
        {/* A renewed URL for the same revision leaves the open document alone. */}
        <Show when={revisionKey() ?? "unknown"} keyed>
          {(_revision) => (
            <OfficeViewer
              src={latest() ?? ""}
              name={props.name}
              kind={props.kind}
              sizeBytes={props.sizeBytes === 0 ? undefined : props.sizeBytes}
              local={isLocalLoopbackHost(location.hostname)}
              reconnects={reconnects()}
              positionKey={props.positionKey}
              onRenew={async () => void (await media.reload())}
            />
          )}
        </Show>
      </Show>
    </Show>
  );
}
