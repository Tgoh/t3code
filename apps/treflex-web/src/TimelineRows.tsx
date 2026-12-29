import {
  summarizeToolGroup,
  toolGroupAction,
  workEntryDisplayIndicatesToolFailure,
} from "@t3tools/client-runtime/work-log/presentation";
import {
  IDLE_COMPACTING_LABELS,
  splitUserMessageFileQuotes,
  withoutVoiceReferences,
} from "@t3tools/client-runtime/user-message";
import {
  turnChanges,
  turnHasChanges,
  type TurnRepositoryChanges,
} from "@t3tools/client-runtime/state/thread-repositories";
import {
  type AssetResource,
  AuthOrchestrationOperateScope,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { encodeComposerContextClipboardHtml } from "@t3tools/shared/composerContextClipboard";
import { htmlRenderReferencesEqual } from "@t3tools/shared/htmlRender";
import { mcpAppReferencesEqual } from "@t3tools/shared/mcpApp";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import { textDirection } from "@t3tools/shared/textDirection";
import {
  useDispatch,
  useInFlight,
  useProvider,
  useResource,
  useSelect,
  createProvider,
  useEntity,
} from "treflex-solid";
import { Dynamic } from "@solidjs/web";
import {
  type Component,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
  untrack,
  useContext,
} from "solid-js";

import { attachmentDetail } from "./attachmentIntake";
import { MediaAttaching } from "./AttachMedia";
import { ToolDetailNote, WORK_PRE } from "./CommandOutput";
import { compactionFailure, compactionLabel, compactionReason } from "./compaction";
import { CopyButton } from "./CopyButton";
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleAlert,
  CircleHelp,
  Download,
  Eraser,
  File,
  FileDiff,
  Folder,
  FolderGit2,
  FolderOpen,
  GitFork,
  Link,
  MessagesSquare,
  Minimize2,
  Pencil,
  Redo2,
  Reply,
  X,
} from "./icons";
import { SubagentNotification, SubagentRow } from "./SubagentRows";
import { INSPECTED_TYPES, ToolInspector } from "./ToolInspector";
import { notifiedSubagent } from "./subagents";
import { AudioChip } from "./AudioChip";
import { useAttachmentPreview } from "./ContextChip";
import Environment from "./Environment";
import type { IWireAttachment } from "./Infrastructure/commandEffects";
import { EMPTY_MEDIA_URL, type IMediaUrl, loadMediaUrl, mediaFailed } from "./markdownImage";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { embedOf } from "./embeds";
import { HtmlRenderFrame } from "./HtmlRender";
import { McpAppFrame } from "./McpApp";
import { McpSignInAction, McpSignInCard, signInNotice } from "./McpSignInNotice";
import { ItemRequestRow } from "./ItemRequestViews";
import { useLinkedThread } from "./linkedThread";
import { FileIcon, Markdown } from "./Markdown";
import {
  buildChangedFilesTree,
  changedFilesGroups,
  groupDiffPath,
  type IChangedFilesGroup,
  visibleChangedRows,
} from "./changedFilesTree";
import OpenThread, {
  diffTurnOf,
  fileChangeCounts,
  fileChangePath,
  isRowVisible,
  runMessage,
  timelineItem,
  turnRepositories,
} from "./OpenThread";
import { focusComposerAtEnd, type IReplyRequest, REPLY_EVENT } from "./composerFocus";
import { copiedContext, withLabels } from "./contextRecords";
import { copyWithRecords } from "./sentMessageCopy";
import { promptLinkFor } from "./promptLink";
import { replyRecord, responseSubagents } from "./reply";
import { FileQuoteCard } from "./ReviewComment";
import { canForkItem } from "./rewind";
import ThreadSession, {
  editFromHere,
  forkFromRun,
  type IRewindChoice,
  chooseRewind,
  projectName,
  revertTargets,
  rewindConfirm,
  streamsCommandOutput,
  threadWorking,
  toggleChangedFilesExpanded,
  toggleChangedFilesOpen,
  toggleRowExpanded,
} from "./ThreadSession";
import { dayAwareTimestamp, fullTimestamp } from "./timestamps";
import { Button, buttonVariants } from "./ui/Button";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Presence } from "./ui/Presence";
import { ADDED_TEXT, DIFF_COUNTS, REMOVED_TEXT } from "./ui/notes";
import { viewOf } from "./turnItemView";
import { workflowOpening, workflowParentId } from "./workflowOpening";
import { WorkflowOpeningBlock } from "./WorkflowOpeningBlock";
import {
  attribution,
  displayMarkdown,
  displayText,
  fromItem,
  fromMessage,
  guestName,
  type IMessageFold,
  messageFold,
  isSound,
  namesOnlyAttachments,
  sentAttachmentKind,
  steerLabel,
} from "./userMessage";
import { useGallery } from "./ImageDialog";
import type { IGalleryItem } from "./media";
import { useMediaMenu } from "./MediaMenu";
import { openContextMenuFromKeyboard } from "./contextMenuKey";
import {
  answeredQuestions,
  type IWorkIcon,
  singleToolCallLabel,
  workEntryDisplayLabel,
  workEntryIcon,
  workEntrySeverity,
  workLogEntry,
} from "./workLog";
import { detailRevision, rowFetch } from "./ToolDetail";
import { ToolIcon } from "./ToolIcon";
import { VoicePlayer } from "./VoicePlayer";
import { useWorkspaceRoot } from "./workspaceRoot";
import { openToolDiff, openTurnDiff, selectThread } from "./Environment";
import { openView, timestampFormat } from "./Settings";
import { captureAssistantMessageOpening } from "./stockFiles";
import { useTaskTitle } from "./TaskTitles";
import { toastManager } from "./ui/toastStore";

const WORK_TEXT = `${WORK_PRE} ml-7`;

const ERROR_TEXT =
  "m-0 ml-7 max-h-64 overflow-auto py-1 font-sans text-[0.875rem] leading-[1.625] wrap-anywhere whitespace-pre-wrap text-[color-mix(in_srgb,var(--foreground)_80%,transparent)]";

const BUBBLE_SHAPE = "min-w-0 max-w-[80%] rounded-2xl";
const BUBBLE = `${BUBBLE_SHAPE} bg-message`;

const NOTE = "m-0 mr-1 flex items-center gap-1 text-[0.75rem] text-muted-foreground [&_svg]:size-3";

const ACTIONS = "flex h-6 items-center gap-2 text-[0.75rem] text-muted-foreground tabular-nums";

const ACTIONS_ON_HOVER =
  "opacity-0 transition-opacity duration-200 ease-[ease] group-hover/row:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100";

// Touch always shows the actions, and a narrow column has no room beside a bubble, so both keep the
// line below it.
const ACTIONS_BELOW = `${ACTIONS} ${ACTIONS_ON_HOVER} pr-1 data-beside:not-pointer-coarse:@min-[37rem]:hidden`;
const ACTIONS_BESIDE = `absolute end-full top-1/2 me-2 hidden w-max max-w-[calc(20cqw-0.5rem)] -translate-y-1/2 flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[0.75rem] text-muted-foreground tabular-nums not-pointer-coarse:@min-[37rem]:flex ${ACTIONS_ON_HOVER}`;

const IMAGE =
  "block h-48 max-w-full min-w-24 rounded-2xl object-cover outline outline-[color:var(--media-ring)] -outline-offset-1";

const FILE_OPEN =
  "group/file focus-visible:ring-ring/70 flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none";

const FOLD_LABEL = "shrink-0 text-muted-foreground";
const FOLD_TITLE = "max-w-1/2 truncate";
const FOLD_TOGGLE =
  "group/toggle flex min-w-0 cursor-pointer items-center gap-1.5 rounded-2xl py-2 pr-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring";

const WORK_LINE = "flex min-h-6 min-w-0 items-center gap-1.5 text-sm leading-relaxed";

export const WORK_ICON =
  "inline-flex size-6 flex-none items-center justify-center text-icon-muted group-data-failed/row:text-tool-error-icon/40 group-data-[tone=error]/row:text-destructive group-data-[tone=warning]/row:text-warning";

export const ROW_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

const SUMMARY = `group/line cursor-pointer list-none rounded-md group-data-action/row:pr-18 [&::-webkit-details-marker]:hidden ${ROW_FOCUS}`;

export const workLine = (tone?: string) =>
  tone === "quiet"
    ? `${WORK_LINE} text-muted-foreground`
    : tone === "error"
      ? `${WORK_LINE} font-medium text-destructive-foreground`
      : tone === "warning"
        ? `${WORK_LINE} font-medium text-warning-foreground`
        : `${WORK_LINE} text-secondary-label`;

function Body(props: {
  id: string;
  text: string;
  format: "markdown" | "text" | "code";
  pre?: string | undefined;
  streaming?: boolean;
  /** The agent's reply, rather than its work. */
  reply?: boolean;
}) {
  return (
    <Show
      when={props.format === "markdown"}
      fallback={<pre class={props.pre ?? WORK_PRE}>{props.text}</pre>}
    >
      <Markdown
        text={props.text}
        fromUser={false}
        id={props.id}
        streaming={props.streaming}
        reply={props.reply}
      />
    </Show>
  );
}

export function MessageTime(props: { at: string; class?: string }) {
  const environment = useProvider(Environment);
  const environmentTimestampFormat = useSelect(timestampFormat, environment);
  return (
    <span class={props.class} data-tip={fullTimestamp(props.at, environmentTimestampFormat())}>
      {dayAwareTimestamp(props.at, environmentTimestampFormat())}
    </span>
  );
}

function RowIcon(props: { type: string | undefined; icon: IWorkIcon | null; failed: boolean }) {
  return (
    <span
      class={WORK_ICON}
      role={props.failed ? "img" : undefined}
      aria-label={props.failed ? "Tool call failed" : undefined}
    >
      <Show
        when={props.icon}
        fallback={
          <Dynamic
            component={props.type === "fork" ? GitFork : CircleHelp}
            class="stroke-2 opacity-70 light:brightness-60"
          />
        }
      >
        {(held) => <ToolIcon icon={held().Icon} name={held().Name} />}
      </Show>
    </span>
  );
}

type IWireCheckpoint = Extract<IWireTurnItem, { type: "checkpoint" }>;

const attachmentResource = (file: IWireAttachment): AssetResource => ({
  _tag: "attachment",
  attachmentId: file.id,
  ...(file.type === "image"
    ? {}
    : { fileName: file.name, mimeType: file.mimeType, disposition: "inline" as const }),
});

interface IUserAttachmentProps {
  environmentId: string;
  file: IWireAttachment;
  /** Whether an image's corners tighten to what sits right above or below it. */
  joinsAbove?: boolean;
  joinsBelow: boolean;
}

export function UserAttachment(props: IUserAttachmentProps) {
  return (
    <Show
      when={sentAttachmentKind(props.file) !== "unavailable"}
      fallback={<UnavailableAttachment file={props.file} />}
    >
      <LoadedAttachment {...props} />
    </Show>
  );
}

function UnavailableAttachment(props: { file: IWireAttachment }) {
  return (
    <div
      class="flex w-64 max-w-full items-center gap-2 rounded-2xl bg-message py-2 pr-3 pl-2 text-muted-foreground"
      data-tip="This attachment is no longer available."
    >
      <span class="flex size-9 flex-none items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--background)_60%,transparent)] [&_svg]:size-4">
        <File />
      </span>
      <span class="truncate text-[0.875rem] font-medium">{props.file.name}</span>
    </div>
  );
}

function LoadedAttachment(props: IUserAttachmentProps) {
  const local = useProvider(MediaUrlProvider, () => ({ ...EMPTY_MEDIA_URL }));
  const dispatch = useDispatch();
  const localState = useEntity(local);
  const resource = untrack(() => attachmentResource(props.file));
  onSettled(() => {
    dispatch(loadMediaUrl, local, props.environmentId, resource);
  });
  return (
    <Show
      when={props.file.type === "image"}
      fallback={<AttachmentFile file={props.file} url={localState().Url} />}
    >
      <AttachmentImage
        file={props.file}
        resource={resource}
        joinsAbove={props.joinsAbove === true}
        joinsBelow={props.joinsBelow}
        url={localState().Url}
        failed={localState().Failed}
        onError={() => dispatch(mediaFailed, local, props.environmentId, resource)}
      />
    </Show>
  );
}

const MediaUrlProvider = createProvider<IMediaUrl>("MediaUrl", { component: true });

function SentSound(props: { file: IWireAttachment; environmentId: string; bubble: boolean }) {
  const openPreview = useAttachmentPreview();
  const sound = {
    get name() {
      return props.file.name;
    },
    get mimeType() {
      return props.file.mimeType;
    },
    get attachmentId() {
      return props.file.id;
    },
    get environmentId() {
      return props.environmentId;
    },
    get bubble() {
      return props.bubble;
    },
    onOpen: () => openPreview(props.file),
  };
  return (
    <Show when={voiceMessageDuration(props.file)} fallback={<AudioChip {...sound} />}>
      {(seconds) => <VoicePlayer {...sound} seconds={seconds()} />}
    </Show>
  );
}

function AttachmentFile(props: { file: IWireAttachment; url: string | null }) {
  const pastedText = () =>
    "source" in props.file &&
    props.file.source !== undefined &&
    "_tag" in props.file.source &&
    props.file.source._tag === "pasted-text";
  const label = () => (pastedText() ? "Pasted text" : props.file.name);
  const identity = () => (
    <>
      <span class="flex size-9 flex-none items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--background)_60%,transparent)] [&_svg]:size-4">
        <File />
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate text-[0.875rem] font-medium group-hover/file:underline">
          {label()}
        </span>
        <span class="text-[0.75rem] text-muted-foreground tabular-nums">
          {attachmentDetail(props.file.name, props.file.sizeBytes, pastedText())}
        </span>
      </span>
    </>
  );
  const openPreview = useAttachmentPreview();
  return (
    <div class="flex w-64 max-w-full items-center gap-1 rounded-2xl bg-message py-2 pr-1 pl-2">
      <button
        type="button"
        class={FILE_OPEN}
        aria-label={`Preview ${label()}`}
        onClick={() => openPreview(props.file)}
      >
        {identity()}
      </button>
      <Show when={props.url}>
        {(url) => (
          <>
            <a
              class={buttonVariants({ variant: "ghost-muted", size: "icon-xs" })}
              href={url()}
              download={props.file.name}
              aria-label={`Download ${label()}`}
              data-tip={`Download ${label()}`}
            >
              <Download />
            </a>
          </>
        )}
      </Show>
    </div>
  );
}

function AttachmentImage(props: {
  file: IWireAttachment;
  resource: AssetResource;
  joinsAbove: boolean;
  joinsBelow: boolean;
  url: string | null;
  failed: boolean;
  onError: () => void;
}) {
  const item = (): IGalleryItem => ({
    Kind: "image",
    Name: props.file.name,
    Src: props.url,
    Failed: props.failed,
    MimeType: props.file.mimeType,
    Source: { Resource: props.resource },
    Attach: true,
    SourceError: props.onError,
  });
  const gallery = useGallery(item);
  const menu = useMediaMenu(item);
  return (
    <Show
      when={!props.failed}
      fallback={
        <span class="rounded-2xl bg-message px-3 py-2 text-[0.875rem]">{props.file.name}</span>
      }
    >
      <Show when={props.url} fallback={<span class={`${IMAGE} w-48 bg-message`} />}>
        {(url) => (
          <>
            <button
              class="block max-w-full cursor-zoom-in rounded-2xl border-0 bg-transparent p-0"
              aria-label={`Preview ${props.file.name}`}
              onClick={gallery.expand}
              onContextMenu={menu.show}
              onKeyDown={openContextMenuFromKeyboard}
            >
              <img
                ref={gallery.hold}
                class={`${IMAGE} w-auto data-joins-above:rounded-tr-md data-joins-below:rounded-br-md`}
                data-joins-above={props.joinsAbove ? "" : undefined}
                data-joins-below={props.joinsBelow ? "" : undefined}
                src={url()}
                alt={props.file.name}
                onError={() => props.onError()}
              />
            </button>
            {gallery.dialog()}
            {menu.popup()}
          </>
        )}
      </Show>
    </Show>
  );
}

function DiffCounts(props: { additions: number; deletions: number }) {
  return (
    <span class={DIFF_COUNTS}>
      <span class={ADDED_TEXT}>+{props.additions}</span>{" "}
      <span class={REMOVED_TEXT}>-{props.deletions}</span>
    </span>
  );
}

const CHANGED_ROW =
  "flex h-7 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent py-1.5 pr-2 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-3.5 [&_svg]:shrink-0";

// Follows ChangedFilesCard, ChangedFilesGroupSection and ChangedFilesTree in stock's
// apps/web/src/components/chat/ChangedFilesTree.tsx. The server sends at most 200 files per
// folder and `filesTotal` for the rest.
function ChangedFiles(props: {
  item: IWireCheckpoint;
  turn: number | null;
  repositories: ReadonlyArray<TurnRepositoryChanges> | undefined;
  class: string;
}) {
  const session = useProvider(ThreadSession);
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const sessionProjectName = useSelect(projectName, session);
  const source = () => ({
    files: props.item.files,
    ...(props.item.filesTotal === undefined ? {} : { filesTotal: props.item.filesTotal }),
    ...(props.repositories === undefined ? {} : { repositories: props.repositories }),
  });
  const totals = () => turnChanges(source()).totals;
  const groups = createMemo(() =>
    changedFilesGroups(source(), sessionProjectName() ?? "Project folder"),
  );
  const listed = () => groups()?.flatMap((group) => group.Files) ?? props.item.files;
  const hiddenCount = () => totals().count - listed().length;
  const hasFolders = () => listed().some((file) => /[/\\]/.test(file.path));
  const runId = () => props.item.runId ?? props.item.id;
  const open = () => sessionState().ChangedFiles[runId()]?.Open === true;
  const allExpanded = () => sessionState().ChangedFiles[runId()]?.Expanded === true;
  const firstPath = () => {
    const held = groups();
    if (held === null) return props.item.files[0]?.path ?? null;
    const first = held.find((group) => group.Files.length > 0);
    const path = first?.Files[0]?.path;
    return first === undefined || path === undefined ? null : groupDiffPath(first, path);
  };
  const viewDiff = (path: string | null) => {
    if (props.turn !== null)
      void dispatch(openTurnDiff, environment, sessionState().ThreadId, props.turn, path);
  };
  return (
    <article class={`${props.class} min-w-0 rounded-lg bg-muted`} data-changed-files>
      <header class="flex items-center gap-1 pr-3 text-[0.75rem] leading-4 font-medium">
        <button
          type="button"
          class="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent py-2 pl-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => void dispatch(toggleChangedFilesOpen, session, runId())}
        >
          <ChevronRight
            class={`size-3.5 shrink-0 text-muted-foreground/70 group-hover:text-foreground/80 ${open() ? "rotate-90" : ""}`}
          />
          <span class="truncate">
            {totals().count.toLocaleString()} changed file{totals().count === 1 ? "" : "s"}
          </span>
          <DiffCounts additions={totals().additions} deletions={totals().deletions} />
        </button>
        <Show when={open() && hasFolders()}>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={allExpanded() ? "Collapse all folders" : "Expand all folders"}
            data-tip={allExpanded() ? "Collapse all folders" : "Expand all folders"}
            onClick={() => void dispatch(toggleChangedFilesExpanded, session, runId())}
          >
            <Show when={allExpanded()} fallback={<ChevronsUpDown class="size-3" />}>
              <ChevronsDownUp class="size-3" />
            </Show>
          </Button>
        </Show>
        <Show when={props.turn !== null}>
          <Button
            size="xs"
            variant="ghost-muted"
            data-tip="Open this turn's diff"
            onClick={() => viewDiff(firstPath())}
          >
            <FileDiff class="size-3" />
            Open diff
          </Button>
        </Show>
      </header>
      <Show when={open()}>
        <div class="px-2 pt-0 pb-2">
          <Show
            when={groups()}
            fallback={
              <ChangedFilesTree
                files={props.item.files}
                depth={0}
                allExpanded={allExpanded()}
                disabled={props.turn === null}
                onOpen={viewDiff}
              />
            }
          >
            {(held) => (
              <For each={held()} keyed={(group) => group.Key}>
                {(group) => (
                  <ChangedFilesGroupSection
                    group={group()}
                    allExpanded={allExpanded()}
                    disabled={props.turn === null}
                    onOpen={(path) => viewDiff(groupDiffPath(group(), path))}
                  />
                )}
              </For>
            )}
          </Show>
        </div>
        <Show when={hiddenCount() > 0}>
          <div class="px-3 pb-2">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={props.turn === null}
              onClick={() => viewDiff(firstPath())}
            >
              {hiddenCount().toLocaleString()} more file{hiddenCount() === 1 ? "" : "s"} in the full
              diff
            </Button>
          </div>
        </Show>
      </Show>
    </article>
  );
}

function ChangedFilesGroupSection(props: {
  group: IChangedFilesGroup;
  allExpanded: boolean;
  disabled: boolean;
  onOpen: (path: string) => void;
}) {
  const [collapsed, setCollapsed] = createSignal(false);
  return (
    <section data-changed-files-group={props.group.Name}>
      <button
        type="button"
        class={`${CHANGED_ROW} group pl-2`}
        aria-expanded={collapsed() ? "false" : "true"}
        onClick={() => setCollapsed(!collapsed())}
      >
        <ChevronRight
          class={`text-muted-foreground/70 group-hover:text-foreground/80 ${collapsed() ? "" : "rotate-90"}`}
        />
        <FolderGit2 class="text-muted-foreground/75" />
        <span class="min-w-0 truncate font-mono text-[0.6875rem] leading-4 text-foreground/90">
          {props.group.Name}
        </span>
        <span class="flex-1" />
        <Show when={props.group.Totals.additions > 0 || props.group.Totals.deletions > 0}>
          <DiffCounts
            additions={props.group.Totals.additions}
            deletions={props.group.Totals.deletions}
          />
        </Show>
      </button>
      <Show when={!collapsed()}>
        <Show
          when={props.group.Note}
          fallback={
            <ChangedFilesTree
              files={props.group.Files}
              depth={1}
              allExpanded={props.allExpanded}
              disabled={props.disabled || props.group.RelativePath === undefined}
              onOpen={props.onOpen}
            />
          }
        >
          {(note) => (
            <p class="py-1.5 pr-2 pl-9.5 text-[0.6875rem] text-muted-foreground">{note()}</p>
          )}
        </Show>
      </Show>
    </section>
  );
}

function ChangedFilesTree(props: {
  files: IChangedFilesGroup["Files"];
  depth: number;
  allExpanded: boolean;
  disabled: boolean;
  onOpen: (path: string) => void;
}) {
  const tree = createMemo(() => buildChangedFilesTree(props.files));
  const hasFolders = () => tree().some((node) => node.kind === "directory");
  // A folder's own toggle lasts until the all-folders toggle flips, as stock's overrides do.
  const [overrides, setOverrides] = createSignal<{ all: boolean; open: Record<string, boolean> }>({
    all: false,
    open: {},
  });
  const openOverrides = () => (overrides().all === props.allExpanded ? overrides().open : {});
  const rows = () => visibleChangedRows(tree(), openOverrides(), props.allExpanded);
  const isOpen = (path: string) => openOverrides()[path] ?? props.allExpanded;
  const toggleFolder = (path: string) =>
    setOverrides({ all: props.allExpanded, open: { ...openOverrides(), [path]: !isOpen(path) } });
  return (
    <For each={rows()} keyed={(row) => `${row.node.kind}:${row.node.path}`}>
      {(row) => {
        const padding = () => `${8 + (props.depth + row().depth) * 14}px`;
        // The key fixes kind, path and name; only the stat changes while a row is mounted.
        const node = untrack(() => row().node);
        const stat = () => row().node.stat;
        return node.kind === "directory" ? (
          <button
            type="button"
            class={`${CHANGED_ROW} group text-muted-foreground`}
            style={{ "padding-left": padding() }}
            aria-expanded={isOpen(node.path) ? "true" : "false"}
            onClick={() => toggleFolder(node.path)}
          >
            <ChevronRight class={isOpen(node.path) ? "rotate-90" : ""} />
            <Show when={isOpen(node.path)} fallback={<Folder />}>
              <FolderOpen />
            </Show>
            <span class="min-w-0 truncate font-mono text-[0.6875rem] leading-4 group-hover:text-foreground">
              {node.name}
            </span>
            <span class="flex-1" />
            <DiffCounts additions={stat().additions} deletions={stat().deletions} />
          </button>
        ) : (
          <button
            type="button"
            class={`${CHANGED_ROW} group`}
            style={{ "padding-left": padding() }}
            disabled={props.disabled}
            data-tip={node.path}
            onClick={() => props.onOpen(node.path)}
          >
            <Show when={hasFolders() || props.depth + row().depth > 0}>
              <span aria-hidden="true" class="size-3.5 shrink-0" />
            </Show>
            <FileIcon path={node.path} class="size-3.5 shrink-0" />
            <span class="min-w-0 flex-1 truncate font-mono text-[0.75rem] leading-4 text-[color-mix(in_srgb,var(--foreground)_85%,transparent)] group-hover:text-foreground">
              {node.name}
            </span>
            <DiffCounts additions={stat().additions} deletions={stat().deletions} />
          </button>
        );
      }}
    </For>
  );
}

interface IRowProps {
  id: string;
}

function useRow(props: IRowProps) {
  const thread = useEntity(useProvider(OpenThread));
  return {
    thread,
    item: () => timelineItem(thread(), props.id),
    inherited: () => thread().Rows[props.id]?.visibility === "inherited",
  };
}

interface IFoldHeaderProps {
  fold: IMessageFold;
  expanded: boolean;
  onToggle: () => void;
}

function FoldIcon(props: { kind: IMessageFold["Kind"] }) {
  return (
    <Dynamic
      component={props.kind === "agent" ? MessagesSquare : CalendarClock}
      class="size-4 shrink-0 stroke-2 text-muted-foreground"
    />
  );
}

function FoldSummary(props: { fold: IMessageFold }) {
  const taskTitle = useTaskTitle(() => props.fold.TaskId);
  const summary = () => taskTitle() ?? props.fold.Summary;
  return (
    <>
      <span class="min-w-0 flex-1 truncate" dir={textDirection(summary())}>
        {summary().normalize("NFC")}
      </span>
      <ChevronDown class="size-3.5 shrink-0 text-muted-foreground transition-transform group-aria-expanded/toggle:rotate-180" />
    </>
  );
}

/** Mounted once for each sender. */
function LinkedFoldHeader(props: IFoldHeaderProps & { threadId: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const linked = useLinkedThread([untrack(() => props.threadId)]);
  const title = () => linked.known()?.Title.trim() || props.fold.Sender?.Title;
  const label = () => title() || props.fold.Label;
  return (
    <div class="relative flex w-full min-w-0 items-center gap-1.5 pl-3 text-sm">
      <FoldIcon kind={props.fold.Kind} />
      <button
        type="button"
        class={`${FOLD_LABEL} ${title() ? FOLD_TITLE : ""} relative z-1 cursor-pointer rounded-sm underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring`}
        dir={title() ? textDirection(label()) : undefined}
        data-tip={`Open thread ${label()}`}
        onClick={() => dispatch(selectThread, environment, props.threadId)}
      >
        {label()}
      </button>
      <button
        type="button"
        class={`${FOLD_TOGGLE} flex-1 before:absolute before:inset-0`}
        aria-expanded={props.expanded ? "true" : "false"}
        aria-label={props.fold.Summary ? undefined : label()}
        onClick={() => props.onToggle()}
      >
        <FoldSummary fold={props.fold} />
      </button>
    </div>
  );
}

export function FoldHeader(props: IFoldHeaderProps) {
  return (
    <Show
      when={props.fold.Sender?.Openable ? props.fold.Sender.Ref.threadId : null}
      keyed
      fallback={
        <button
          type="button"
          class={`${FOLD_TOGGLE} w-full pl-3`}
          aria-expanded={props.expanded ? "true" : "false"}
          onClick={() => props.onToggle()}
        >
          <FoldIcon kind={props.fold.Kind} />
          <span
            class={`${FOLD_LABEL} ${props.fold.Sender?.Title ? FOLD_TITLE : ""}`}
            dir={props.fold.Sender?.Title ? textDirection(props.fold.Label) : undefined}
          >
            {props.fold.Label}
          </span>
          <FoldSummary fold={props.fold} />
        </button>
      }
    >
      {(threadId: string) => (
        <LinkedFoldHeader
          threadId={threadId}
          fold={props.fold}
          expanded={props.expanded}
          onToggle={() => props.onToggle()}
        />
      )}
    </Show>
  );
}

export function GuestName(props: { name: string }) {
  return (
    <p class="m-0 me-1 text-2xs text-guest-foreground">
      {props.name}
      <span class="sr-only"> (guest)</span>
    </p>
  );
}

function OpenAutomation() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  return (
    <button
      type="button"
      class="cursor-pointer rounded-sm border-0 bg-transparent p-0 text-xs text-muted-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() =>
        void dispatch(openView, environment, { Kind: "settings", Page: "scheduled-tasks" })
      }
    >
      Open automation
    </button>
  );
}

export function QueuedMessage(props: { runId: string }) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const sent = createMemo(() => {
    const held = runMessage(threadState(), props.runId);
    return held === undefined ? null : fromMessage(held);
  });
  const fold = createMemo(() => {
    const held = sent();
    return held === null
      ? null
      : messageFold(
          held,
          threadState().EnvironmentId,
          (threadId) => environmentState().Replica.Shell.Threads[threadId]?.title,
        );
  });
  const text = () => {
    const held = sent();
    return held === null ? "" : withLabels(displayText(held));
  };
  const guest = () => {
    const held = sent();
    return held === null ? undefined : guestName(held);
  };
  const [expanded, setExpanded] = createSignal(false);
  return (
    <Show
      when={fold()}
      fallback={
        <div class="min-w-0 flex-1">
          <Show when={guest()}>{(name) => <GuestName name={name()} />}</Show>
          <span>{text()}</span>
        </div>
      }
    >
      {(held) => (
        <div class="min-w-0 flex-1 rounded-2xl border border-dashed border-input">
          <FoldHeader
            fold={held()}
            expanded={expanded()}
            onToggle={() => setExpanded((open) => !open)}
          />
          <Show when={expanded()}>
            <span class="block max-h-96 overflow-auto px-3 pb-2 whitespace-pre-wrap">{text()}</span>
          </Show>
        </div>
      )}
    </Show>
  );
}

interface ISentRowProps extends IRowProps {
  continuesSteer?: boolean | undefined;
  /** Another of the person's messages sits right above, or right below. */
  joinsAbove?: boolean | undefined;
  joinsBelow?: boolean | undefined;
}

function UserRow(props: ISentRowProps) {
  const { thread, item, inherited } = useRow(props);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const message = () => {
    const held = item();
    return held?.type === "user_message" ? held : null;
  };
  const attachments = () => message()?.attachments ?? [];
  const sent = createMemo(() => {
    const held = message();
    return held === null ? null : fromItem(held);
  });
  const text = () => {
    const held = sent();
    return held === null
      ? ""
      : withoutVoiceReferences(displayText(held), held.context, attachments());
  };
  const body = createMemo(() => {
    const held = sent();
    return held === null || namesOnlyAttachments(held)
      ? { text: "", quotes: [] }
      : splitUserMessageFileQuotes(
          withoutVoiceReferences(displayMarkdown(held), held.context, attachments()),
          held.context?.records,
        );
  });
  const fold = createMemo(() => {
    const held = sent();
    return held === null
      ? null
      : messageFold(
          held,
          thread().EnvironmentId,
          (threadId) => environmentState().Replica.Shell.Threads[threadId]?.title,
        );
  });
  const guest = () => {
    const held = sent();
    return held === null ? undefined : guestName(held);
  };
  const steer = () => steerLabel(message()?.inputIntent, message()?.status, props.continuesSteer);
  const expanded = () => sessionState().ExpandedRows[props.id] === true;
  const createdAt = () => {
    const held = message();
    return held === null ? undefined : (held.startedAt ?? held.updatedAt);
  };
  const records = () => sent()?.context?.records ?? [];
  const source = () => ({ EnvironmentId: thread().EnvironmentId, ThreadId: thread().ThreadId });
  const copied = createMemo(() => {
    const context = copiedContext(text(), records(), source());
    return context === null
      ? { Text: withLabels(text()), Html: undefined }
      : { Text: text(), Html: encodeComposerContextClipboardHtml(text(), context) };
  });
  const words = () => (
    <>
      <Show when={body().text.trim()}>
        <Markdown text={body().text} fromUser message={sent() ?? undefined} />
      </Show>
      <Show when={body().quotes.length > 0}>
        <div class="flex min-w-0 flex-col gap-2.5 not-first:mt-2.5">
          <For each={body().quotes} keyed={false}>
            {(quote) => <FileQuoteCard quote={quote().record} />}
          </For>
        </div>
      </Show>
    </>
  );
  const sounds = () => attachments().filter(isSound);
  const others = () => attachments().filter((file) => !isSound(file));
  const hasWords = () => Boolean(body().text) || body().quotes.length > 0;
  const players = (bubble: boolean) => (
    <Show when={sounds().length > 0}>
      <div class="flex max-w-full min-w-0 flex-col items-start gap-1 not-last:mb-2">
        <For each={sounds()} keyed={(file) => file.id}>
          {(file) => (
            <SentSound file={file()} environmentId={thread().EnvironmentId} bubble={bubble} />
          )}
        </For>
      </div>
    </Show>
  );
  const actions = () => (
    <>
      <Show when={fold()?.TaskId}>
        <OpenAutomation />
      </Show>
      <Show when={createdAt()}>{(at) => <MessageTime at={at()} />}</Show>
      <EditFromHere id={props.id} />
      <Show when={text()}>
        <CopyButton text={copied().Text} html={copied().Html} label="Copy message" />
        <CopyPromptLink text={withLabels(text())} />
      </Show>
    </>
  );
  const actionsBeside = () => (
    <Show when={props.joinsBelow}>
      <div class={ACTIONS_BESIDE}>{actions()}</div>
    </Show>
  );
  const bubbled = () => hasWords() || sounds().length > 0;
  const lone = () => others().length === 1;
  const content = (folded: boolean) => (
    <>
      <div
        class={
          folded
            ? "contents"
            : "relative flex max-w-[80%] min-w-0 flex-col items-end gap-1 empty:hidden"
        }
        data-image-gallery
      >
        <For each={others()}>
          {(file) => (
            <UserAttachment
              environmentId={thread().EnvironmentId}
              file={file}
              joinsAbove={!folded && lone() && props.joinsAbove === true}
              joinsBelow={folded || Boolean(text()) || (lone() && props.joinsBelow === true)}
            />
          )}
        </For>
        <Show when={!folded && !bubbled()}>{actionsBeside()}</Show>
      </div>
      <Show when={bubbled()}>
        <Show
          when={!folded}
          fallback={
            <>
              {players(false)}
              {words()}
            </>
          }
        >
          <Show
            when={hasWords() || others().length > 0}
            fallback={
              <div class="relative max-w-full min-w-0">
                {players(true)}
                {actionsBeside()}
              </div>
            }
          >
            <div
              data-user-message-bubble
              class={`${BUBBLE} relative p-3 data-joins-above:rounded-tr-md data-joins-below:rounded-br-md`}
              data-joins-above={others().length > 0 || props.joinsAbove ? "" : undefined}
              data-joins-below={props.joinsBelow ? "" : undefined}
            >
              {players(false)}
              {words()}
              {actionsBeside()}
            </div>
          </Show>
        </Show>
      </Show>
    </>
  );
  return (
    <article
      class="group/row @container flex min-w-0 flex-col items-end gap-1 pb-4 data-inherited:opacity-70 data-joins-below:pb-1"
      data-inherited={inherited() ? "" : undefined}
      data-joins-below={props.joinsBelow ? "" : undefined}
      data-user-message={props.id}
      data-timeline-row-kind="message"
      data-message-role="user"
      data-find-row={props.id}
      onCopy={(event) => copyWithRecords(event, records(), source())}
    >
      <Show when={message()?.freshContext}>
        <p class={`${WORK_LINE} m-0 w-full pb-2 text-secondary-label`}>
          <span class={WORK_ICON}>
            <Eraser class="stroke-2 opacity-70 light:brightness-60" />
          </span>
          New session
        </p>
      </Show>
      <Show when={sent() !== null && attribution(sent()!) === "t3code"}>
        <p class={NOTE}>Sent by T3 Code</p>
      </Show>
      <Show when={guest()}>{(name) => <GuestName name={name()} />}</Show>
      <Show when={steer()}>
        {(label) => (
          <p class={NOTE} data-tip={label().Tip ?? undefined}>
            <Show when={label().Text}>
              <Redo2 />
              {label().Text}
              <Show when={label().Problem}>
                <span aria-hidden="true">·</span>
              </Show>
            </Show>
            <Show when={label().Problem}>
              {(problem) => <span class="text-destructive">{problem()}</span>}
            </Show>
          </p>
        )}
      </Show>
      <Show
        when={fold()}
        fallback={
          <Show when={guest() !== undefined} fallback={content(false)}>
            <div
              class={`${BUBBLE_SHAPE} flex flex-col gap-2 bg-guest-surface p-3`}
              data-user-message-bubble
            >
              {content(true)}
            </div>
          </Show>
        }
      >
        {(held) => (
          <div
            class={`${BUBBLE} data-expanded:w-[80%]`}
            data-expanded={expanded() ? "" : undefined}
            data-user-message-bubble
          >
            <FoldHeader
              fold={held()}
              expanded={expanded()}
              onToggle={() => void dispatch(toggleRowExpanded, session, props.id)}
            />
            <Show when={expanded()}>
              <div class="flex max-h-96 flex-col gap-2 overflow-auto px-3 pb-3">
                {content(true)}
              </div>
            </Show>
          </div>
        )}
      </Show>
      <Show when={fold() === null || expanded()}>
        <div class={ACTIONS_BELOW} data-beside={props.joinsBelow ? "" : undefined}>
          {actions()}
        </div>
      </Show>
    </article>
  );
}

function EditFromHere(props: IRowProps) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const sessionRevertTargets = useSelect(revertTargets, session);
  const sessionThreadWorking = useSelect(threadWorking, session);
  const turn = () => sessionRevertTargets()[props.id];
  const rewinding = useInFlight(editFromHere, () => sessionState());
  const environmentState = useEntity(useProvider(Environment));
  const files = useResource(() => sessionState(), "Composer/Files");
  /** An image is listed as preparing for a moment after the draft has it. */
  const preparing = () =>
    (files.value()?.Preparing ?? []).some(
      ({ Id, Place }) =>
        Place === undefined && !sessionState().Attachments.some((file) => file.Id === Id),
    );
  return (
    <Show when={turn() !== undefined}>
      <Button
        variant="ghost"
        size="xs"
        aria-label="Edit from here"
        data-tip="Edit from here"
        disabled={
          rewinding() ||
          sessionThreadWorking() ||
          !sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)
        }
        onClick={() => {
          const at = turn();
          if (at === undefined) return;
          void dispatch(editFromHere, session, props.id, at, preparing()).then((filled) => {
            if (filled) focusComposerAtEnd(sessionState().ThreadId);
          });
        }}
      >
        <Pencil class="size-3" />
      </Button>
    </Show>
  );
}

function ForkFromHere(props: IRowProps) {
  const { thread, item } = useRow(props);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const forking = useInFlight(forkFromRun, () => sessionState());
  const runId = () => {
    const held = item();
    return held === undefined || held.runId === null || !canForkItem(thread(), held)
      ? null
      : held.runId;
  };
  return (
    <Show when={runId()}>
      {(run) => (
        <Button
          variant="ghost"
          size="xs"
          aria-label="Fork from this response"
          data-tip="Fork from this response"
          disabled={forking()}
          onClick={() =>
            void dispatch(
              forkFromRun,
              session,
              thread().Rows[props.id]?.sourceThreadId ?? thread().ThreadId,
              run(),
            )
          }
        >
          <GitFork class={forking() ? "size-3 motion-safe:animate-pulse" : "size-3"} />
        </Button>
      )}
    </Show>
  );
}

// Follows AssistantReplyButton in apps/web/src/components/chat/TimelineAssistantRows.tsx.
function ReplyToThis(props: IRowProps & { text: string }) {
  const { thread, item } = useRow(props);
  const environmentState = useEntity(useProvider(Environment));
  const reply = () => {
    const held = item();
    if (held?.type !== "assistant_message") return;
    const drawn = document.querySelector<HTMLElement>(
      `[data-reply="${CSS.escape(props.id)}"] .chat-markdown`,
    );
    const opening = captureAssistantMessageOpening(drawn, props.text);
    if (opening === null) return;
    const { EnvironmentId, ThreadId } = thread();
    const { Threads } = environmentState().Replica.Shell;
    const request: IReplyRequest = {
      ThreadId,
      Record: replyRecord({
        EnvironmentId,
        ThreadId,
        MessageId: held.messageId,
        ItemId: props.id,
        Opening: opening,
        Subagents: responseSubagents(thread(), props.id, (id) => Threads[id]?.title),
      }),
      Taken: false,
    };
    window.dispatchEvent(new CustomEvent(REPLY_EVENT, { detail: request }));
    if (!request.Taken)
      toastManager.add({
        type: "warning",
        title: "The composer is not ready",
        description: "Try replying after the connection or pending input is resolved.",
      });
  };
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      aria-label="Reply to this response"
      data-tip="Reply to this response"
      onClick={reply}
    >
      <Reply class="size-3" />
    </Button>
  );
}

function CopyPromptLink(props: { text: string }) {
  const link = createMemo(() => promptLinkFor(props.text));
  return (
    <Show when={link()}>
      {(url) => <CopyButton text={url()} label="Copy prompt link" icon={<Link class="size-3" />} />}
    </Show>
  );
}

export function RewindDialog() {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionRewindConfirm = useSelect(rewindConfirm, session);
  return (
    <Presence when={sessionRewindConfirm()}>
      {(entry) => {
        const choose = (choice?: IRewindChoice) =>
          void dispatch(chooseRewind, session, entry().id, choice);
        return (
          <AlertDialog onClose={() => choose()}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Edit from here?</AlertDialogTitle>
                <AlertDialogDescription>
                  <Show
                    when={entry().request.FileRestore === "repositories"}
                    fallback="Rewind chat to before this message. Your prompt and attachments return to the composer. “Revert files too” also undoes your own edits."
                  >
                    Rewind chat to before this message. Your prompt and attachments return to the
                    composer. “Revert repositories too” also undoes your own edits in this thread’s
                    repository worktrees. Files in the project folder itself stay as they are.
                  </Show>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button
                  variant="destructive-outline"
                  disabled={entry().request.FileRestore === null}
                  onClick={() => choose("restoreFiles")}
                >
                  {entry().request.FileRestore === "repositories"
                    ? "Revert repositories too"
                    : "Revert files too"}
                </Button>
                <Button onClick={() => choose("keepChanges")}>Revert and keep changes</Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        );
      }}
    </Presence>
  );
}

/** A reply's copy and time, shown on the last reply of a settled response. */
export function MessageMeta(props: IRowProps & { standalone?: boolean }) {
  const { item } = useRow(props);
  const text = () => {
    const held = item();
    return held === undefined ? undefined : viewOf(held).Body;
  };
  const updatedAt = () => (item()?.status === "completed" ? item()?.updatedAt : undefined);
  const repliable = useContext(MediaAttaching);
  return (
    <div
      class={
        props.standalone === true
          ? `${ACTIONS} px-1 pt-0.5 pb-4`
          : `${ACTIONS} ${ACTIONS_ON_HOVER} mt-1.5`
      }
    >
      <Show when={updatedAt()}>
        {(at) => (
          <>
            <Show when={text()}>{(body) => <CopyButton text={body()} label="Copy message" />}</Show>
            <ForkFromHere id={props.id} />
            <Show when={repliable() && text()?.trim() && text()}>
              {(body) => <ReplyToThis id={props.id} text={body()} />}
            </Show>
            <MessageTime at={at()} />
          </>
        )}
      </Show>
    </div>
  );
}

const MESSAGE_TONES: Record<string, string> = {
  assistant:
    "group/row min-w-0 px-1 pt-0.5 pb-4.5 [&_.chat-markdown]:text-[color-mix(in_srgb,var(--foreground)_90%,transparent)]",
  plan: "mb-4 min-w-0 rounded-xl border border-border bg-card px-4 py-3",
};

function MessageRow(props: IRowProps & { meta: boolean; files?: string | undefined }) {
  const { item, inherited } = useRow(props);
  const view = createMemo(() => {
    const held = item();
    return held === undefined ? undefined : viewOf(held);
  });
  const streaming = () => {
    const held = item();
    return held !== undefined && "streaming" in held && held.streaming;
  };
  return (
    <article
      class={`${MESSAGE_TONES[view()?.Tone ?? ""] ?? "min-w-0"} data-inherited:opacity-70`}
      data-inherited={inherited() ? "" : undefined}
      data-reply={view()?.Tone === "assistant" ? props.id : undefined}
      data-timeline-row-kind={view()?.Tone === "plan" ? "proposed-plan" : "message"}
      data-message-role={view()?.Tone === "assistant" ? "assistant" : undefined}
      data-find-row={
        item()?.type === "assistant_message" || item()?.type === "proposed_plan"
          ? props.id
          : undefined
      }
    >
      <Show when={view()?.Tone === "plan"}>
        <header class="mb-2 text-[0.75rem] font-medium text-muted-foreground">
          {view()?.Label}
        </header>
      </Show>
      <Show when={view()?.Body}>
        {(text) => (
          <Body
            id={props.id}
            text={text()}
            format={view()?.Format ?? "text"}
            streaming={streaming()}
            reply={view()?.Tone === "assistant"}
          />
        )}
      </Show>
      <Show when={view()?.Tone === "assistant" && props.files}>
        {(id) => <TurnChangedFiles id={id()} class="mt-4" />}
      </Show>
      <Show when={view()?.Tone === "assistant" && props.meta}>
        <MessageMeta id={props.id} />
      </Show>
    </article>
  );
}

// Follows AssistantChangedFilesSection in stock's TimelineAssistantRows.tsx, which draws nothing
// for a turn with no changes (`turnHasChanges`).
function TurnChangedFiles(props: IRowProps & { class: string }) {
  const { thread, item } = useRow(props);
  const changesByRun = useSelect(turnRepositories, useProvider(OpenThread));
  const card = createMemo(() => {
    const held = item();
    if (held?.type !== "checkpoint") return null;
    const repositories = held.runId === null ? undefined : changesByRun().get(held.runId);
    return turnHasChanges({ files: held.files, repositories })
      ? { Item: held, repositories }
      : null;
  });
  return (
    <Show when={card()}>
      {(held) => (
        <ChangedFiles
          item={held().Item}
          turn={diffTurnOf(thread(), held().Item)}
          repositories={held().repositories}
          class={props.class}
        />
      )}
    </Show>
  );
}

function ChangedFilesRow(props: IRowProps) {
  return <TurnChangedFiles id={props.id} class="mx-1 mb-12" />;
}

// Stock draws these as their own cards, so they keep this client's wording.
const EVENT_TYPES = new Set<IWireTurnItem["type"]>([
  "fork",
  "handoff",
  "run_interrupt_request",
  "run_interrupt_result",
  "checkpoint",
]);

const ALWAYS_EXPANDS = new Set<IWireTurnItem["type"] | undefined>([
  "command_execution",
  "file_change",
]);

// Follows WorkLogDetails in apps/web/src/components/chat/WorkLog.tsx, and QuestionAnswerHistory in
// TimelineWorkEntryRow.tsx for an answered question.
const detailsClass = (type: IWireTurnItem["type"] | undefined, answered: boolean) =>
  answered
    ? "ms-7.5 mt-2"
    : type === "file_change"
      ? "ms-1 my-0.5"
      : type !== undefined && INSPECTED_TYPES.has(type)
        ? "ms-1 mt-0.5 mb-1.5 pb-2"
        : "ms-7 px-0.5 py-1";

export function WorkRow(props: IRowProps & { single?: boolean; grouped?: boolean }) {
  const { thread, item, inherited } = useRow(props);
  const session = useProvider(ThreadSession);
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const workspaceRoot = useWorkspaceRoot();
  const view = createMemo(() => {
    const held = item();
    if (held === undefined) return undefined;
    const base = viewOf(
      held,
      held.type === "file_change" ? fileChangeCounts(thread(), held) : null,
    );
    if (EVENT_TYPES.has(held.type)) return { ...base, Answers: null, Failed: false, Icon: null };
    const entry = workLogEntry(held);
    const answered = answeredQuestions(held);
    const label = !props.single
      ? workEntryDisplayLabel(entry, workspaceRoot())
      : toolGroupAction(entry) === "edit"
        ? summarizeToolGroup([entry]).summary
        : singleToolCallLabel(entry, workspaceRoot());
    const severity = workEntrySeverity(entry);
    return {
      ...base,
      Tone: severity ?? (base.Tone === "error" ? ("tool" as const) : base.Tone),
      Label: answered?.Heading || label,
      Answers: answered?.Preview || null,
      Failed: severity === null && workEntryDisplayIndicatesToolFailure(entry),
      Icon: workEntryIcon(entry),
    };
  });
  const counts = () => {
    const held = item();
    return held?.type === "file_change" ? fileChangeCounts(thread(), held) : null;
  };
  const diffTurn = createMemo(() => {
    const held = item();
    return held === undefined ? null : diffTurnOf(thread(), held);
  });
  const expanded = () => sessionState().ExpandedRows[props.id] === true;
  const live = () => {
    const status = item()?.status;
    return status === "running" || status === "pending" || status === "waiting" ? status : null;
  };
  const label = () => (
    <>
      <RowIcon type={item()?.type} icon={view()?.Icon ?? null} failed={view()?.Failed === true} />
      <Show
        when={signInNotice(item())}
        fallback={<span class="min-w-0 flex-initial truncate">{view()?.Label}</span>}
      >
        {(notice) => (
          <>
            <button
              type="button"
              class={`min-w-0 flex-initial cursor-pointer rounded-md text-left ${ROW_FOCUS} ${expanded() ? "wrap-anywhere" : "truncate"}`}
              aria-expanded={expanded() ? "true" : "false"}
              onClick={() => void dispatch(toggleRowExpanded, session, props.id, undefined)}
            >
              {view()?.Label}
            </button>
            <McpSignInAction notice={notice()} />
          </>
        )}
      </Show>
      <Show when={view()?.Answers}>
        {(answers) => (
          <span
            dir="auto"
            class={`min-w-0 truncate ${expanded() ? "text-muted-foreground" : "text-foreground"}`}
          >
            {answers()}
          </span>
        )}
      </Show>
      <Show when={counts()}>
        {(held) => <DiffCounts additions={held().additions} deletions={held().deletions} />}
      </Show>
      <Show when={live()}>
        <span class="flex-none text-[0.75rem] text-info-foreground">{live()}</span>
      </Show>
      <Show when={view()?.Failed && view()?.Icon?.Icon}>
        <X class="size-3 shrink-0 text-tool-error-icon/40" />
      </Show>
    </>
  );
  const streamsOutput = useSelect(streamsCommandOutput, session);
  const detail = () => sessionState().ToolDetails[props.id];
  const sourceThreadId = () => thread().Rows[props.id]?.sourceThreadId ?? thread().ThreadId;
  const inspected = () => {
    const held = item();
    return held !== undefined && INSPECTED_TYPES.has(held.type) ? held : undefined;
  };
  const answered = () => {
    const held = item();
    return held?.type === "user_input_request" && held.questionAnswer !== undefined;
  };
  const bodyText = () => {
    const fetched = detail()?.Item;
    return fetched != null && fetched.type === item()?.type ? viewOf(fetched).Body : view()?.Body;
  };
  const body = (pre?: string) => (
    <Show when={bodyText()}>
      {(text) => <Body id={props.id} text={text()} format={view()?.Format ?? "text"} pre={pre} />}
    </Show>
  );
  const tone = () => view()?.Tone;
  return (
    <article
      class="group/row relative min-w-0 rounded-md px-0.5 py-0.5 data-grouped:min-h-7 data-grouped:shrink-0 data-grouped:py-0 data-inherited:opacity-70"
      data-grouped={props.grouped ? "" : undefined}
      data-timeline-row-kind="work"
      data-tone={tone()}
      data-inherited={inherited() ? "" : undefined}
      data-action={diffTurn() !== null ? "" : undefined}
      data-failed={view()?.Failed === true ? "" : undefined}
      data-find-row={answered() ? props.id : undefined}
    >
      <Show
        when={
          view()?.Collapsed && (view()?.Body || view()?.Detail || ALWAYS_EXPANDS.has(item()?.type))
        }
        fallback={
          <>
            <div class={`${workLine(tone())} group-data-action/row:pr-18`}>{label()}</div>
            {body(
              view()?.Format !== "text"
                ? WORK_PRE
                : item()?.type === "error"
                  ? ERROR_TEXT
                  : WORK_TEXT,
            )}
          </>
        }
      >
        {/* Setting open fires toggle too, so only a change from the held state toggles it. */}
        <details
          open={expanded()}
          onToggle={(event) => {
            if (event.currentTarget.open === expanded()) return;
            const held = item();
            const fetch = held === undefined ? null : rowFetch(held, streamsOutput());
            const ThreadId = sourceThreadId();
            dispatch(
              toggleRowExpanded,
              session,
              props.id,
              held === undefined || fetch === null
                ? undefined
                : fetch === "output"
                  ? { ThreadId, Fetch: fetch }
                  : { ThreadId, Fetch: fetch, Revision: detailRevision(held) },
            );
          }}
        >
          <summary
            class={`${workLine(tone())} ${SUMMARY} ${tone() === "quiet" || tone() === "error" || tone() === "warning" ? "" : "hover:text-foreground"}`}
          >
            {label()}
            <span
              class="ml-auto flex size-4 flex-none items-center justify-center not-in-open:opacity-0 not-in-open:transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100"
              aria-hidden="true"
            >
              <ChevronRight class="size-3 text-icon-muted opacity-70 transition-transform duration-200 in-open:rotate-90" />
            </span>
          </summary>
          <div
            class={detailsClass(item()?.type, answered())}
            data-find-text={answered() ? "" : undefined}
          >
            <Show
              when={inspected()}
              fallback={
                <>
                  <Show when={detail()}>{(held) => <ToolDetailNote detail={held()} />}</Show>
                  {body()}
                </>
              }
            >
              {(held) => (
                <Show when={expanded()}>
                  <ToolInspector
                    id={props.id}
                    item={held()}
                    detail={detail()}
                    liveOutput={sessionState().CommandOutputs[props.id] !== undefined}
                    label={view()?.Label ?? ""}
                    onOpenDiff={() =>
                      void dispatch(openToolDiff, environment, sourceThreadId(), props.id)
                    }
                  />
                </Show>
              )}
            </Show>
          </div>
        </details>
      </Show>
      <Show when={diffTurn()}>
        {(turn) => (
          <Button
            variant="ghost-muted"
            size="xs"
            class="absolute top-0.5 right-0.5"
            onClick={() => {
              const held = item();
              const path = held?.type === "file_change" ? fileChangePath(thread(), held) : null;
              void dispatch(openTurnDiff, environment, sessionState().ThreadId, turn(), path);
            }}
          >
            View diff
          </Button>
        )}
      </Show>
    </article>
  );
}

// Follows ContextCompactionTimelineRow in apps/web/src/components/chat/MessagesTimeline.tsx.
function CompactionDivider(props: { label: string; failure?: string | null; failed?: boolean }) {
  const line = "h-px flex-1 bg-border/70 group-data-failed/divider:bg-destructive/30";
  return (
    <div
      role="separator"
      data-timeline-row-kind="context-compaction"
      aria-label={props.failure ? `${props.label}: ${props.failure}` : props.label}
      class="group/divider flex w-full items-center gap-3 py-1 text-xs text-muted-foreground data-failed:text-destructive"
      data-failed={props.failed ? "" : undefined}
    >
      <span class={line} />
      <span class="flex min-w-0 items-center gap-1.5 [&_svg]:size-3 [&_svg]:flex-none">
        <Show when={props.failed} fallback={<Minimize2 />}>
          <CircleAlert />
        </Show>
        <span class="truncate">{props.label}</span>
        <Show when={props.failure}>
          <span class="min-w-0 opacity-80 select-text">· {props.failure}</span>
        </Show>
      </span>
      <span class={line} />
    </div>
  );
}

export function CompactionRow(props: { id: string; age: string | null }) {
  const { thread, item } = useRow(props);
  const compaction = createMemo(() => {
    const held = item();
    return held?.type === "compaction" ? held : null;
  });
  return (
    <Show when={compaction()}>
      {(held) => (
        <CompactionDivider
          label={compactionLabel(held(), compactionReason(thread(), held()), props.age)}
          failure={compactionFailure(held())}
          failed={held().status === "failed"}
        />
      )}
    </Show>
  );
}

/** A bare `/compact` prompt waiting for its compaction to arrive. */
export function CompactingRow(props: { id: string; pending: boolean }) {
  const { thread, item } = useRow(props);
  const label = () => {
    if (!props.pending) return "Context compaction";
    const held = item();
    const reason = held === undefined ? undefined : compactionReason(thread(), held);
    return reason === undefined ? "Compacting context" : IDLE_COMPACTING_LABELS[reason];
  };
  return <CompactionDivider label={label()} />;
}

function NotificationRow(props: IRowProps) {
  const { thread, item, inherited } = useRow(props);
  const card = createMemo(() => {
    const held = item();
    if (held?.type !== "notification" || inherited()) return null;
    const agent = notifiedSubagent(thread().Subagents, held);
    return agent === null ? null : { Item: held, Agent: agent };
  });
  return (
    <Show when={card()} fallback={<WorkRow id={props.id} />}>
      {(held) => <SubagentNotification item={held().Item} agent={held().Agent} />}
    </Show>
  );
}

/** A sent message, or a workflow's opening where the message is its script. */
function SentRow(props: ISentRowProps) {
  const { thread, item } = useRow(props);
  const environmentState = useEntity(useProvider(Environment));
  const opening = createMemo(() => {
    const parentId = workflowParentId(thread());
    if (parentId === null) return null;
    const held = workflowOpening(thread(), environmentState().Replica.OpenThreads[parentId]);
    const sent = item();
    return sent?.type === "user_message" && sent.messageId === held?.messageId ? held : null;
  });
  return (
    <Show
      when={opening()}
      fallback={
        <UserRow
          id={props.id}
          continuesSteer={props.continuesSteer}
          joinsAbove={props.joinsAbove}
          joinsBelow={props.joinsBelow}
        />
      }
    >
      {(held) => <WorkflowOpeningBlock id={props.id} opening={held()} />}
    </Show>
  );
}

type ILaidOutRowProps = ISentRowProps & {
  meta: boolean;
  files?: string | undefined;
};

const ROWS: Record<string, Component<ILaidOutRowProps>> = {
  user: SentRow,
  message: MessageRow,
  "changed-files": ChangedFilesRow,
  work: WorkRow,
  subagent: SubagentRow,
  notification: NotificationRow,
  asked: AskedRow,
  "sign-in": SignInRow,
  "html-render": HtmlRenderRow,
  "mcp-app": McpAppRow,
};

// Follows HtmlRenderTimelineRow in apps/web/src/components/chat/TimelineAssistantRows.tsx.
function HtmlRenderRow(props: IRowProps) {
  const { item } = useRow(props);
  const embed = createMemo(
    () => {
      const held = item();
      const found = held === undefined ? null : embedOf(held);
      return found?.Kind === "html-render" ? found.HtmlRender : null;
    },
    {
      equals: (left, right) =>
        left === right ||
        (left !== null && right !== null && htmlRenderReferencesEqual(left, right)),
    },
  );
  return (
    <Show when={embed()} keyed>
      {(htmlRender) => (
        <div class="ms-(--html-preview-lane-offset,0px) w-(--html-preview-lane-width,auto) min-w-0 px-1">
          <HtmlRenderFrame htmlRender={htmlRender} />
        </div>
      )}
    </Show>
  );
}

// Follows McpAppTimelineRow in apps/web/src/components/chat/TimelineAssistantRows.tsx.
function McpAppRow(props: IRowProps) {
  const { thread, item } = useRow(props);
  const app = createMemo(
    () => {
      const held = item();
      const found = held === undefined ? null : embedOf(held);
      return found?.Kind === "mcp-app" ? found.App : null;
    },
    {
      equals: (left, right) =>
        left === right || (left !== null && right !== null && mcpAppReferencesEqual(left, right)),
    },
  );
  const row = () => thread().Rows[props.id];
  return (
    <>
      <WorkRow id={props.id} />
      <Show when={app()} keyed>
        {(held) => (
          <div class="min-w-0 px-1">
            <McpAppFrame
              app={held}
              threadId={row()?.sourceThreadId ?? thread().ThreadId}
              itemId={props.id}
            />
          </div>
        )}
      </Show>
    </>
  );
}

function AskedRow(props: IRowProps) {
  const { item } = useRow(props);
  return <Show when={item()}>{(held) => <ItemRequestRow id={props.id} item={held()} />}</Show>;
}

function SignInRow(props: IRowProps) {
  const { item } = useRow(props);
  return <Show when={signInNotice(item())}>{(notice) => <McpSignInCard notice={notice()} />}</Show>;
}

function rowKind(item: IWireTurnItem): string | null {
  switch (item.type) {
    case "system_notice":
      return signInNotice(item)?.Requested === true ? "sign-in" : "work";
    case "user_message":
      return "user";
    case "assistant_message":
    case "proposed_plan":
    case "todo_list":
      return "message";
    case "checkpoint":
      return "changed-files";
    case "approval_request":
      return item.status === "waiting" ? null : "work";
    case "dynamic_tool":
      return embedOf(item)?.Kind ?? (viewOf(item).Tone === "assistant" ? "message" : "work");
    case "subagent":
    case "notification":
      return item.type;
    case "secret_request":
    case "link_request":
    case "feedback_request":
    case "handoff_request":
      return "asked";
    default:
      return "work";
  }
}

export function TimelineRow(props: ILaidOutRowProps) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const kind = createMemo(() => {
    const item = timelineItem(threadState(), props.id);
    return item === undefined || !isRowVisible(threadState(), props.id) ? null : rowKind(item);
  });
  return (
    <Dynamic
      component={ROWS[kind() ?? ""]}
      id={props.id}
      meta={props.meta}
      files={props.files}
      continuesSteer={props.continuesSteer}
      joinsAbove={props.joinsAbove}
      joinsBelow={props.joinsBelow}
    />
  );
}
