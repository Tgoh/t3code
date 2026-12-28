import {
  type AssetResource,
  AuthFilesystemWriteScope,
  sessionGrantsScope,
  ThreadId,
} from "@t3tools/contracts";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { fileBasename, isHostPath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import { Portal } from "@solidjs/web";
import {
  createMemo,
  createSignal,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
  untrack,
  useContext,
} from "solid-js";
import { useProvider, useSelect, useEntity, useDispatch } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment from "./Environment";
import { attachFileToDraft } from "./ComposerAttachments";
import { downloadUrl, fetchFile, useFileDownload, useFreshUrl } from "./fileDownload";
import { dropFileDraft, editFile, fileDraftKey, type IFileRef, saveOverDisk } from "./FileDrafts";
import { type createFileFocus, OfferFocus } from "./fileFocus";
import { FileHeader, SUBHEADER, SurfaceAction } from "./FileHeader";
import { useFieldVoice } from "./FieldDictation";
import type { IFileNotes } from "./FileCodeView";
import {
  beginNote,
  dropNote,
  finishNote,
  moveNotes,
  quoteLines,
  shownNotes,
  writeNote,
} from "./FileNotes";
import { type IFilePanel, type IFileRead, type IFileSource, reloadFile } from "./FilePanel";
import { FilePlace, MARKDOWN_PREFERENCE } from "./filePlace";
import {
  attachmentNeedsText,
  binaryKind,
  browserCanPlayAudio,
  offersWordWrap,
  isHtmlPreviewFile,
  isMarkdownPreviewFile,
  isMermaidPreviewFile,
  isPdfPreviewFile,
  type IRenderedMode,
  type IUnsupportedText,
  type IWorkspaceMediaKind,
  markdownBaseDir,
  noPreviewHint,
  officeKind,
  previewsFromUrl,
  draftFileResource,
  readErrorMessage,
  renderedToggleLabel,
  shownImage,
  workspaceMediaResource,
  followRevision,
  type IPlaybackSource,
  playerErrorFails,
  playerSource,
  videoFailed,
  workspaceCopyable,
  workspaceMediaKind,
} from "./filePreview";
import {
  type IQuoteLines,
  NOTICE,
  SourceView,
  SurfaceFailure,
  SurfaceLoading,
  useSignedMedia,
} from "./fileSurface";
import {
  Check,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Earth,
  Eye,
  MessageSquarePlus,
  RotateCw,
  Table2,
  TextWrap,
  TriangleAlert,
} from "./icons";
import { fileDelimiter, FULL_TEXT_MAX_BYTES, type IDelimiter } from "./largeText";
import type { ICopySource } from "./LargeTextView";
import { Markdown } from "./Markdown";
import { prepareVideoFirstFrame } from "./markdownImage";
import { openFragment, readMarkdownFile } from "./markdownFile";
import { type IMarkdownTaskRef, withMarkdownTaskChecked } from "./markdownTasks";
import { RenderedMarkdownFind } from "./RenderedMarkdownFind";
import { opensInBrowser, useBrowserTab } from "./openInBrowser";
import ThreadSession from "./ThreadSession";
import { Button } from "./ui/Button";
import { cancelDetachedMedia } from "./previewDom";
import { PreviewImage } from "./PreviewImage";
import { cleanupRef } from "./ui/cleanupRef";
import { ScrollArea } from "./ui/ScrollArea";
import { toastManager } from "./ui/toastStore";
import { fileSurfaceId } from "./RightPanel";
import { keepFile, removeContextRecord, settleFileReveal } from "./ThreadSession";
import { setPreferences } from "./Preferences";
import { wordWrap } from "./Settings";

// Follows apps/web/src/components/files/FilePreviewPanel.tsx, AttachmentFilePreview.tsx,
// fileSurfaceChrome.tsx and AudioPreview.tsx. Loaded with the first file,
// so Pierre's viewer stays out of the main bundle.

const LargeFile = lazy(() => import("./LargeFile"));
const HtmlFile = lazy(() => import("./HtmlFile"));
const FontFile = lazy(() => import("./FontFile"));
const MermaidFile = lazy(() => import("./MermaidFile"));
const PdfFile = lazy(() => import("./PdfFile"));
const OfficeFile = lazy(() => import("./OfficeFile"));
const BinaryFile = lazy(() => import("./BinaryFile"));
const LargeTextView = lazy(async () => ({
  default: (await import("./LargeTextView")).LargeTextView,
}));

const CRUMB_SEPARATOR = "mx-1 size-3.5 shrink-0 text-muted-foreground/60";
const COPIED_MS = 2_000;

const RENDER_PREFERENCE = {
  table: "RenderTable",
  html: "RenderHtml",
  mermaid: "RenderMermaid",
} as const satisfies Record<Exclude<IRenderedMode, "markdown">, string>;

/** Reads a large file's text from its viewer, which alone holds all of it. */
const readCopySource = (source: ICopySource) =>
  source.current?.() ??
  Promise.reject(new Error("Wait for the file to finish loading before copying."));

function CopyAction(props: { read: () => string | Promise<string> }) {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    try {
      if (!(await copyText(await props.read()))) throw new Error("Clipboard API unavailable.");
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: "Could not copy file",
        description: cause instanceof Error ? cause.message : "Try again.",
      });
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <SurfaceAction label={copied() ? "Copied" : "Copy contents"} onPress={() => void copy()}>
      <Show when={copied()} fallback={<Copy class="size-3.5" />}>
        <Check class="size-3.5" />
      </Show>
    </SurfaceAction>
  );
}

function RenderedToggle(props: { mode: IRenderedMode; rendered: boolean; onPress: () => void }) {
  return (
    <SurfaceAction
      label={renderedToggleLabel(props.mode, props.rendered)}
      pressed={props.rendered}
      onPress={props.onPress}
    >
      <Switch fallback={<Eye class="size-3.5" />}>
        <Match when={props.rendered}>
          <Code2 class="size-3.5" />
        </Match>
        <Match when={props.mode === "table"}>
          <Table2 class="size-3.5" />
        </Match>
      </Switch>
    </SurfaceAction>
  );
}

/** A CSV or TSV file whose whole text is here. */
function SmallTable(props: {
  name: string;
  text: string;
  delimiter: IDelimiter;
  positionKey: string | null;
}) {
  const copy: ICopySource = { current: null };
  return (
    <Loading fallback={<SurfaceLoading />}>
      <LargeTextView
        name={props.name}
        text={props.text}
        src={null}
        sizeBytes={0}
        delimiter={props.delimiter}
        wrap={false}
        local
        copy={copy}
        onRetry={() => undefined}
        revealLine={null}
        revealId={0}
        revealedId={0}
        onRevealed={() => undefined}
        positionKey={props.positionKey}
      />
    </Loading>
  );
}

function RenderedDiagram(props: {
  text: string;
  /** The whole file's size when `text` is only its first megabyte, else null. */
  cutFrom: number | null;
}) {
  return (
    <>
      <Show when={props.cutFrom !== null}>
        <div class={NOTICE}>
          Preview limited to the first 1 MB of a {props.cutFrom?.toLocaleString()} byte file.
        </div>
      </Show>
      <Loading fallback={<SurfaceLoading />}>
        <MermaidFile text={props.text} />
      </Loading>
    </>
  );
}

function RenderedMarkdown(props: {
  text: string;
  cwd: string | undefined;
  baseDir: string | undefined;
  onEdit?: ((text: string, base: string) => Promise<void>) | undefined;
}) {
  const toggleTask = (task: IMarkdownTaskRef, checked: boolean) => {
    const next = withMarkdownTaskChecked(props.text, task, checked, maskMarkdownFrontmatter);
    if (next === null || props.onEdit === undefined) return false;
    void props.onEdit(next, props.text);
    return true;
  };
  const offerFocus = useContext(OfferFocus);
  const attach = cleanupRef((element: HTMLDivElement) =>
    offerFocus?.(() =>
      element
        .closest<HTMLElement>("[data-slot=scroll-area-viewport]")
        ?.focus({ preventScroll: true }),
    ),
  );
  return (
    <RenderedMarkdownFind content={props.text} rowCount={1}>
      <ScrollArea class="min-h-0 flex-1" overlayScrollbars viewportTabIndex={0}>
        <div ref={attach} class="mx-auto max-w-4xl px-6 py-5" data-markdown-find-row="0">
          <Markdown
            text={maskMarkdownFrontmatter(props.text)}
            fromUser={false}
            files={{
              Cwd: props.cwd,
              BaseDir: props.baseDir,
              Read: (math) =>
                readMarkdownFile(maskMarkdownFrontmatter(props.text), undefined, math),
              OpenFragment: openFragment,
            }}
            onTask={untrack(() => props.onEdit) === undefined ? undefined : toggleTask}
          />
        </div>
      </ScrollArea>
    </RenderedMarkdownFind>
  );
}

type IMediaKind = IWorkspaceMediaKind;

// Follows WorkspaceImagePreview in apps/web/src/components/files/FilePreviewPanel.tsx.
function SignedImage(props: { resource: AssetResource; name: string; revision: number }) {
  const { media, latest } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const [shown] = createSignal<IPlaybackSource | null>((held) =>
    shownImage(held ?? null, latest(), media.state.FileRevision),
  );
  const src = () => shown()?.Src ?? null;
  const [erroredSrc, setErroredSrc] = createSignal<string | null>(null);
  const failed = () => media.state.Failed || (src() !== null && erroredSrc() === src());
  return (
    <Show
      when={!failed()}
      fallback={
        <SurfaceFailure
          message="Unable to load workspace image."
          onRetry={() => {
            setErroredSrc(null);
            void media.retry();
          }}
        />
      }
    >
      <Show when={src()} keyed fallback={<SurfaceLoading />}>
        {(shownSrc) => (
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
            <PreviewImage src={shownSrc} name={props.name} onError={media.failed} />
          </div>
        )}
      </Show>
    </Show>
  );
}

// Follows MediaVideoPlayer in apps/web/src/components/media/MediaVideoPlayer.tsx, as
// WorkspaceVideoPreview uses it.
function SignedVideo(props: { resource: AssetResource; name: string; revision: number }) {
  const { media, latest, revisionKey } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const [playing, setPlaying] = createSignal(false);
  // Written by the player's events, and moved on by a revision change while paused.
  const [playback, setPlayback] = createSignal<IPlaybackSource | null>((held) =>
    followRevision({
      held: held ?? null,
      latest: latest(),
      revision: revisionKey(),
      sourceFailed: media.state.Failed,
      playing: playing(),
    }),
  );
  const [failedSrc, setFailedSrc] = createSignal<string | null>(null);
  const [retrying, setRetrying] = createSignal(false);
  const [attempt, setAttempt] = createSignal(0);
  const src = () => playerSource(playback(), latest());
  const sourceRevision = () => {
    const held = playback();
    return held === null ? revisionKey() : held.Revision;
  };
  const failed = () => videoFailed(src(), failedSrc(), media.state.Failed);
  const retry = async () => {
    if (retrying()) return;
    setRetrying(true);
    await media.retry();
    if (media.state.Failed) setFailedSrc(src());
    else {
      setPlayback(null);
      setFailedSrc(null);
      setAttempt(attempt() + 1);
    }
    setRetrying(false);
  };
  const mount = createMemo(() => ({ Attempt: attempt() }));
  return (
    <div class="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
      <span class="relative flex h-full min-h-0 w-full max-w-5xl items-center justify-center align-middle">
        <Switch
          fallback={
            <span
              role="status"
              aria-label="Loading video"
              class="block aspect-video w-full rounded-lg bg-muted/60"
            />
          }
        >
          <Match when={failed()}>
            <span
              role="alert"
              class="flex aspect-video max-h-full w-full flex-col items-center justify-center gap-3 rounded-lg border border-border/40 bg-muted/40 p-4 text-center text-sm text-muted-foreground"
            >
              <span class="inline-flex items-center gap-1.5">
                <TriangleAlert aria-hidden="true" class="size-3.5 shrink-0" />
                {["Video unavailable", props.name].filter(Boolean).join(" · ")}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={retrying()}
                onClick={() => void retry()}
              >
                <RotateCw />
                {retrying() ? "Retrying…" : "Retry video"}
              </Button>
            </span>
          </Match>
          <Match when={src() !== null}>
            <Show when={mount()} keyed>
              {(_attempt) => (
                <video
                  ref={cleanupRef((video: HTMLVideoElement) => () => cancelDetachedMedia(video))}
                  src={src()!}
                  aria-label={props.name || "Video preview"}
                  controls
                  playsinline
                  preload="metadata"
                  class="aspect-auto max-h-full w-auto max-w-full bg-black object-contain"
                  onLoadedMetadata={(event) => {
                    prepareVideoFirstFrame(event.currentTarget);
                    const revision = sourceRevision();
                    if (revision !== null) setPlayback({ Src: src()!, Revision: revision });
                  }}
                  onPlay={() => {
                    setPlaying(true);
                    setPlayback({ Src: src()!, Revision: sourceRevision() });
                  }}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  onError={() => {
                    const shown = src()!;
                    setPlaying(false);
                    setPlayback(null);
                    if (playerErrorFails(shown, latest())) setFailedSrc(shown);
                  }}
                />
              )}
            </Show>
          </Match>
        </Switch>
      </span>
    </div>
  );
}

// Follows WorkspaceAudioPreview in apps/web/src/components/files/FilePreviewPanel.tsx and
// StandardAudioPreview in AudioPreview.tsx.
function SignedAudio(props: { resource: AssetResource; name: string; revision: number }) {
  const { media, latest, revisionKey } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const [playing, setPlaying] = createSignal(false);
  const [loaded, setLoaded] = createSignal<IPlaybackSource | null>((held) =>
    followRevision({
      held: held ?? null,
      latest: latest(),
      revision: revisionKey(),
      sourceFailed: false,
      playing: playing(),
    }),
  );
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const failed = () => media.state.Failed || (latest() !== null && failedUrl() === latest());
  const src = () => playerSource(loaded(), latest());
  return (
    <Show
      when={!failed()}
      fallback={
        <SurfaceFailure
          message="Unable to load audio."
          onRetry={() => {
            setFailedUrl(null);
            void media.retry();
          }}
        />
      }
    >
      <Show when={src() !== null} fallback={<SurfaceLoading />}>
        <div class="flex min-h-0 flex-1 items-center justify-center p-6">
          <audio
            ref={cleanupRef((audio: HTMLAudioElement) => () => cancelDetachedMedia(audio))}
            class="w-full max-w-xl"
            src={src()!}
            aria-label={props.name}
            controls
            preload="metadata"
            onLoadedMetadata={() => {
              const revision = revisionKey();
              if (revision !== null && loaded() === null)
                setLoaded({ Src: src()!, Revision: revision });
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() => {
              const shown = src()!;
              setPlaying(false);
              setLoaded(null);
              if (shown === latest()) setFailedUrl(shown);
            }}
          />
        </div>
      </Show>
    </Show>
  );
}

function SignedMedia(props: {
  kind: IMediaKind;
  resource: AssetResource;
  name: string;
  /** The workspace changes seen since the file opened; 0 for an attachment. */
  revision: number;
}) {
  return (
    <Switch>
      <Match when={props.kind === "image"}>
        <SignedImage resource={props.resource} name={props.name} revision={props.revision} />
      </Match>
      <Match when={props.kind === "video"}>
        <SignedVideo resource={props.resource} name={props.name} revision={props.revision} />
      </Match>
      <Match when={props.kind === "audio"}>
        <SignedAudio resource={props.resource} name={props.name} revision={props.revision} />
      </Match>
    </Switch>
  );
}

// Follows onAttachFile in apps/web/src/components/files/AttachmentFilePreview.tsx.
function AddToChatAction(props: { resource: AssetResource; name: string; mimeType: string }) {
  const sessionState = useEntity(useProvider(ThreadSession));
  const freshUrl = useFreshUrl();
  const [attaching, setAttaching] = createSignal(false);
  const attach = () => {
    const { name, mimeType: type, resource } = props;
    setAttaching(true);
    void attachFileToDraft(
      sessionState().ThreadId,
      async () => new File([await fetchFile(await freshUrl(resource))], name, { type }),
    ).finally(() => setAttaching(false));
  };
  return (
    <SurfaceAction label="Add to chat" disabled={attaching()} onPress={attach}>
      <MessageSquarePlus class="size-3.5" />
    </SurfaceAction>
  );
}

// Follows `save` in apps/web/src/components/files/AttachmentFilePreview.tsx.
function SaveAction(props: { resource: AssetResource; name: string }) {
  const freshUrl = useFreshUrl();
  const [saving, setSaving] = createSignal(false);
  const save = async () => {
    setSaving(true);
    try {
      await downloadUrl(await freshUrl(props.resource), props.name);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: "Could not save file",
        description: cause instanceof Error ? cause.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };
  return (
    <SurfaceAction
      label={saving() ? "Preparing file…" : "Save file"}
      disabled={saving()}
      onPress={() => void save()}
    >
      <Download class="size-3.5" />
    </SurfaceAction>
  );
}

function NoPreview(props: { name: string; unsupported: IUnsupportedText | null }) {
  return (
    <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
      <p class="text-sm font-medium">No preview for this file</p>
      <p class="max-w-sm text-xs leading-relaxed text-muted-foreground">
        {noPreviewHint(props.name, props.unsupported)}
      </p>
    </div>
  );
}

/** A file read from its signed URL: a sent attachment, or a workspace file the server won't read as text. */
function AttachmentView(props: {
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** The panel's header row, which takes the actions of a workspace file; an attachment has its own. */
  actionsSlot?: HTMLElement | null;
  sourceOnly?: boolean;
  resource: AssetResource;
  /** The workspace changes seen since the file opened; 0 for an attachment. */
  revision: number;
  read: IFileRead | null;
  onRetry: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentWordWrap = useSelect(wordWrap, environment);
  const kind = () => filePreviewKind({ name: props.name, mimeType: props.mimeType });
  const needsText = () => attachmentNeedsText(kind());
  const text = () => (props.read?.Kind === "attachment" ? props.read : null);
  const failure = () => (needsText() && props.read?.Kind === "failed" ? props.read.Message : null);
  const unsupported = () =>
    needsText() && props.read?.Kind === "unsupported" ? props.read.Code : null;
  const [rendered, setRendered] = createSignal(true);
  const [wrapOverride, setWrapOverride] = createSignal<boolean | null>(null);
  const wrap = () => wrapOverride() ?? environmentWordWrap();
  const delimiter = () => fileDelimiter(props.name, props.mimeType);
  const mode = (): IRenderedMode | null => {
    const shown = kind();
    if (props.sourceOnly === true) return null;
    if (shown === "markdown" || shown === "html" || shown === "mermaid") return shown;
    return delimiter() !== null && needsText() ? "table" : null;
  };
  const markdownRendered = () => mode() === "markdown" && rendered();
  const htmlRendered = () => mode() === "html" && rendered();
  const mermaidRendered = () => mode() === "mermaid" && rendered();
  const table = () => (mode() === "table" && rendered() ? delimiter() : null);
  const copy: ICopySource = { current: null };
  const download = (): AssetResource =>
    props.resource._tag === "attachment"
      ? { ...props.resource, disposition: "attachment" }
      : props.resource;
  const media = (): IMediaKind | null => {
    const shown = kind();
    if (shown === "audio") return browserCanPlayAudio(props) ? shown : null;
    return shown === "image" || shown === "video" ? shown : null;
  };
  const actions = () => (
    <>
      <Show when={mode()}>
        {(held) => (
          <RenderedToggle
            mode={held()}
            rendered={rendered()}
            onPress={() => setRendered(!rendered())}
          />
        )}
      </Show>
      <Show
        when={
          failure() === null &&
          text() !== null &&
          !markdownRendered() &&
          !htmlRendered() &&
          !mermaidRendered() &&
          table() === null
        }
      >
        <SurfaceAction
          label={wrap() ? "Disable word wrap" : "Enable word wrap"}
          pressed={wrap()}
          onPress={() => setWrapOverride(!wrap())}
        >
          <TextWrap class="size-3.5" />
        </SurfaceAction>
      </Show>
      <Show when={mermaidRendered() && text()?.Truncated ? null : text()}>
        {(held) => (
          <CopyAction read={() => (held().Truncated ? readCopySource(copy) : held().Text)} />
        )}
      </Show>
      <SaveAction resource={download()} name={props.name} />
      <Show when={props.resource._tag === "attachment"}>
        <AddToChatAction resource={download()} name={props.name} mimeType={props.mimeType} />
      </Show>
    </>
  );
  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <Show
        when={props.actionsSlot === undefined}
        fallback={
          <Show when={props.actionsSlot}>
            {(slot) => <Portal mount={slot()}>{actions()}</Portal>}
          </Show>
        }
      >
        <div class={SUBHEADER} data-surface-subheader>
          <div class="flex min-w-0 flex-1 items-center text-xs">
            <span class="shrink-0 px-0.5 text-muted-foreground">Attachment</span>
            <ChevronRight class={CRUMB_SEPARATOR} />
            <span aria-current="page" class="min-w-0 truncate px-0.5 font-medium text-foreground">
              {props.name}
            </span>
            <Show when={props.sizeBytes > 0}>
              <span class="ml-2 shrink-0 text-muted-foreground">
                {formatAttachmentSize(props.sizeBytes, undefined, undefined)}
              </span>
            </Show>
          </div>
          {actions()}
        </div>
      </Show>
      <Switch fallback={<NoPreview name={props.name} unsupported={unsupported()} />}>
        <Match when={htmlRendered()}>
          <Loading fallback={<SurfaceLoading />}>
            <HtmlFile
              resource={props.resource}
              title={props.name}
              revision={props.revision}
              positionKey={null}
            />
          </Loading>
        </Match>
        <Match when={kind() === "font"}>
          <Loading fallback={<SurfaceLoading />}>
            <FontFile resource={props.resource} name={props.name} revision={props.revision} />
          </Loading>
        </Match>
        <Match when={kind() === "pdf"}>
          <Loading fallback={<SurfaceLoading />}>
            <PdfFile
              resource={props.resource}
              title={props.name}
              revision={props.revision}
              positionKey={JSON.stringify(props.resource)}
            />
          </Loading>
        </Match>
        <Match when={officeKind(props)} keyed>
          {(office) => (
            <Loading fallback={<SurfaceLoading />}>
              <OfficeFile
                resource={props.resource}
                name={props.name}
                kind={office}
                sizeBytes={props.sizeBytes}
                revision={props.revision}
                positionKey={JSON.stringify(props.resource)}
              />
            </Loading>
          )}
        </Match>
        <Match when={binaryKind(props)} keyed>
          {(binary) => (
            <Loading fallback={<SurfaceLoading />}>
              <BinaryFile
                resource={props.resource}
                name={props.name}
                kind={binary}
                sizeBytes={props.sizeBytes}
                revision={props.revision}
              />
            </Loading>
          )}
        </Match>
        <Match when={failure()}>
          {(message) => <SurfaceFailure message={message()} onRetry={props.onRetry} />}
        </Match>
        <Match when={needsText() && text() === null && unsupported() === null}>
          <SurfaceLoading />
        </Match>
        <Match when={mermaidRendered() ? text() : null}>
          {(held) => (
            <RenderedDiagram
              text={held().Text}
              cutFrom={held().Truncated ? props.sizeBytes : null}
            />
          )}
        </Match>
        <Match when={text()?.Truncated ? text() : null}>
          {(held) => (
            <Loading fallback={<SurfaceLoading />}>
              <LargeFile
                resource={props.resource}
                revision={props.revision}
                name={props.name}
                text={held().Text}
                sizeBytes={props.sizeBytes}
                delimiter={table()}
                markdown={markdownRendered() ? { Cwd: undefined, BaseDir: undefined } : null}
                wrap={wrap()}
                copy={copy}
                revealLine={null}
                revealId={0}
                revealedId={0}
                onRevealed={() => undefined}
                positionKey={null}
              />
            </Loading>
          )}
        </Match>
        <Match when={text()}>
          {(held) => (
            <Switch
              fallback={
                <SourceView
                  name={props.name}
                  text={held().Text}
                  wrap={wrap()}
                  revealLine={null}
                  revealId={0}
                  revealedId={0}
                  onRevealed={() => undefined}
                  positionKey={null}
                />
              }
            >
              <Match when={markdownRendered()}>
                <RenderedMarkdown text={held().Text} cwd={undefined} baseDir={undefined} />
              </Match>
              <Match when={table()}>
                {(separator) => (
                  <SmallTable
                    name={props.name}
                    text={held().Text}
                    delimiter={separator()}
                    positionKey={null}
                  />
                )}
              </Match>
            </Switch>
          )}
        </Match>
        <Match when={media()}>
          {(held) => (
            <SignedMedia kind={held()} resource={props.resource} name={props.name} revision={0} />
          )}
        </Match>
      </Switch>
    </div>
  );
}

function WorkspaceFile(props: {
  panel: IFilePanel;
  source: Extract<IFileSource, { Kind: "workspace" }>;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentWordWrap = useSelect(wordWrap, environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const downloadFile = useFileDownload();
  const browser = useBrowserTab();
  const path = () => props.source.Path;
  const absolute = () => resolvePathLinkTarget(path(), props.source.Cwd);
  const mediaKind = () => workspaceMediaKind(path());
  const playable = () => mediaKind() !== "audio" || browserCanPlayAudio({ name: path() });
  const hostFile = () => isHostPath(path());
  const file: IFileRef = untrack(() => ({ Cwd: props.source.Cwd, Path: props.source.Path }));
  const draft = () => environmentState().Local.FileDrafts[fileDraftKey(file)];
  /** Unsaved text stands in for the file's, even once the file itself can't be read. */
  const read = createMemo((): IFileRead | null => {
    const held = draft();
    if (held === undefined) return props.panel.Read;
    return { Kind: "text", Contents: held.Contents, ByteLength: 0, Truncated: false };
  });
  const text = () => {
    const held = read();
    return held?.Kind === "text" ? held : null;
  };
  const overwriting = () => draft()?.Replaces === null;
  const canWrite = () =>
    sessionGrantsScope(environmentState().Session, AuthFilesystemWriteScope) && !hostFile();
  const editable = () => {
    const held = text();
    return canWrite() && held !== null && !held.Truncated && held.ReadOnly !== true;
  };
  const edit = async (contents: string, base: string) => {
    if (props.panel.Preview) void dispatch(keepFile, session, fileSurfaceId(props.source));
    await dispatch(editFile, environment, file, contents, base);
  };
  const readError = () => {
    const held = read();
    return held?.Kind === "error" ? held : null;
  };
  const failed = () => {
    const held = read();
    return held?.Kind === "failed" ? held.Message : null;
  };
  const decoded = () => {
    const held = read();
    return held?.Kind === "attachment" || held?.Kind === "unsupported" ? held : null;
  };
  /** Shown as an attachment is, with that view's own Save. */
  const attachmentShown = () => !playable() || (decoded() !== null && !htmlRendered());
  const [actionsSlot, setActionsSlot] = createSignal<HTMLElement | null>(null);
  const delimiter = () => fileDelimiter(path());
  const mode = (): IRenderedMode | null => {
    if (isMarkdownPreviewFile(path()))
      return (text()?.ByteLength ?? 0) <= FULL_TEXT_MAX_BYTES ? "markdown" : null;
    if (isHtmlPreviewFile(path())) return "html";
    if (isMermaidPreviewFile(path())) return "mermaid";
    return delimiter() === null ? null : "table";
  };
  const place = useContext(FilePlace);
  const preferenceFor = (shown: IRenderedMode) =>
    shown === "markdown" ? MARKDOWN_PREFERENCE[place] : RENDER_PREFERENCE[shown];
  const [handledReveal, setHandledReveal] = createSignal<number | null>(null);
  const [revealedId, setRevealedId] = createSignal<number | null>(null);
  const revealHandled = () =>
    props.panel.RevealLine === null || handledReveal() === props.panel.RevealId;
  const rendered = () => {
    const shown = mode();
    return (
      shown !== null &&
      environmentState().Local.Preferences[preferenceFor(shown)] &&
      revealHandled()
    );
  };
  const markdownRendered = () => mode() === "markdown" && rendered();
  const htmlRendered = () => mode() === "html" && rendered();
  const mermaidRendered = () => mode() === "mermaid" && rendered();
  const table = () => (mode() === "table" && rendered() ? delimiter() : null);
  const copy: ICopySource = { current: null };
  const [wrapOverride, setWrapOverride] = createSignal<boolean | null>(null);
  const wrap = () => wrapOverride() ?? environmentWordWrap();
  const fromUrl = () => previewsFromUrl(path());
  const large = () => !fromUrl() && text()?.Truncated === true;
  const copyable = () => workspaceCopyable(text(), fromUrl());
  /** The path is a file on the host, which a file manager can show. */
  const settled = () => {
    const held = read();
    if (held === null || held.Kind === "failed") return false;
    return held.Kind !== "error" || held.Failure === "binary_file";
  };
  const toggleRendered = () => {
    const shown = mode();
    if (shown === null) return;
    const next = !rendered();
    void dispatch(setPreferences, environment, { [preferenceFor(shown)]: next });
    setHandledReveal(next ? props.panel.RevealId : null);
    if (next && place === "Right") void dispatch(settleFileReveal, session, props.panel.RevealId);
  };
  const threadId = () => ThreadId.make(sessionState().ThreadId);
  const isDraft = untrack(() => sessionState().NewThreadProjectId) !== null;
  const signable = (resource: AssetResource): AssetResource =>
    isDraft ? draftFileResource(resource, props.source.Cwd) : resource;
  const mediaResource = (kind: IMediaKind): AssetResource =>
    signable(workspaceMediaResource(kind, threadId(), absolute(), props.source.Cwd));
  const wholeFile = (): AssetResource =>
    signable({ _tag: "media-file", threadId: threadId(), path: absolute() });
  const download = (): AssetResource =>
    signable({
      _tag: "media-file",
      threadId: threadId(),
      path: absolute(),
      disposition: "attachment",
    });
  const positionKey = () =>
    JSON.stringify([props.panel.EnvironmentId, threadId(), props.source.Cwd, path()]);
  const files = () => ({
    Cwd: props.source.Cwd,
    BaseDir: markdownBaseDir(path(), props.source.Cwd),
  });
  const panel = untrack(() => props.panel.$Id);
  const shown = createMemo(() => shownNotes(sessionState(), props.panel, text()?.Contents ?? ""));
  const voice = useFieldVoice(
    () => props.panel.Note && { Kind: "fileNote", NoteId: props.panel.Note.Id },
  );
  const notes = (): IFileNotes => ({
    Shown: shown(),
    Voice: voice,
    Begin: (note, contents) => void dispatch(beginNote, session, panel, note, contents),
    Write: (text) => void dispatch(writeNote, session, panel, text),
    Cancel: () => void dispatch(dropNote, session, panel),
    Finish: (text, contents) => void dispatch(finishNote, session, panel, text, contents),
    Delete: (id) => void dispatch(removeContextRecord, session, id),
    Move: (moves, contents, base) => dispatch(moveNotes, session, panel, moves, contents, base),
  });
  const quote: IQuoteLines = (lines, contents) =>
    void dispatch(quoteLines, session, path(), lines, contents);
  const source = (onEdit?: (contents: string, base: string) => Promise<void>) => (
    <SourceView
      name={path()}
      text={text()?.Contents ?? ""}
      wrap={wrap()}
      revealLine={props.panel.RevealLine}
      revealId={props.panel.RevealId}
      revealedId={revealedId()}
      onRevealed={setRevealedId}
      positionKey={positionKey()}
      onEdit={onEdit}
      notes={onEdit && notes()}
      onQuote={quote}
    />
  );
  return (
    <>
      <FileHeader
        cwd={props.source.Cwd}
        path={path()}
        trail={props.panel.Trail}
        folder={false}
        settled={settled()}
      >
        <Show
          when={offersWordWrap({
            text: text() !== null,
            media: fromUrl(),
            rendered: markdownRendered() || htmlRendered() || mermaidRendered() || table() !== null,
          })}
        >
          <SurfaceAction
            label={wrap() ? "Disable word wrap" : "Enable word wrap"}
            pressed={wrap()}
            onPress={() => setWrapOverride(!wrap())}
          >
            <TextWrap class="size-3.5" />
          </SurfaceAction>
        </Show>
        <Show when={attachmentShown() && mode() !== "html" ? null : mode()}>
          {(held) => (
            <RenderedToggle mode={held()} rendered={rendered()} onPress={toggleRendered} />
          )}
        </Show>
        <Show when={(large() && !mermaidRendered()) || copyable() !== null}>
          <CopyAction read={() => copyable() ?? readCopySource(copy)} />
        </Show>
        <Show when={browser.offered() && opensInBrowser(path())}>
          <SurfaceAction
            label="Open file in preview browser"
            onPress={() =>
              browser.openFile({
                ThreadId: threadId(),
                Path: absolute(),
                Cwd: props.source.Cwd,
              })
            }
          >
            <Earth class="size-3.5" />
          </SurfaceAction>
        </Show>
        <Show when={!attachmentShown()}>
          <SurfaceAction
            label="Save file"
            onPress={() => downloadFile(props.source.Cwd, absolute())}
          >
            <Download class="size-3.5" />
          </SurfaceAction>
        </Show>
        <div ref={setActionsSlot} class="contents" />
      </FileHeader>
      <div class="flex min-h-0 min-w-0 flex-col overflow-hidden bg-background">
        <Show when={!fromUrl() && text() !== null && !canWrite() && !hostFile()}>
          <div class="shrink-0 border-b px-3 py-1.5 text-2xs text-muted-foreground">
            Read-only connection. Unsaved edits are kept until write access returns.
          </div>
        </Show>
        <Show when={draft()?.ChangedOnDisk}>
          <div
            role="status"
            class="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs"
          >
            <span class="min-w-48 flex-1 text-muted-foreground">
              The file changed on disk while you were editing. Saving replaces that change.
            </span>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={!canWrite() || overwriting()}
                onClick={() => void dispatch(saveOverDisk, environment, file)}
              >
                Save
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={overwriting()}
                onClick={() => void dispatch(dropFileDraft, environment, file)}
              >
                Load the file and drop my changes
              </Button>
            </div>
          </div>
        </Show>
        <Switch>
          <Match when={playable() && mediaKind()} keyed>
            {(kind) => (
              <SignedMedia
                kind={kind}
                resource={mediaResource(kind)}
                name={path()}
                revision={props.panel.Revision}
              />
            )}
          </Match>
          <Match when={isPdfPreviewFile(path())}>
            <Loading fallback={<SurfaceLoading />}>
              <PdfFile
                resource={wholeFile()}
                title={path()}
                revision={props.panel.Revision}
                positionKey={positionKey()}
              />
            </Loading>
          </Match>
          <Match when={officeKind({ name: path() })} keyed>
            {(office) => (
              <Loading fallback={<SurfaceLoading />}>
                <OfficeFile
                  resource={wholeFile()}
                  name={path()}
                  kind={office}
                  sizeBytes={0}
                  revision={props.panel.Revision}
                  positionKey={positionKey()}
                />
              </Loading>
            )}
          </Match>
          <Match when={binaryKind({ name: path() })} keyed>
            {(binary) => (
              <Loading fallback={<SurfaceLoading />}>
                <BinaryFile
                  resource={wholeFile()}
                  name={path()}
                  kind={binary}
                  sizeBytes={0}
                  revision={props.panel.Revision}
                />
              </Loading>
            )}
          </Match>
          <Match when={htmlRendered()}>
            <Loading fallback={<SurfaceLoading />}>
              <HtmlFile
                resource={signable({
                  _tag:
                    workspaceRelativeFilePath(absolute(), props.source.Cwd) === null
                      ? "media-file"
                      : "workspace-file",
                  threadId: threadId(),
                  path: absolute(),
                })}
                title={path()}
                revision={props.panel.Revision}
                positionKey={positionKey()}
              />
            </Loading>
          </Match>
          <Match when={attachmentShown()}>
            <AttachmentView
              name={fileBasename(path()) || path()}
              mimeType="application/octet-stream"
              sizeBytes={0}
              actionsSlot={actionsSlot()}
              sourceOnly={mode() === "html"}
              resource={download()}
              revision={props.panel.Revision}
              read={decoded()}
              onRetry={() => void dispatch(reloadFile, props.panel.$Id)}
            />
          </Match>
          <Match when={readError()}>
            {(error) => (
              <div role="alert" class="flex min-h-0 flex-1 flex-col overflow-auto">
                <div class="my-auto flex shrink-0 flex-col gap-3 px-6 py-6 text-center text-xs leading-relaxed">
                  <p class="text-destructive">{readErrorMessage(error())}</p>
                  <Show when={error().AttemptedPath}>
                    {(attempted) => (
                      <p class="text-muted-foreground">
                        Attempted path
                        <code class="block font-mono break-all text-foreground select-all">
                          {attempted()}
                        </code>
                      </p>
                    )}
                  </Show>
                  <Show when={!hostFile()}>
                    <p class="text-muted-foreground">
                      Workspace folder:{" "}
                      <code class="font-mono break-all select-all">
                        {error().Cwd ?? props.source.Cwd}
                      </code>
                      . Check the link's path or locate the file in Files.
                    </p>
                  </Show>
                </div>
              </div>
            )}
          </Match>
          <Match when={failed()}>
            {(message) => (
              <SurfaceFailure
                message={message()}
                onRetry={() => void dispatch(reloadFile, props.panel.$Id)}
              />
            )}
          </Match>
          <Match when={mermaidRendered() && text()}>
            {(held) => (
              <RenderedDiagram
                text={held().Contents}
                cutFrom={held().Truncated ? held().ByteLength : null}
              />
            )}
          </Match>
          <Match when={large() && text()}>
            {(held) => (
              <Loading fallback={<SurfaceLoading />}>
                <LargeFile
                  resource={download()}
                  revision={props.panel.Revision}
                  name={path()}
                  text={held().Contents}
                  sizeBytes={held().ByteLength}
                  delimiter={table()}
                  markdown={markdownRendered() ? files() : null}
                  wrap={wrap()}
                  copy={copy}
                  revealLine={props.panel.RevealLine}
                  revealId={props.panel.RevealId}
                  revealedId={revealedId()}
                  onRevealed={setRevealedId}
                  positionKey={positionKey()}
                  onQuote={quote}
                />
              </Loading>
            )}
          </Match>
          <Match when={text()}>
            {(held) => (
              <Switch
                fallback={
                  <Show when={editable()} fallback={source()}>
                    {source(edit)}
                  </Show>
                }
              >
                <Match when={markdownRendered()}>
                  <Show when={editable() ? "edits" : "reads"} keyed>
                    {(access) => (
                      <RenderedMarkdown
                        text={held().Contents}
                        cwd={files().Cwd}
                        baseDir={files().BaseDir}
                        onEdit={access === "edits" ? edit : undefined}
                      />
                    )}
                  </Show>
                </Match>
                <Match when={table()}>
                  {(separator) => (
                    <SmallTable
                      name={path()}
                      text={held().Contents}
                      delimiter={separator()}
                      positionKey={positionKey()}
                    />
                  )}
                </Match>
              </Switch>
            )}
          </Match>
          <Match when={true}>
            <SurfaceLoading />
          </Match>
        </Switch>
      </div>
    </>
  );
}

export function AttachmentPreview(props: { panel: IFilePanel }) {
  const dispatch = useDispatch();
  return (
    <Show when={props.panel.Source.Kind === "attachment" ? props.panel.Source : null} keyed>
      {(source) => (
        <AttachmentView
          name={source.Name}
          mimeType={source.MimeType}
          sizeBytes={source.SizeBytes}
          resource={{
            _tag: "attachment",
            attachmentId: source.Id,
            fileName: source.Name,
            mimeType: source.MimeType,
            disposition: "inline",
          }}
          revision={0}
          read={props.panel.Read}
          onRetry={() => void dispatch(reloadFile, props.panel.$Id)}
        />
      )}
    </Show>
  );
}

/** A workspace file's header and contents, as two cells of the Files grid. */
export default function WorkspacePreview(props: {
  panel: IFilePanel;
  offerFocus: ReturnType<typeof createFileFocus>["offer"];
}) {
  return (
    <Show when={props.panel.Source.Kind === "workspace" ? props.panel.Source : null} keyed>
      {(source) => (
        <OfferFocus value={(focus) => props.offerFocus(source.Path, focus)}>
          <WorkspaceFile panel={props.panel} source={source} />
        </OfferFocus>
      )}
    </Show>
  );
}
