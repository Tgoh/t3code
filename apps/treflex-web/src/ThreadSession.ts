import {
  type ActiveTurnComposerAction,
  resolveComposerDispatchMode,
} from "@t3tools/client-runtime/state/composer-dispatch";
import {
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  canDetachThreadProviderSession,
  deriveThreadQueueWorkflowState,
  resolveLatestMergeBackRun,
  threadCanSteer,
  threadSupportsProviderHandoff,
} from "@t3tools/client-runtime/state/thread-workflows";
import { COMPACT_COMMAND_PATTERN } from "@t3tools/client-runtime/state/context-window";
import { getAntigravitySendBlockReason } from "@t3tools/client-runtime/provider-setup";
import { removeInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { attachmentContextIdsForRecord } from "@t3tools/client-runtime/queued-run-edit";
import { mediaFileReference } from "@t3tools/client-runtime/media-reference";
import { sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { rewindFileRestore } from "@t3tools/client-runtime/state/thread-repositories";
import {
  questionAnswerModel,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { resolveTranscriptCommit } from "@t3tools/client-runtime/voice-input";
import {
  type AssetResource,
  type BrowserProfile,
  DEFAULT_BROWSER_AUTO_SHOW_FLOATING_PREVIEW,
  type ModelSelection,
  type PreviewAppearancePreference,
  type PreviewViewportSetting,
  type PreviewZoomFactor,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type ProjectScript,
  ThreadId,
} from "@t3tools/contracts";
import {
  restoreAttachmentOnlyBootstrapPrompt,
  stripAttachmentOnlyBootstrapPrompt,
} from "@t3tools/shared/composerContextReferences";
import {
  isClearComposerCommand,
  isForkComposerCommand,
  parseSideChatCommand,
} from "@t3tools/shared/composerTrigger";
import { trimMessageText } from "@t3tools/shared/model";
import {
  answer,
  askKind,
  type AskOf,
  attempt,
  CallCancelled,
  closeResource,
  entity,
  EntityRemoved,
  generateGuid,
  getData,
  type ActionGenerator,
  type AskId,
  type Entity,
  type Id,
  type OpenGenerator,
  type ResourceDeliveryOf,
  type ResourceHandle,
  type SelectorGenerator,
  inFlight,
  named,
  open,
  openResource,
  publishToNearest,
  isEnded,
  resource,
  select,
  handOff,
  startTimer,
  stopTimer,
  transientKind,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  browserDefaults,
  browserTabShown,
  changeFloat,
  closeBrowserTab,
  floatingTab,
  floatTab,
  holdTab,
  type IBrowser,
  type IBrowserPage,
  type IRevealedTab,
  pageOf,
  panelTabs,
  recordVisit,
} from "./Browser";
import { openBrowserTabEffect } from "./Infrastructure/browserEffects";
import {
  assetUrlEffect,
  forkThreadEffect,
  mergeBackEffect,
  type IDispatchMode,
  type IModelFavorite,
  type IProviderOption,
  type IQueuedAttachments,
  type IQueueOperation,
  type IStartTurn,
  type IWireAttachment,
  type IWireInteractionMode,
  type IWireMessageContext,
  type IWireModelSelection,
  type IWireRuntimeMode,
  queueCommandEffect,
  rewindEffect,
  startTurnEffect,
  sendThreadCommand,
  stopThreadEffect,
  taskFolderEffect,
  threadFamilyEffect,
  withCommandId,
} from "./Infrastructure/commandEffects";
import {
  followDiffStatus,
  type IDiffDefaultScope,
  type IDiffPanel,
  type IDiffScope,
  type IKeptDiff,
  boundPatches,
  ignoresWhitespace,
  isGitScope,
  keepDiff,
  keptDiffKey,
  loadDiff,
  unfollowDiff,
} from "./Diff";
import type { IDeviceWork } from "./DeviceTabs";
import {
  contextOf,
  draftableRecords,
  type IContextRecord,
  keepRecords,
  referencedRecords,
  titleText,
  withPrompt,
  withRecord,
} from "./contextRecords";
import { composerCaretEffect } from "./Infrastructure/composerRequests";
import {
  getDefaultDraftWorkspace,
  type IDraftWorkspace,
  type INewWorktree,
  pullRequestToLink,
} from "./draftWorkspace";
import { type IFilePanel, type IFileSource, loadFile } from "./FilePanel";
import { draftFileResource, panelFilePath, previewPath, previewsFromUrl } from "./filePreview";
import { keepTreePlace, retryFailedFolders, settleTree } from "./FileTree";
import { detailRevision, type IToolDetail, loadToolDetail, rowFetch } from "./ToolDetail";
import type { IGitWork } from "./GitWork";
import { type IReplyRecord, withReply } from "./reply";
import { type IHistoryWindow, loadEarlier } from "./HistoryWindow";
import type { IAddressView } from "./Infrastructure/address";
import type { IClosedTab } from "./Infrastructure/closedTabsMemory";
import type { IComposerFilesView, IPickedFile } from "./Infrastructure/composerFiles";
import type { ITranscript } from "./Infrastructure/dictation";
import { settlePendingKeysEffect } from "./Infrastructure/pendingKeys";
import {
  type IReachedRepositories,
  reachedRepositoriesEffect,
} from "./Infrastructure/sourceControlEffects";
import {
  storeDraftEffect,
  storedDraftEffect,
  storedDraftFilesEffect,
  storeDraftFilesEffect,
  type IHeldSend,
  type IQueuedEdit,
  type ITurnIds,
} from "./Infrastructure/draftMemory";
import {
  type IChangedFilesCard,
  storeChangedFilesEffect,
  storedChangedFilesEffect,
} from "./Infrastructure/changedFilesMemory";
import {
  rememberedModelKey,
  rememberedModelsEffect,
  rememberModelEffect,
} from "./Infrastructure/modelMemory";
import type { IAppearanceMode } from "./colorScheme";
import type { IThemes } from "./themes";
import {
  anySupportedModes,
  compatibleRuntimeMode,
  dispatchSelection,
  type IInstanceBadge,
  keepingModel,
  modelChangeBlock,
  modelTraits,
  pickedSelection,
  providerOf,
  withSteppedEffort,
} from "./modelOptions";
import { blamesWorkspace, checkWorkspace, workspaceFolder } from "./missingWorkspace";
import { compactBeforeSendTokens } from "./compaction";
import { movedBranch } from "./composerNotices";
import type { IWireProject, IWireTurnItem } from "./Infrastructure/wire";
import { recordingSeconds } from "./attachmentIntake";
import {
  ACTIVE_RUN,
  diffTurns,
  type IOpenThread,
  isRowVisible,
  folderIsRepository,
  gitRepositories,
  type IGitRepository,
  latestDiffTurn,
  newestRun,
  pendingApprovalIds,
  pendingQuestionIds,
  queuedRunIds,
  requestItems,
  runMessage,
  settleEndedWork,
  showsCopy,
  threadSynchronized,
  timelineItem,
  UNSETTLED_ITEM,
} from "./OpenThread";
import {
  type IRememberedSurface,
  type IReopenableSurface,
  rememberedPanelEffect,
  rememberPanelEffect,
} from "./Infrastructure/rightPanelMemory";
import {
  followPullRequest,
  getDefaultPullRequestPanel,
  type IPullRequestPanel,
  unfollowPullRequest,
} from "./PullRequest";
import {
  bringForward,
  browserSurfaceId,
  browserTabsOf,
  deviceSurfaceId,
  DIFF_SURFACE,
  diffOf,
  FILES_SURFACE,
  fileOf,
  fileSurfaceId,
  getDefaultRightPanel,
  hidePanel,
  type IDeviceTarget,
  type IFilesPlace,
  isPreviewTab,
  type IRightPanel,
  type ISurface,
  type ITerminalSurface,
  matchBrowserTabs,
  movedOrder,
  openSurface,
  pullRequestsOf,
  removeSurfaces,
  shownSurface,
  shownTree,
  surfaceId,
  surfaceOf,
  terminalOf,
  terminalTabsOf,
} from "./RightPanel";
import type { IPanelOffers } from "./ProactivePanels";
import { type IPromptHistoryEntry, promptHistoryEntries, recallablePrompt } from "./promptHistory";
import {
  availableRevertTurnCounts,
  findRevertCheckpoint,
  type IRewindOutcome,
  type IRewindWatch,
  revertTurnCounts,
  rewindOutcome,
  rewindWatch,
  rewoundPrompt,
  threadStartAvailable,
  unsettledRunId,
} from "./rewind";
import {
  carryIntoPrompt,
  type IFilePlace,
  type IQuestion,
  type IQuestionDraft,
  type IQuestionPlace,
  type IQueuedPlace,
  isQueuedPlace,
  questionProgress,
  samePlace,
  seededDrafts,
} from "./questions";
import type { IBackgroundState } from "./backgroundWork";
import { type IResumePlan, resumePlan } from "./resumeThread";
import { canClear, type ILatestFork, latestFork, sideChatOffer } from "./slashCommands";
import {
  answerRequest,
  canAnswer,
  declineRequest,
  type IRuntimeRequest,
  Responding,
} from "./RuntimeRequest";
import { minute } from "./Infrastructure/clock";
import { draftModel, projectRuntimeMode } from "./newThreadDefaults";
import { getDefaultIssuePanel, type IIssuePanel, showIssue } from "./Issue";
import { linkPullRequest, readyWorkspace, settleWorkspace } from "./newThreadWorkspace";
import { type IModelStart, sendToModels } from "./SeveralModels";
import { delay } from "./Infrastructure/delay";
import type { IThreadFind } from "./threadFind";
import { arrive, stopJump } from "./threadJump";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { type IShell, shellSynchronized, threadGroupsOn } from "./Shell";
import type { IThreadGroup } from "./threadGroups";
import type { INotificationMode } from "./threadNotifications";
import {
  isUnanswered,
  ServerError,
  serverFailure,
  unansweredFailure,
} from "./Infrastructure/serverError";
import type { IEnvironmentSession } from "./Infrastructure/environmentInfo";
import { typingElsewhereEffect } from "./Infrastructure/terminalFocus";
import { toast, toastFailure } from "./Infrastructure/toasts";
import {
  activateShell,
  detachTerminal,
  endShell,
  type IServerTerminals,
  type ITerminal,
  type ITerminalShell,
  launchesOf,
  newTerminalTab,
  reattachTerminalTab,
  restoreTerminal,
  runInTerminal,
  settleTerminalTab,
  terminalTab,
} from "./Terminal";
import {
  getDefaultThreadDetails,
  type IThreadDetails,
  loadChanges,
  openDetails,
  readFileScripts,
  refreshStatus,
} from "./ThreadDetails";
import {
  checkout,
  shownPlace,
  threadStarted,
  threadVisible,
  unsent,
  visibleThreadId,
} from "./checkout";
import { limitStop } from "./limitRecovery";
import {
  type IThreadError,
  shownThreadError,
  threadErrorKey,
  threadRuntimeError,
} from "./threadError";

declare module "treflex" {
  interface ResourceRegistry {
    "Composer/Files": { type: "composerFiles" };
    "Command/Output": { type: "commandOutput" };
  }
  interface DataSourceRegistry {
    Replica: IReplica;
    Selection: ISelection;
    Connection: IConnection;
  }
  interface MessageRegistry {
    "Thread/Started": { ThreadId: string };
    "Thread/Forked": { ThreadId: string };
    "Thread/MergedBack": { ThreadId: string };
    /** A chip joined the draft from outside the message box, which a recording has to follow. */
    "Draft/RecordAdded": { ThreadId: string; Text: string; Cursor: number };
    "Git/StatusFollowed": {};
    "Details/Pinned": { Open: boolean };
    "Diff/DefaultScope": { Scope: IDiffDefaultScope };
    "Diff/IgnoreWhitespace": { Ignore: boolean };
    "Script/Run": { ProjectId: string; ScriptId: string };
    /** Work began, or ended, that waits on news only the thread's stream brings: `awaitsStream`. */
    "Stream/Awaited": { ThreadId: string };
    "Stream/WaitEnded": {};
    /** The right panel may show another side thread than it did, or none. */
    "Side/Placed": {};
    /** The person closed the side thread, which nothing else that takes it off screen does. */
    "Side/Closed": { ThreadId: string };
    /** The person closed these tabs, the one that was in front last. */
    "Panel/TabsClosed": { Tabs: IClosedTab[] };
    /** `/side` was sent: `Prompt` and the attachments go to a new side chat, and `Text` is cleared. */
    "SideChat/Requested": ISideChatMessage;
    "Send/Left": ISendLeft;
    "Send/Settled": ISendSettled;
  }
}

/** Where a send leaves the person: here, on a new thread, or on the next one in the sidebar. */
export type ISendFollow = "stay" | "background" | "next";

/** A send that moves on has gone to the server. */
export interface ISendLeft {
  ThreadId: string;
  Follow: ISendFollow;
  /** Set for a new thread, with the workspace its fresh one starts from. */
  ProjectId: string | null;
  Workspace: Pick<IDraftWorkspace, "Mode" | "FromOrigin" | "Branch" | "WorktreePath"> | null;
}

/** The server answered a send that moves on. */
export interface ISendSettled {
  ThreadId: string;
  Follow: ISendFollow;
  /** The send started a new thread, rather than adding to one. */
  Started: boolean;
  Failure: string | null;
}

export interface ISideChatMessage {
  ThreadId: string;
  Text: string;
  Prompt: string;
}

const TITLE_LENGTH = 60;
export const DEFAULT_RUNTIME_MODE: IWireRuntimeMode = "full-access";

export interface IReplica extends Entity<IReplica> {
  Providers: IProviderOption[];
  /** By instance id, only for the instances whose icon carries a badge. */
  InstanceBadges: Record<string, IInstanceBadge>;
  ModelFavorites: IModelFavorite[];
  Shell: IShell;
  OpenThreads: Record<string, IOpenThread>;
  Config: IWireServerConfig | null;
  /** Null until the server lists its shells, and after that stream ends. */
  Terminals: IServerTerminals | null;
}

export interface IConnection {
  Session: IEnvironmentSession;
}

export interface ISelection extends Entity<ISelection> {
  SelectedThreadId: string | null;
  ThreadSessions: Record<string, IThreadSession>;
  /** A Settings or Usage page, which covers the selected thread. */
  View: IAddressView | null;
  Preferences: {
    AppearanceMode: IAppearanceMode;
    CompactionDismissed: string[];
    DetailsOpen: boolean;
    GroupByProject: boolean;
    DiffScope: IDiffDefaultScope;
    HiddenProjects: string[];
    ProjectScope: string[];
    SeparateFonts: boolean | null;
    LightTimeline: boolean;
  };
  SystemDark: boolean;
  Themes: IThemes;
  /** The diff panel's whitespace button, once used, for every thread; null follows the setting. */
  IgnoreWhitespace: boolean | null;
  ClientSettings: {
    followUpBehavior: ActiveTurnComposerAction;
    sidebarWorkingShelfEnabled: boolean;
    boringSidebarEnabled: boolean;
    notificationMode: INotificationMode;
    inAppNotificationsEnabled: boolean;
    diffIgnoreWhitespace: boolean;
    diffFilesCollapsed: boolean;
    diffLayout: "stacked" | "split";
    showSkillsInSlashMenu: boolean;
    fontFamilyCode: string;
    fontSizeCode: number;
    fontFamilyTerminal: string;
    fontSizeTerminal: number;
    browserAutoShowFloatingPreview: boolean;
    browserDefaultViewport: PreviewViewportSetting;
    browserDefaultZoomFactor: PreviewZoomFactor;
    browserDefaultAppearance: PreviewAppearancePreference;
    browserDefaultProfileId: string;
    browserProfiles: readonly BrowserProfile[];
  } | null;
}

export type IAttachmentDraft = IPickedFile;

export type IPlacedFile<P extends IFilePlace> = IAttachmentDraft & { Place: P };

/** An expanded command row's output, whose subscription is open while its thread is shown. */
export interface ICommandOutputRow extends Entity<ICommandOutputRow> {
  /** The thread that ran the command, which differs from the session's for an inherited row. */
  ThreadId: string;
  ItemId: string;
}

export interface IDetailsPanel {
  /** Shown as a popover under its toggle while the card doesn't fit. */
  Popover: boolean;
  /** Whether the thread view has room to pin the card, as its layout last measured. */
  Fits: boolean;
  /** Lists every linked issue, not just the first. */
  AllIssues: boolean;
}

/** The response row at the top of the timeline's view, and how far its top sits from the view's. */
export interface IReadingPlace {
  RowId: string;
  /** The row by the name the server pages history to. */
  EntryId: string;
  Offset: number;
}

export interface IThreadSession extends Entity<IThreadSession> {
  EnvironmentId: string;
  ThreadId: string;
  NewThreadProjectId: string | null;
  /** Null once the thread has started. */
  Workspace: IDraftWorkspace | null;
  /** When this client started the new thread, which orders its unsent drafts. */
  CreatedAt?: string;
  /** The thread group a new thread joins once sent. */
  Group?: IThreadGroup;
  Draft: string;
  /**
   * What the draft's chips stand for. A record outlasts its chip, for undo to bring back, until
   * `dropOldRecords` takes it; `referencedRecords` gives those that count.
   */
  Contexts: IContextRecord[];
  /** The `Contexts` that were there when the last message left, which go when the next one does. */
  OldContextIds?: string[];
  /** The response the next message replies to, shown above the message box rather than in it. */
  ReplyTo?: IReplyRecord;
  /** Unsaved edits to queued messages, by run id. */
  QueuedEdits: Record<string, IQueuedEdit>;
  Attachments: IAttachmentDraft[];
  AttachmentError?: string;
  /** Only a model the person picked; a new thread's reseeding leaves it alone. */
  ModelSelection: IWireModelSelection | null;
  SeededModel: IWireModelSelection | null;
  /** The models a new thread's next send starts, each in a thread of its own, once several are picked. */
  SeveralModels?: IWireModelSelection[];
  /** Starts the server hasn't confirmed, by what was asked of it. */
  ModelStarts?: Record<string, IModelStart>;
  RuntimeMode: IWireRuntimeMode | null;
  /** Counts the times the workspace may have changed, for the images its thread shows from it. */
  FilesRevision?: number;
  /** The next send skips the compaction the composer offers. */
  KeepFullHistory: boolean;
  /** `/clear` was used, so the next send starts a new provider session. */
  FreshSession: boolean;
  SendError?: string;
  /** A send the server may have taken, whose ids the same message sends under again. */
  UnansweredSend?: IHeldSend;
  /** The server took the send that starts this thread, and its row doesn't show it started yet. */
  Launched?: true;
  StopError?: string;
  StopRunId?: string;
  Background?: IBackgroundState;
  RewindError?: string;
  ForkError?: string;
  SideChatError?: string;
  ScriptError?: string;
  QuestionAnswers: Record<string, Record<string, IQuestionDraft>>;
  QuestionIndex: Record<string, number>;
  /** What's attached to open questions, each file naming its question. */
  QuestionFiles: IPlacedFile<IQuestionPlace>[];
  /** What's added to queued messages by their edits, each file naming its message. */
  QueuedFiles: IPlacedFile<IQueuedPlace>[];
  Panels: {
    Details: IDetailsPanel;
    Right: IRightPanel;
    /** The file a chat link opened over the thread. Closed, it holds its last one for the exit. */
    Dialog: IRightPanel;
  };
  Offers: IPanelOffers;
  /** The last device this thread started, opened or turned off, until that worked. */
  Device?: IDeviceWork;
  Terminal: ITerminal;
  Browser: IBrowser;
  Git: IGitWork;
  /** Present while the thread is shown and has a checkout, which is when its git status is open. */
  Details: IThreadDetails | null;
  /** The Git comparisons the diff tab showed last, by `keptDiffKey`, while the thread is open. */
  KeptDiffs?: Record<string, IKeptDiff>;
  /**
   * The project's tracked repositories as the thread in `Cwd` reaches them. `Found` is missing until
   * they're read, and null when that failed.
   */
  Reached?: { Cwd: string; Found?: IReachedRepositories | null; Error?: string };
  ExpandedRows: Record<string, true>;
  /** Present while Find in thread is open. */
  Find?: IThreadFind;
  /**
   * Changed files cards by run id, kept across a reload. A card missing here is closed to its
   * header, which stock's never is; Expand all is kept as stock keeps it.
   */
  ChangedFiles: Record<string, IChangedFilesCard>;
  /** Present while the details list every linked pull request, not just the current one. */
  PullRequestsUnfolded?: true;
  CommandOutputs: Record<string, ICommandOutputRow>;
  ToolDetails: Record<string, IToolDetail>;
  /** Whether a code block the person toggled wraps, by block key; others follow Word wrap. */
  CodeWrap: Record<string, boolean>;
  /** The blocks switched to their other view, by block key: a diagram's code, or Markdown drawn. */
  SwitchedBlocks: Record<string, true>;
  /** Where the reader left the timeline, or null at the end, which a return follows as it grows. */
  Scroll: IReadingPlace | null;
  /** Runtime error banners closed here, by `threadErrorKey`; a new error has a new key. */
  DismissedErrors: string[];
  /** Branch change notices closed here, by `movedBranchKey`. */
  DismissedBranches?: string[];
}

export function getDefaultThreadSession(
  environmentId: string,
  threadId: string,
  newThreadProjectId: string | null,
): Omit<IThreadSession, "$Id" | "Browser" | "Git" | "Terminal"> {
  return {
    EnvironmentId: environmentId,
    ThreadId: threadId,
    NewThreadProjectId: newThreadProjectId,
    Workspace: newThreadProjectId === null ? null : getDefaultDraftWorkspace(),
    Draft: "",
    Contexts: [],
    QueuedEdits: {},
    Attachments: [],
    ModelSelection: null,
    SeededModel: null,
    RuntimeMode: null,
    KeepFullHistory: false,
    FreshSession: false,
    QuestionAnswers: {},
    QuestionIndex: {},
    QuestionFiles: [],
    QueuedFiles: [],
    Panels: {
      Details: { Popover: false, Fits: false, AllIssues: false },
      Right: getDefaultRightPanel(),
      Dialog: getDefaultRightPanel(),
    },
    Offers: { Choice: 0, Watch: null, Waiting: null, Linked: null, Offered: {} },
    ExpandedRows: {},
    ChangedFiles: {},
    CommandOutputs: {},
    ToolDetails: {},
    CodeWrap: {},
    SwitchedBlocks: {},
    Scroll: null,
    Details: null,
    DismissedErrors: [],
  };
}

export function* effectiveModel(
  draft: IThreadSession,
): SelectorGenerator<IWireModelSelection | null> {
  if (draft.ModelSelection != null) return draft.ModelSelection;
  const replica = yield* getData(draft, "Replica");
  if (replica === undefined) return null;
  const held =
    replica.OpenThreads[draft.ThreadId]?.Thread?.modelSelection ??
    replica.Shell.Threads[draft.ThreadId]?.modelSelection;
  if (held != null) return held;
  if (draft.SeededModel !== null) return draft.SeededModel;
  const projectId = draft.NewThreadProjectId;
  if (projectId === null || replica.Config === null) return null;
  return draftModel({
    Config: replica.Config,
    ProjectId: projectId,
    Project: replica.Shell.Projects[projectId],
    Now: yield* minute(),
  });
}

export function modelDisplay(
  providers: IProviderOption[],
  selection: IWireModelSelection,
): { Driver: string | undefined; Name: string } {
  const provider = keepingModel(providerOf(providers, selection), selection.model);
  const name =
    provider?.Models.find((model) => model.Slug === selection.model)?.Name ?? selection.model;
  return { Driver: provider?.Driver, Name: name.replace(/^Claude /, "") };
}

function* effectiveProvider(draft: IThreadSession): SelectorGenerator<IProviderOption | undefined> {
  const model = yield* effectiveModel(draft);
  const replica = yield* getData(draft, "Replica");
  return model === null
    ? undefined
    : keepingModel(providerOf(replica?.Providers ?? [], model), model.model);
}

function* offeredProviders(draft: IThreadSession): SelectorGenerator<IProviderOption[]> {
  return (yield* getData(draft, "Replica"))?.Providers ?? [];
}

// Follows providerSendBlockReason in apps/web/src/components/chat/ChatComposer.tsx.
/** Why the provider shown can't take a message, or null. Several models are each checked as they start. */
export function* providerSendBlock(draft: IThreadSession): SelectorGenerator<string | null> {
  const model = yield* effectiveModel(draft);
  if (model === null || draft.SeveralModels !== undefined) return null;
  const providers = (yield* getData(draft, "Replica"))?.Config?.providers ?? [];
  const provider = providers.find((held) => held.instanceId === model.instanceId);
  return getAntigravitySendBlockReason(provider, model.model);
}

// Follows draftRuntimeModeLimitsInstance in apps/web/src/components/chat/runtimeModeConfig.ts.
/** The one provider the next send uses, whose limits in the folder apply; null for a mix of them. */
export function* limitingInstance(draft: IThreadSession): SelectorGenerator<string | null> {
  const [first, ...others] = draft.SeveralModels ?? [];
  if (first === undefined) return (yield* effectiveProvider(draft))?.InstanceId ?? null;
  return others.every((held) => held.instanceId === first.instanceId) ? first.instanceId : null;
}

function* threadModelSelection(
  draft: IThreadSession,
): SelectorGenerator<IWireModelSelection | null> {
  const replica = yield* getData(draft, "Replica");
  return replica?.OpenThreads[draft.ThreadId]?.Thread?.modelSelection ?? null;
}

export interface IModelSwitch {
  Started: boolean;
  SupportsHandoff: boolean;
  CurrentInstanceId: string | null;
}

export function* modelSwitch(draft: IThreadSession): SelectorGenerator<IModelSwitch> {
  const replica = yield* getData(draft, "Replica");
  const open = replica?.OpenThreads[draft.ThreadId];
  if (draft.NewThreadProjectId !== null || open?.Thread == null) {
    return { Started: false, SupportsHandoff: true, CurrentInstanceId: null };
  }
  const runs = Object.values(open.Runs).sort((left, right) => left.ordinal - right.ordinal);
  const projection = {
    thread: open.Thread,
    runs,
    providerThreads: Object.values(open.ProviderThreads),
    providerSessions: Object.values(open.ProviderSessions),
  };
  return {
    Started: runs.length > 0,
    SupportsHandoff: threadSupportsProviderHandoff(projection as never),
    CurrentInstanceId: open.Thread.modelSelection.instanceId,
  };
}

export interface IQueueWorkflow {
  CanSendNow: boolean;
  CanSteer: boolean;
  PromoteSkipsCompaction: boolean;
  ActiveRunId: string | null;
  SteerBlocked: string[];
}

export function* queueWorkflow(draft: IThreadSession): SelectorGenerator<IQueueWorkflow> {
  const replica = yield* getData(draft, "Replica");
  const open = replica?.OpenThreads[draft.ThreadId];
  if (open?.Thread == null) {
    return {
      CanSendNow: false,
      CanSteer: false,
      PromoteSkipsCompaction: false,
      ActiveRunId: null,
      SteerBlocked: [],
    };
  }
  const byOrdinal = <T extends { ordinal: number }>(rows: T[]) =>
    rows.sort((left, right) => left.ordinal - right.ordinal);
  const state = deriveThreadQueueWorkflowState({
    thread: open.Thread,
    runs: byOrdinal(Object.values(open.Runs)),
    messages: Object.values(open.Messages),
    providerTurns: Object.values(open.ProviderTurns),
    providerThreads: Object.values(open.ProviderThreads),
    providerSessions: Object.values(open.ProviderSessions),
    turnItems: Object.values(open.TurnItems),
  } as never);
  const missing = (yield* workspaceFolder(draft)) === "missing";
  return {
    CanSendNow: !missing && state.canSendNow,
    CanSteer: !missing && state.canPromoteToSteer,
    PromoteSkipsCompaction: state.promoteSkipsCompaction,
    ActiveRunId: state.activeRun?.id ?? null,
    // Follows canSendRun in apps/web/src/components/chat/QueuedRunsControl.tsx.
    SteerBlocked: state.queuedRuns
      .filter(
        (entry) =>
          entry.stopBlocksPromotion || (entry.startsOwnTurn && !state.promoteSkipsCompaction),
      )
      .map((entry) => entry.run.id),
  };
}

const SETTLED_COMPACTION = new Set(["completed", "failed", "interrupted", "cancelled"]);

/** Whether a send during the running turn may steer it; false forces Queue. Follows canSteer in
 * apps/web/src/components/ChatView.tsx. */
export function* canSteer(draft: IThreadSession): SelectorGenerator<boolean> {
  const activeRunId = yield* runningRunId(draft);
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (activeRunId === null || open?.Thread == null) return true;
  const run = open.Runs[activeRunId]!;
  const runItems = Object.values(open.TurnItems).filter((item) => item.runId === activeRunId);
  const compactions = runItems.filter((item) => item.type === "compaction");
  const message = open.Messages[run.userMessageId];
  const compactRequested =
    message !== undefined &&
    message.text.trim().toLowerCase() === "/compact" &&
    message.attachments.length === 0;
  return threadCanSteer(
    {
      thread: open.Thread,
      runs: [run],
      messages: message === undefined ? [] : [message],
      providerThreads: Object.values(open.ProviderThreads),
      providerSessions: Object.values(open.ProviderSessions),
      turnItems: runItems,
    } as never,
    {
      compactCommandIsActive:
        compactRequested && !compactions.some((item) => SETTLED_COMPACTION.has(item.status)),
      compactionRunning: compactions.some((item) => item.status === "running"),
      activeRunId: activeRunId as never,
    },
  );
}

export interface IQueueShortcuts {
  /** The message Send now takes, still first while it's blocked or being edited. */
  Next: string | null;
  /** The message Edit takes, or null while it can't be edited. */
  Editable: string | null;
}

// Follows steerNext and editLatest in apps/web/src/components/chat/QueuedRunsControl.tsx.
export function* queueShortcuts(draft: IThreadSession): SelectorGenerator<IQueueShortcuts> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  const ids = open?.Thread == null ? [] : yield* queuedRunIds(open);
  const last = ids.at(-1);
  const editable =
    last !== undefined &&
    runMessage(open!, last)?.context?.guest === undefined &&
    Object.keys(draft.QueuedEdits).length === 0 &&
    !(yield* inFlight(queueAction, draft));
  return { Next: ids[0] ?? null, Editable: editable ? last : null };
}

function* steerOperation(
  draft: IThreadSession,
  runId: string,
): SelectorGenerator<IQueueOperation | null> {
  const workflow = yield* queueWorkflow(draft);
  if (workflow.ActiveRunId === null || !workflow.CanSteer) return null;
  if (workflow.SteerBlocked.includes(runId)) return null;
  return { Kind: "steer", RunId: runId, TargetRunId: workflow.ActiveRunId };
}

function* effectiveModelDisplay(
  draft: IThreadSession,
): SelectorGenerator<ReturnType<typeof modelDisplay> | null> {
  const model = yield* effectiveModel(draft);
  if (model === null) return null;
  const replica = yield* getData(draft, "Replica");
  return modelDisplay(replica?.Providers ?? [], model);
}

export function* effectiveModelDriver(
  draft: IThreadSession,
): SelectorGenerator<string | undefined> {
  return (yield* effectiveModelDisplay(draft))?.Driver;
}

export function* effectiveModelName(draft: IThreadSession): SelectorGenerator<string | null> {
  return (yield* effectiveModelDisplay(draft))?.Name ?? null;
}

function* threadRuntimeMode(draft: IThreadSession): SelectorGenerator<IWireRuntimeMode | null> {
  const replica = yield* getData(draft, "Replica");
  return replica?.OpenThreads[draft.ThreadId]?.Thread?.runtimeMode ?? null;
}

function* defaultRuntimeMode(draft: IThreadSession): SelectorGenerator<IWireRuntimeMode> {
  const config = (yield* getData(draft, "Replica"))?.Config;
  if (config == null) return DEFAULT_RUNTIME_MODE;
  return projectRuntimeMode(config, yield* projectId(draft));
}

function* runtimeModeChoice(draft: IThreadSession) {
  const supported =
    draft.SeveralModels === undefined
      ? (yield* effectiveProvider(draft))?.SupportedRuntimeModes
      : anySupportedModes(yield* offeredProviders(draft), draft.SeveralModels);
  const held =
    draft.RuntimeMode ?? (yield* threadRuntimeMode(draft)) ?? (yield* defaultRuntimeMode(draft));
  return compatibleRuntimeMode(held, supported);
}

export function* effectiveRuntimeMode(draft: IThreadSession): SelectorGenerator<IWireRuntimeMode> {
  return (yield* runtimeModeChoice(draft)).Mode;
}

export function* runtimeModes(
  draft: IThreadSession,
): SelectorGenerator<ReadonlyArray<IWireRuntimeMode>> {
  return (yield* runtimeModeChoice(draft)).Modes;
}

function* interactionMode(draft: IThreadSession): SelectorGenerator<IWireInteractionMode> {
  const replica = yield* getData(draft, "Replica");
  return replica?.OpenThreads[draft.ThreadId]?.Thread?.interactionMode ?? "default";
}

export function threadProjectId(
  replica: Pick<IReplica, "OpenThreads" | "Shell"> | undefined,
  threadId: string,
  newThreadProjectId: string | null | undefined,
): string | null {
  return (
    newThreadProjectId ??
    replica?.OpenThreads[threadId]?.Thread?.projectId ??
    replica?.Shell.Threads[threadId]?.projectId ??
    null
  );
}

export function* projectId(draft: IThreadSession): SelectorGenerator<string | null> {
  if (draft.NewThreadProjectId !== null) return draft.NewThreadProjectId;
  return threadProjectId(yield* getData(draft, "Replica"), draft.ThreadId, null);
}

export function* projectName(draft: IThreadSession): SelectorGenerator<string | null> {
  const id = yield* projectId(draft);
  if (id === null) return null;
  return (yield* getData(draft, "Replica"))?.Shell.Projects[id]?.title ?? null;
}

function* latestThreadDiffTurn(draft: IThreadSession): SelectorGenerator<number | null> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  return thread === undefined ? null : latestDiffTurn(thread);
}

export function* diffGitRepositories(
  draft: IThreadSession,
): SelectorGenerator<{ Repositories: IGitRepository[]; FolderIsRepository: boolean }> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  const changed = thread === undefined ? [] : gitRepositories(thread);
  const found = draft.Reached?.Found ?? null;
  if (found === null)
    return {
      Repositories: changed,
      FolderIsRepository: thread === undefined || folderIsRepository(thread),
    };
  // Follows `threadGitRepositories` in packages/client-runtime/src/state/threadRepositories.ts. A
  // checkpoint keeps the folder it was captured in, which a moved thread has left.
  const reached = new Map(found.Repositories.map((held) => [held.RepositoryPath, held]));
  const listed = new Set(changed.map((held) => held.RepositoryPath));
  return {
    Repositories: [
      ...changed.map((held) => reached.get(held.RepositoryPath) ?? held),
      ...found.Repositories.filter((held) => !listed.has(held.RepositoryPath)),
    ],
    FolderIsRepository: found.FolderIsRepository,
  };
}

/** Why the repositories the thread reaches couldn't be listed, or null. */
export function* diffRepositoriesError(draft: IThreadSession): SelectorGenerator<string | null> {
  return draft.Reached?.Error ?? null;
}

/** The checkout the Git scopes read, or null when the thread has none. */
export function* diffGitCwd(draft: IThreadSession): SelectorGenerator<string | null> {
  const chosen = diffOf(draft.Panels.Right)?.GitRepository;
  const repository = pickGitRepository(yield* diffGitRepositories(draft), chosen);
  return repository?.Cwd ?? (yield* searchRoot(draft));
}

/** Where the thread's folder is hosted, which its commits link to. */
export function* diffFolderIdentity(
  draft: IThreadSession,
): SelectorGenerator<IWireProject["repositoryIdentity"] | null> {
  const id = yield* projectId(draft);
  if (id === null) return null;
  return (yield* getData(draft, "Replica"))?.Shell.Projects[id]?.repositoryIdentity ?? null;
}

// Follows `activeRepositoryRoot` in apps/web/src/components/DiffPanel.tsx, without its git status.
export function* diffRepositoryRoot(draft: IThreadSession): SelectorGenerator<string | null> {
  const replica = yield* getData(draft, "Replica");
  const worktreePath =
    (yield* checkout(draft))?.WorktreePath ??
    replica?.OpenThreads[draft.ThreadId]?.Thread?.worktreePath;
  if (worktreePath != null) return worktreePath;
  const id = yield* projectId(draft);
  const project = id === null ? undefined : replica?.Shell.Projects[id];
  return project?.repositoryIdentity?.rootPath ?? project?.workspaceRoot ?? null;
}

// The repository the Git scopes read: the one chosen while it's still listed, else the thread's
// folder, or the latest changed repository where that folder isn't one.
export function pickGitRepository(
  {
    Repositories,
    FolderIsRepository,
  }: { Repositories: IGitRepository[]; FolderIsRepository: boolean },
  chosen: string | null | undefined,
): IGitRepository | null {
  const held = Repositories.find((repository) => repository.RepositoryPath === chosen);
  if (held !== undefined || FolderIsRepository) return held ?? null;
  return Repositories[0] ?? null;
}

// Stock's Diffs settings: whitespace hidden and files collapsed unless the user turned them off.
export function* diffSettings(
  draft: IThreadSession,
): SelectorGenerator<{ IgnoreWhitespace: boolean; FilesCollapsed: boolean; Split: boolean }> {
  const selection = yield* getData(draft, "Selection");
  const settings = selection?.ClientSettings;
  return {
    IgnoreWhitespace: ignoresWhitespace(selection),
    FilesCollapsed: settings?.diffFilesCollapsed ?? true,
    Split: settings?.diffLayout === "split",
  };
}

export interface IMenuCatalog {
  Commands: NonNullable<IProviderOption["SlashCommands"]>;
  Skills: NonNullable<IProviderOption["Skills"]>;
  Driver: string | null;
  InstanceId: string | null;
  ShowSkills: boolean;
}

export function* menuCatalog(draft: IThreadSession): SelectorGenerator<IMenuCatalog> {
  const provider = yield* effectiveProvider(draft);
  const ShowSkills =
    (yield* getData(draft, "Selection"))?.ClientSettings?.showSkillsInSlashMenu ?? true;
  if (provider === undefined)
    return { Commands: [], Skills: [], Driver: null, InstanceId: null, ShowSkills };
  return {
    InstanceId: provider.InstanceId,
    ShowSkills,
    Commands: provider.SlashCommands ?? [],
    Skills: provider.Skills ?? [],
    Driver: provider.Driver ?? null,
  };
}

/** The folder the thread works in, which its panel's files are named from. */
export function* searchRoot(draft: IThreadSession): SelectorGenerator<string | null> {
  const held = yield* checkout(draft);
  if (held !== null) return held.Cwd;
  const replica = yield* getData(draft, "Replica");
  return replica?.OpenThreads[draft.ThreadId]?.Thread?.worktreePath ?? null;
}

export interface IPanels {
  /** The details card has a checkout to show. */
  Details: boolean;
  /** The diff has a checkout to read, or will once the projects arrive, which can be after the thread. */
  Diff: boolean;
  Terminal: boolean;
  RightPanelOpen: boolean;
  /** The right panel is open and covers the thread. */
  RightPanelMaximized: boolean;
  /** The right panel's tab on screen. */
  ShownSurfaceId: string | null;
  TerminalEntityId: Id<ITerminal>;
  /** The right panel's terminal tab on screen. */
  TerminalTabId: Id<ITerminal> | null;
  /** The focused shell's entity while the drawer is open, which split, new and close act on. */
  ActiveShellId: Id<ITerminalShell> | null;
  SideChats: boolean;
  /** The server runs a browser, and this session may use it. */
  Browser: boolean;
  /** The browser tab on screen. */
  BrowserTabId: string | null;
  /** The browser tab over the chat, which gives way while the panel shows that tab. */
  FloatTabId: string | null;
  /** The `Float.Id` of the device over the chat, which gives way the same. */
  FloatDeviceId: string | null;
}

function* hasBrowser(draft: IThreadSession): SelectorGenerator<boolean> {
  const config = (yield* getData(draft, "Replica"))?.Config;
  return draft.Browser.Allowed && config?.environment?.capabilities.serverBrowser === true;
}

export function* panels(draft: IThreadSession): SelectorGenerator<IPanels> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  const hasCheckout = (yield* checkout(draft)) !== null;
  const { Right } = draft.Panels;
  const shown = shownSurface(Right);
  const { Float } = draft.Browser;
  const covered = (Right.Open && Right.Maximized) || floatIdOf(shown) === Float?.Id;
  return {
    Browser: yield* hasBrowser(draft),
    BrowserTabId: shown?.Kind === "browser" ? shown.TabId : null,
    FloatTabId: covered || !draft.Browser.Allowed ? null : floatingTab(draft.Browser),
    FloatDeviceId: covered || Float?.Device === undefined ? null : Float.Id,
    Details: hasCheckout,
    Diff:
      hasCheckout ||
      (thread?.Thread != null && Object.keys(replica?.Shell.Projects ?? {}).length === 0),
    Terminal: thread?.Thread != null || draft.NewThreadProjectId !== null,
    RightPanelOpen: draft.Panels.Right.Open,
    RightPanelMaximized: draft.Panels.Right.Open && draft.Panels.Right.Maximized,
    ShownSurfaceId: draft.Panels.Right.Open ? draft.Panels.Right.FrontId : null,
    SideChats:
      thread?.Thread != null &&
      sideThreadKindOf(thread.Thread) === null &&
      replica?.Config?.environment?.capabilities.sideChats === true,
    TerminalEntityId: draft.Terminal.$Id,
    TerminalTabId: terminalOf(draft.Panels.Right)?.$Id ?? null,
    ActiveShellId: draft.Terminal.Open
      ? (draft.Terminal.Shells[draft.Terminal.Layout.ActiveTerminalId]?.$Id ?? null)
      : null,
  };
}

export function* promptHistory(draft: IThreadSession): SelectorGenerator<IPromptHistoryEntry[]> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  if (thread === undefined) return [];
  const older: Extract<IWireTurnItem, { type: "user_message" }>[] = [];
  if (thread.History !== null) {
    for (const id of thread.Timeline) {
      if (thread.Rows[id]?.visibility !== "local") continue;
      const item = thread.TurnItems[id];
      if (item?.type === "user_message" && thread.Messages[item.messageId] === undefined)
        older.push(item);
    }
  }
  return promptHistoryEntries(
    Object.values(thread.Messages),
    older.map((item) => ({ ...item, id: item.messageId })),
  );
}

/**
 * The history window recall loads an earlier page of for older prompts, by id, or null with none
 * left. Follows createPromptHistoryReader's `earlier` in apps/web/src/components/ChatView.tsx.
 */
export function* earlierPrompts(
  draft: IThreadSession,
): SelectorGenerator<Id<IHistoryWindow> | null> {
  const history = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]?.History;
  return history != null && history.HasMore && history.Cursor !== null ? history.$Id : null;
}

export function* fileSearchRoot(draft: IThreadSession): SelectorGenerator<string | null> {
  return yield* searchRoot(draft);
}

/** Stock's Follow-up behavior setting: what a send does while a turn runs. */
export function* followUpBehavior(
  draft: IThreadSession,
): SelectorGenerator<ActiveTurnComposerAction> {
  const selection = yield* getData(draft, "Selection");
  return selection?.ClientSettings?.followUpBehavior ?? "queue";
}

/** Whether the person chose where a new thread runs, which is worth keeping without a message. */
const workspacePicked = ({ Workspace }: IThreadSession): boolean =>
  Workspace !== null &&
  (Workspace.Mode !== null || Workspace.FromOrigin !== null || Workspace.WorktreePath !== null);

// Follows draftSendGroup in apps/web/src/lib/draftThreadGroup.ts.
/** The group a new thread starts in, as its members hold it now, or none while groups are off. */
export function* joinedGroup(draft: IThreadSession): SelectorGenerator<{ Group?: IThreadGroup }> {
  const shell = (yield* getData(draft, "Replica"))?.Shell;
  const { Group: held } = draft;
  if (held === undefined || shell === undefined || !(yield* threadGroupsOn(shell))) return {};
  const copies = Object.values(shell.Threads).flatMap(({ group }) =>
    group?.id === held.id ? [group] : [],
  );
  const group = copies.find((copy) => copy.icon) ?? copies[0] ?? held;
  return { Group: JSON.parse(JSON.stringify(group)) };
}

/** Drops the model, mode and workspace picked on a new thread, so it reseeds from the project. */
export function* forgetPicks(draft: IThreadSession): ActionGenerator {
  const picked =
    draft.ModelSelection !== null || draft.RuntimeMode !== null || workspacePicked(draft);
  draft.Workspace = getDefaultDraftWorkspace();
  delete draft.SeveralModels;
  if (!picked) return;
  draft.ModelSelection = null;
  draft.RuntimeMode = null;
  yield* storeDraft(draft);
}

export function* storeDraft(draft: IThreadSession): ActionGenerator {
  const editing = Object.keys(draft.QueuedEdits).length > 0;
  const answering =
    Object.keys(draft.QuestionAnswers).length > 0 || Object.keys(draft.QuestionIndex).length > 0;
  const seeded = draft.NewThreadProjectId === null ? null : draft.SeededModel;
  const kept =
    draft.Draft !== "" ||
    draft.ReplyTo !== undefined ||
    (draft.NewThreadProjectId !== null && draft.Attachments.length > 0) ||
    draft.ModelSelection !== null ||
    seeded !== null ||
    draft.RuntimeMode !== null ||
    workspacePicked(draft) ||
    draft.Group !== undefined ||
    editing ||
    answering ||
    draft.UnansweredSend !== undefined;
  const workspace = draft.Workspace;
  const contexts = referencedRecords(draft.Draft, draft.Contexts);
  yield* storeDraftEffect({
    ThreadId: draft.ThreadId,
    Draft: kept
      ? {
          Text: draft.Draft,
          ...(contexts.length === 0 ? {} : { Contexts: contexts }),
          ...(draft.ReplyTo === undefined ? {} : { ReplyTo: draft.ReplyTo }),
          NewThreadProjectId: draft.NewThreadProjectId,
          ...(draft.CreatedAt === undefined ? {} : { CreatedAt: draft.CreatedAt }),
          ...(draft.Group === undefined ? {} : { Group: draft.Group }),
          ModelSelection: draft.ModelSelection,
          ...(seeded === null ? {} : { SeededModel: seeded }),
          RuntimeMode: draft.RuntimeMode,
          ...(workspace === null
            ? {}
            : {
                Workspace: {
                  Mode: workspace.Mode,
                  FromOrigin: workspace.FromOrigin,
                  Branch: workspace.Branch,
                  WorktreePath: workspace.WorktreePath,
                  PullRequest: workspace.PullRequest,
                },
              }),
          ...(editing ? { QueuedEdits: draft.QueuedEdits } : {}),
          ...(answering
            ? { QuestionAnswers: draft.QuestionAnswers, QuestionIndex: draft.QuestionIndex }
            : {}),
          ...(draft.UnansweredSend === undefined ? {} : { UnansweredSend: draft.UnansweredSend }),
        }
      : null,
  });
}

const attachedFiles = (draft: IThreadSession): IAttachmentDraft[] => [
  ...draft.Attachments,
  ...draft.QuestionFiles,
  ...draft.QueuedFiles,
];

export const storeFiles = action(
  function* storeFiles(draft: IThreadSession): OpenGenerator {
    const places = new Map(
      attachedFiles(draft).map((file) => [
        file.Id,
        file.Place === undefined ? undefined : { ...file.Place },
      ]),
    );
    const ids = Array.from(places.keys());
    const threadId = draft.ThreadId;
    // A new thread's files are found again through its stored project.
    if (draft.NewThreadProjectId !== null) yield* storeDraft(draft);
    const files = resource(draft, "Composer/Files");
    const stored = ids.length === 0 ? [] : yield* open(files.stored(ids));
    if (stored === undefined) return;
    yield* storeDraftFilesEffect({
      ThreadId: threadId,
      Files: stored.map(({ Place: _, ...file }) => {
        const place = places.get(file.Id);
        return place === undefined ? file : { ...file, Place: place };
      }),
    });
  },
  { whileRunning: "restart" },
);

/** Fills a fresh session from what this browser kept, before anything is typed into it. */
export function* restoreDraft(draft: IThreadSession): ActionGenerator {
  const stored = yield* storedDraftEffect({ ThreadId: draft.ThreadId });
  if (stored !== null) {
    draft.Draft = stored.Text;
    draft.Contexts = stored.Contexts ?? [];
    if (stored.ReplyTo !== undefined) draft.ReplyTo = stored.ReplyTo;
    if (stored.CreatedAt !== undefined) draft.CreatedAt = stored.CreatedAt;
    if (stored.Group !== undefined) draft.Group = stored.Group;
    draft.ModelSelection = stored.ModelSelection;
    if (draft.NewThreadProjectId !== null) draft.SeededModel = stored.SeededModel ?? null;
    draft.RuntimeMode = stored.RuntimeMode;
    if (draft.Workspace !== null) Object.assign(draft.Workspace, stored.Workspace);
    draft.QueuedEdits = stored.QueuedEdits ?? {};
    draft.QuestionAnswers = stored.QuestionAnswers ?? {};
    draft.QuestionIndex = stored.QuestionIndex ?? {};
    if (stored.UnansweredSend !== undefined) {
      draft.UnansweredSend = stored.UnansweredSend;
      draft.FreshSession = stored.UnansweredSend.Fresh === true;
    }
  }
  yield* restoreFiles(draft);
  draft.ChangedFiles = yield* storedChangedFilesEffect({ ThreadId: draft.ThreadId });
  yield* restorePanel(draft);
}

function* toggleChangedFilesCard(
  draft: IThreadSession,
  runId: string,
  choice: keyof IChangedFilesCard,
): ActionGenerator {
  const card = { Open: false, Expanded: false, ...draft.ChangedFiles[runId] };
  card[choice] = !card[choice];
  if (card.Open || card.Expanded) draft.ChangedFiles[runId] = card;
  else delete draft.ChangedFiles[runId];
  yield* storeChangedFilesEffect({ ThreadId: draft.ThreadId, Cards: { ...draft.ChangedFiles } });
}

export const toggleChangedFilesOpen = action(function* toggleChangedFilesOpen(
  draft: IThreadSession,
  runId: string,
): ActionGenerator {
  yield* toggleChangedFilesCard(draft, runId, "Open");
});

// Follows setThreadChangedFilesExpanded in stock's apps/web/src/uiStateStore.ts.
export const toggleChangedFilesExpanded = action(function* toggleChangedFilesExpanded(
  draft: IThreadSession,
  runId: string,
): ActionGenerator {
  yield* toggleChangedFilesCard(draft, runId, "Expanded");
});

/**
 * Replaces the draft's files with what this browser kept, under the ids the files resource holds
 * them by. A restore's repair runs it too, since its resource reopens holding only those.
 */
export const restoreFiles = action(function* restoreFiles(draft: IThreadSession): ActionGenerator {
  const stored = yield* storedDraftFilesEffect({ ThreadId: draft.ThreadId });
  const lost = attachedFiles(draft).some((file) => !stored.some((kept) => kept.Id === file.Id));
  draft.Attachments = [];
  draft.QuestionFiles = [];
  draft.QueuedFiles = [];
  for (const { Place: place, Id, Kind, Name, MimeType, SizeBytes, PastedText } of stored) {
    const file = { Id, Kind, Name, MimeType, SizeBytes, PastedText };
    if (place === undefined) draft.Attachments.push(file);
    else if (isQueuedPlace(place)) draft.QueuedFiles.push({ ...file, Place: place });
    else draft.QuestionFiles.push({ ...file, Place: place });
  }
  if (lost) yield* lostFilesToast(draft);
});

function* lostFilesToast(draft: IThreadSession): ActionGenerator {
  yield* toast({
    Kind: "warning",
    Title: "Some attachments were not restored",
    Description: "They didn't finish uploading before the page closed. Attach them again.",
    Thread: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
  });
}

export const Files = action(function* Files(
  draft: IThreadSession,
  message: ResourceDeliveryOf<"Composer/Files">,
) {
  if (isEnded(message)) return;
  draft.Attachments = draft.Attachments.filter((file) => !message.Lost.includes(file.Id));
  draft.QuestionFiles = draft.QuestionFiles.filter((file) => !message.Lost.includes(file.Id));
  draft.QueuedFiles = draft.QueuedFiles.filter((file) => !message.Lost.includes(file.Id));
  yield* lostFilesToast(draft);
  yield* handOff(storeFiles(draft));
});

named("Composer", { Files });

const heldSendMark = transientKind("Composer/HeldSend", {
  Mode: null as IDispatchMode | null,
  Approvals: [] as string[],
  Follow: "stay" as ISendFollow,
});

// Follows holdComposerSend and useComposerSendHeld in apps/web/src/components/chat/preparingComposerImages.ts.
/** Whether a send waits for images still preparing, which go with it once they join the draft. */
export function* heldSend(draft: IThreadSession): SelectorGenerator<boolean> {
  return (yield* heldSendMark(draft)).Mode !== null;
}

export const holdSend = action(function* holdSend(
  draft: IThreadSession,
  mode: IDispatchMode,
  approvals: string[] = [],
  follow: ISendFollow = "stay",
): ActionGenerator {
  if (yield* inFlight(send, draft)) return;
  const mark = yield* heldSendMark(draft);
  if (mark.Mode !== null) return;
  mark.Mode = mode;
  mark.Approvals = approvals;
  mark.Follow = follow;
});

export const cancelHeldSend = action(function* cancelHeldSend(
  draft: IThreadSession,
): ActionGenerator {
  const mark = yield* heldSendMark(draft);
  if (mark.Mode !== null) mark.Mode = null;
});

export const setDraft = action(function* setDraft(
  draft: IThreadSession,
  text: string,
  /** What the text's chips stand for, when it came from another message. */
  records: ReadonlyArray<IContextRecord> = [],
): ActionGenerator {
  draft.Draft = text;
  keepRecords(draft.Contexts, records);
  yield* cancelHeldSend(draft);
  yield* storeDraft(draft);
});

/** Sets the response the next message replies to, or with null drops it. */
export const setReplyTo = action(function* setReplyTo(
  draft: IThreadSession,
  reply: IReplyRecord | null,
): ActionGenerator {
  if (reply === null) delete draft.ReplyTo;
  else draft.ReplyTo = reply;
  yield* cancelHeldSend(draft);
  yield* storeDraft(draft);
});

// Follows addReviewComment in apps/web/src/composerDraftStore.ts and insertContextReferencesAtCaret
// in apps/web/src/components/chat/ChatComposer.tsx.
/**
 * Adds a record to the draft, with its chip at the caret, or at the end when `atEnd` or the message
 * box is off screen or can't take it. Moves no focus. The record needs a `contextId` of its own.
 */
export const addContextRecord = action(function* addContextRecord(
  draft: IThreadSession,
  record: IContextRecord,
  atEnd = false,
): ActionGenerator {
  const caret = (yield* composerCaretEffect({ ThreadId: draft.ThreadId })) ?? {
    Text: draft.Draft,
    At: draft.Draft.length,
  };
  const { Text, Cursor } = withRecord(caret.Text, atEnd ? caret.Text.length : caret.At, record);
  yield* setDraft(draft, Text, [record]);
  yield* publishToNearest(draft, "Draft/RecordAdded", { ThreadId: draft.ThreadId, Text, Cursor });
});

/**
 * Adds records to the end of the draft together, after `prompt` unless it's there already. A record
 * already there is brought up to date.
 */
export const appendContextRecords = action(function* appendContextRecords(
  draft: IThreadSession,
  records: IContextRecord[],
  prompt = "",
): ActionGenerator {
  let Text = withPrompt(
    (yield* composerCaretEffect({ ThreadId: draft.ThreadId }))?.Text ?? draft.Draft,
    prompt,
  );
  let Cursor = Text.length;
  for (const record of records) {
    const at = draft.Contexts.findIndex((held) => held.contextId === record.contextId);
    if (at !== -1) draft.Contexts[at] = record;
    if (referencedRecords(Text, [record]).length === 0)
      ({ Text, Cursor } = withRecord(Text, Text.length, record));
  }
  yield* setDraft(draft, Text, records);
  yield* publishToNearest(draft, "Draft/RecordAdded", { ThreadId: draft.ThreadId, Text, Cursor });
});

// Follows removeReviewComment in apps/web/src/composerDraftStore.ts.
/** Takes a record's chip out of the draft, which leaves the record out of the message. */
export const removeContextRecord = action(function* removeContextRecord(
  draft: IThreadSession,
  contextId: string,
): ActionGenerator {
  const { Text } = (yield* composerCaretEffect({ ThreadId: draft.ThreadId })) ?? {
    Text: draft.Draft,
  };
  yield* setDraft(draft, removeInlineContextReference(Text, contextId).prompt);
});

/** Puts a record in place of the one with its id. The draft's text keeps the old one's label. */
export const replaceContextRecord = action(
  function* replaceContextRecord(draft: IThreadSession, record: IContextRecord): ActionGenerator {
    const at = draft.Contexts.findIndex((held) => held.contextId === record.contextId);
    if (at === -1) return;
    draft.Contexts[at] = record;
    yield* storeDraft(draft);
  },
  { redactArgs: true },
);

const attachReads = transientKind("Composer/AttachReads", { Count: 0 });

/** Whether a file bound for the draft is still being read, which holds up a send and a stash. */
export function* readingFile(draft: IThreadSession): SelectorGenerator<boolean> {
  return (yield* attachReads(draft)).Count > 0;
}

/** Follows PendingDraftWork's `begin` and `end` in apps/web/src/components/chat/pendingDraftWork.ts. */
export const markFileRead = action(function* markFileRead(
  draft: IThreadSession,
  phase: "begin" | "end",
): ActionGenerator {
  const reads = yield* attachReads(draft);
  reads.Count = Math.max(0, reads.Count + (phase === "begin" ? 1 : -1));
});

/** Says so when the draft waits for a file, and answers whether it does. */
export function* waitsForFile(draft: IThreadSession): ActionGenerator<boolean> {
  if (!(yield* select(readingFile, draft))) return false;
  yield* toast({
    Kind: "info",
    Title: "Still bringing attached context into this message.",
    Description: "Send again once its chip resolves.",
  });
  return true;
}

/**
 * Puts a dictation's transcript in the draft as it is now, edits made since the recording began
 * included. The read and the write are one action, so no write queued on the session can land
 * between them.
 */
export const applyTranscript = action(function* applyTranscript(
  draft: IThreadSession,
  { Captured, Transcript, Locale }: ITranscript,
  mode: IDispatchMode | null,
  approvals: string[] = [],
  follow: ISendFollow = "stay",
): ActionGenerator {
  const ownerKey = draft.ThreadId;
  const end = draft.Draft.length;
  const landed = resolveTranscriptCommit(
    { ownerKey, text: Captured.Text, selection: { start: Captured.Start, end: Captured.End } },
    { ownerKey, text: draft.Draft, selection: { start: end, end } },
    Transcript,
    Locale,
  );
  if (landed.kind !== "commit") return;
  yield* setDraft(draft, landed.text);
  if (mode !== null) yield* handOff(send(draft, mode, approvals, follow));
});

/** Holds the pick for the next turn, and on a started thread's own provider saves it at once. */
function* saveModelSelection(draft: IThreadSession, selection: IWireModelSelection): OpenGenerator {
  draft.ModelSelection = selection;
  yield* cancelHeldSend(draft);
  yield* storeDraft(draft);
  yield* rememberModelEffect({ Selection: selection });
  const thread = yield* select(threadModelSelection, draft);
  if (draft.NewThreadProjectId !== null || thread?.instanceId !== selection.instanceId) return;
  const provider = yield* select(effectiveProvider, draft);
  const command = {
    Kind: "modelSelection" as const,
    Selection: dispatchSelection(provider, selection),
  };
  const [failure] = yield* attempt(
    open(sendThreadCommand(draft.EnvironmentId, draft.ThreadId, command)),
    ServerError,
  );
  if (failure)
    yield* toast({
      Kind: "error",
      Title: "Could not apply model selection",
      Description: `This model pick was not saved. ${failure.message}`,
    });
}

export const setModelSelection = action(
  function* setModelSelection(
    draft: IThreadSession,
    selection: IWireModelSelection,
  ): OpenGenerator {
    yield* saveModelSelection(draft, selection);
  },
  { whileRunning: "restart" },
);

export const stepEffort = action(
  function* stepEffort(draft: IThreadSession, direction: 1 | -1): OpenGenerator {
    const model = yield* select(effectiveModel, draft);
    if (model === null) return;
    const traits = modelTraits(yield* select(effectiveProvider, draft), model);
    const stepped = withSteppedEffort(traits, model, direction);
    if (stepped !== null) yield* saveModelSelection(draft, stepped);
  },
  { whileRunning: "restart" },
);

/** Makes this the one model the next send goes to. */
export const chooseModel = action(function* chooseModel(
  draft: IThreadSession,
  instanceId: string,
  model: string,
): OpenGenerator {
  delete draft.SeveralModels;
  yield* pickModel(draft, instanceId, model);
});

// Follows toggleModel in apps/web/src/components/chat/ComposerFooterControls.tsx.
/** Adds a model to those the next send starts, or takes it out. */
export const toggleModel = action(function* toggleModel(
  draft: IThreadSession,
  instanceId: string,
  model: string,
): OpenGenerator {
  const shown = yield* select(effectiveModel, draft);
  const current: IWireModelSelection[] = JSON.parse(
    JSON.stringify(draft.SeveralModels ?? (shown === null ? [] : [shown])),
  );
  const others = current.filter((held) => held.instanceId !== instanceId || held.model !== model);
  const next =
    others.length < current.length
      ? others
      : [...current, { instanceId, model } as IWireModelSelection];
  yield* cancelHeldSend(draft);
  if (next.length > 1) {
    draft.SeveralModels = next;
    return;
  }
  delete draft.SeveralModels;
  const left = next[0] ?? shown;
  if (left !== null) yield* pickModel(draft, left.instanceId, left.model);
});

/** Re-picking a model keeps its options; another starts from remembered ones. */
function* pickModel(draft: IThreadSession, instanceId: string, model: string): OpenGenerator {
  const blocked = modelChangeBlock({
    ...(yield* select(modelSwitch, draft)),
    NextInstanceId: instanceId,
  });
  if (blocked !== null) {
    yield* toast({
      Kind: "warning",
      Title: "Start a new chat to switch providers",
      Description: blocked,
    });
    return;
  }
  const current = yield* select(effectiveModel, draft);
  if (current?.instanceId === instanceId && current.model === model) {
    yield* saveModelSelection(draft, current);
    return;
  }
  const remembered = yield* rememberedModelsEffect();
  const offered = (yield* select(offeredProviders, draft)).find(
    (provider) => provider.InstanceId === instanceId,
  );
  const selection = pickedSelection(
    offered ?? { InstanceId: instanceId, Name: instanceId, Models: [] },
    model,
    remembered.OptionsByModel[rememberedModelKey(instanceId, model)],
    yield* select(threadModelSelection, draft),
  );
  yield* saveModelSelection(draft, selection);
}

export const setRuntimeMode = action(function* setRuntimeMode(
  draft: IThreadSession,
  mode: IWireRuntimeMode,
): ActionGenerator {
  draft.RuntimeMode = mode;
  yield* cancelHeldSend(draft);
  yield* storeDraft(draft);
});

/**
 * `error` replaces the last intake's, as stock's thread error does. `preparing` is how many images
 * other supplies are still preparing, from a supply's reply; with none left a held send goes.
 * Other files joining, or a supply's error, drop it.
 */
export const addAttachments = action(function* addAttachments(
  draft: IThreadSession,
  picked: IPickedFile[],
  error: string | null,
  preparing: number | null = null,
): ActionGenerator {
  if (error === null) delete draft.AttachmentError;
  else draft.AttachmentError = error;
  const requests = yield* select(threadRequests, draft);
  const late: IAttachmentDraft[] = [];
  for (const { Place: place, ...file } of picked) {
    if (place === undefined || isQueuedPlace(place)) draft.Attachments.push(file);
    else if (requests[place.RequestId]?.status === "pending")
      draft.QuestionFiles.push({ ...file, Place: place });
    else late.push({ ...file, Place: place });
  }
  yield* giveToMessage(draft, late);
  if (picked.length > 0) yield* handOff(storeFiles(draft));
  const mark = yield* heldSendMark(draft);
  if (mark.Mode === null || preparing === null) return;
  if (error !== null || picked.some((file) => file.Kind !== "image")) {
    mark.Mode = null;
  } else if (preparing === 0) {
    const mode = mark.Mode;
    const approvals = [...mark.Approvals];
    mark.Mode = null;
    yield* handOff(send(draft, mode, approvals, mark.Follow));
  }
});

/** Copies files, so they outlive the list they're taken off. */
const copied = <P extends IFilePlace>(files: IPlacedFile<P>[]): IPlacedFile<P>[] =>
  files.map((file) => ({ ...file, Place: { ...file.Place } }));

function takeQuestionFiles(
  draft: IThreadSession,
  matches: (place: IQuestionPlace) => boolean,
): IPlacedFile<IQuestionPlace>[] {
  const taken = copied(draft.QuestionFiles.filter((file) => matches(file.Place)));
  draft.QuestionFiles = draft.QuestionFiles.filter((file) => !matches(file.Place));
  return taken;
}

function takeQueuedFiles(draft: IThreadSession, runId: string): IPlacedFile<IQueuedPlace>[] {
  const taken = copied(draft.QueuedFiles.filter((file) => file.Place.QueuedRunId === runId));
  draft.QueuedFiles = draft.QueuedFiles.filter((file) => file.Place.QueuedRunId !== runId);
  return taken;
}

/** Puts files taken off their places in the message, and lets go of any past its limit. */
function* giveToMessage(draft: IThreadSession, files: IAttachmentDraft[]): ActionGenerator {
  if (files.length === 0) return;
  const held = resource(draft, "Composer/Files");
  const room = Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - draft.Attachments.length);
  for (const file of files.slice(room)) yield* held.remove(file.Id);
  const places: IFilePlace[] = [];
  for (const { Place: place, ...file } of files.slice(0, room)) {
    draft.Attachments.push(file);
    if (place !== undefined && !places.some((known) => samePlace(known, place))) places.push(place);
  }
  for (const place of places) yield* held.setAside(place);
}

export const removeAttachment = action(function* removeAttachment(
  draft: IThreadSession,
  id: string,
): ActionGenerator {
  for (const files of [draft.Attachments, draft.QuestionFiles, draft.QueuedFiles]) {
    const index = files.findIndex((held) => held.Id === id);
    if (index >= 0) files.splice(index, 1);
  }
  yield* cancelHeldSend(draft);
  const uploaded = yield* resource(draft, "Composer/Files").remove(id);
  yield* handOff(storeFiles(draft));
  const tab = `attachment:${uploaded}`;
  if (uploaded === null || surfaceOf(draft.Panels.Right, tab) === null) return;
  removeSurfaces(draft.Panels.Right, [tab]);
  yield* panelChanged(draft);
});

export const retryAttachment = action(function* retryAttachment(
  draft: IThreadSession,
  id: string,
): ActionGenerator {
  yield* resource(draft, "Composer/Files").retry(id);
});

function* heldSendShown(draft: IThreadSession): SelectorGenerator<boolean> {
  const id = draft.UnansweredSend?.MessageId;
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (id === undefined || open === undefined) return false;
  // A long turn's snapshot can leave its message out, but not its run.
  return (
    open.Messages[id] !== undefined ||
    Object.values(open.Runs).some((run) => run.userMessageId === id)
  );
}

/** Clears what a send took from the composer, leaving anything typed or attached since. */
function* finishSend(draft: IThreadSession, sent: IHeldSend): ActionGenerator {
  draft.KeepFullHistory = false;
  yield* clearSent(draft, sent);
}

/**
 * Drops the records left from before the last message, now that `gone` has left the composer too.
 * Those `gone` was written with stay, since undo can bring it back.
 */
export function dropOldRecords(draft: IThreadSession, gone: string): void {
  const used = new Set(
    [draft.Draft, gone].flatMap((text) =>
      referencedRecords(text, draft.Contexts).map((record) => record.contextId),
    ),
  );
  const old = new Set(draft.OldContextIds ?? []);
  draft.Contexts = draft.Contexts.filter(
    ({ contextId }) => used.has(contextId) || !old.has(contextId),
  );
  draft.OldContextIds = draft.Contexts.map((record) => record.contextId);
}

/** Takes what was sent out of the composer, leaving anything typed or attached since. */
export function* clearSent(
  draft: IThreadSession,
  sent: Pick<IHeldSend, "Text" | "FileIds" | "ReplyTo">,
): ActionGenerator {
  const { Text, FileIds, ReplyTo } = JSON.parse(JSON.stringify(sent)) as typeof sent;
  if (trimMessageText(draft.Draft) === Text) draft.Draft = "";
  if (draft.ReplyTo?.contextId === ReplyTo) delete draft.ReplyTo;
  dropOldRecords(draft, Text);
  draft.Attachments = draft.Attachments.filter((file) => !FileIds.includes(file.Id));
  delete draft.AttachmentError;
  delete draft.SendError;
  delete draft.UnansweredSend;
  if (FileIds.length > 0) {
    yield* resource(draft, "Composer/Files").forget(FileIds);
    yield* handOff(storeFiles(draft));
  }
}

/** Turns a new thread's draft into the thread its send started. */
function* becomeThread(draft: IThreadSession): ActionGenerator {
  const pullRequest = pullRequestToLink(draft.Workspace);
  // The thread has started by now, so a link that fails goes unreported, as in stock.
  if (pullRequest !== null) yield* handOff(linkPullRequest(draft, pullRequest));
  draft.NewThreadProjectId = null;
  delete draft.Group;
  draft.Workspace = null;
  if (!(yield* select(startedInShell, draft))) draft.Launched = true;
  yield* storeDraft(draft);
  yield* publishToNearest(draft, "Thread/Started", { ThreadId: draft.ThreadId });
}

// Follows shouldDockDraftHeroForSubmission in apps/web/src/components/ChatView.logic.ts.
/** Whether a new thread's message is on its way, once nothing here can still refuse it. */
export function* startingThread(draft: IThreadSession): SelectorGenerator<boolean> {
  return (
    draft.UnansweredSend !== undefined &&
    draft.SeveralModels === undefined &&
    (yield* inFlight(send, draft))
  );
}

function* startedInShell(draft: IThreadSession): SelectorGenerator<boolean> {
  return threadStarted((yield* getData(draft, "Replica"))?.Shell.Threads[draft.ThreadId]);
}

// Follows resolveDraftPromotionNavigationTarget in apps/web/src/composerDraftStore.ts.
function* catchUpSend(draft: IThreadSession): ActionGenerator {
  if (draft.NewThreadProjectId !== null && (yield* select(startedInShell, draft)))
    yield* becomeThread(draft);
  const held = draft.UnansweredSend;
  if (held === undefined || !(yield* select(heldSendShown, draft))) return;
  // It did arrive, with the fresh session it was armed for.
  draft.FreshSession = false;
  yield* finishSend(draft, held);
  yield* storeDraft(draft);
}

/** Catches the session up with what the server's streams show of a send that got no answer. */
export const settleSend = action(function* settleSend(draft: IThreadSession): ActionGenerator {
  if (!(yield* inFlight(send, draft))) yield* catchUpSend(draft);
});

function* turnIds(): ActionGenerator<ITurnIds> {
  return { CommandId: yield* generateGuid(), MessageId: yield* generateGuid() };
}

export function* uploadFiles(
  files: ResourceHandle<"Composer/Files">,
  fileIds: string[],
): ActionGenerator<IWireAttachment[]> {
  const attachments: IWireAttachment[] = [];
  for (const id of fileIds) {
    const uploaded = yield* files.upload(id);
    if (uploaded === undefined) throw serverFailure("An attachment couldn't be uploaded.");
    attachments.push(uploaded);
  }
  return attachments;
}

export function* pendingApprovals(draft: IThreadSession): SelectorGenerator<string[]> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  return open === undefined ? [] : yield* pendingApprovalIds(open);
}

/** `showsCopy` for the session's thread. */
export function* threadShowsCopy(draft: IThreadSession): SelectorGenerator<boolean> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  return open !== undefined && (yield* showsCopy(open));
}

const takesFeedback = (request: IRuntimeRequest | undefined): boolean =>
  request?.responseCapability.type === "live" &&
  request.responseCapability.supportsFeedback === true;

/** What the composer asks for while an approval is pending, or null. */
export function* approvalPlaceholder(draft: IThreadSession): SelectorGenerator<string | null> {
  const [first] = yield* pendingApprovals(draft);
  if (first === undefined) return null;
  return takesFeedback((yield* threadRequests(draft))[first])
    ? "Send feedback to decline this request"
    : "Send a message to decline and redirect the agent";
}

export const draftChanged = (
  draft: IThreadSession,
  sent: Pick<IHeldSend, "Text" | "FileIds" | "ReplyTo">,
): boolean =>
  trimMessageText(draft.Draft) !== sent.Text ||
  draft.ReplyTo?.contextId !== sent.ReplyTo ||
  draft.Attachments.map((file) => file.Id).join() !== sent.FileIds.join();

function* sendWithheld(title: string): ActionGenerator<"withheld"> {
  yield* toast({ Kind: "info", Title: title, Description: "Send again when it's ready." });
  return "withheld";
}

// Follows the approval redirect in apps/web/src/components/chat/useComposerSend.ts.
/**
 * Declines the approvals on screen that a message redirects the agent from, since the run would
 * wait behind them. A provider that takes feedback gets the message as the decline's reason, and
 * then no message is sent.
 */
function* redirectApprovals(
  draft: IThreadSession,
  sent: IHeldSend,
  shownIds: string[],
): OpenGenerator<"send" | "withheld" | "delivered"> {
  const before = yield* select(pendingApprovals, draft);
  const held = yield* select(threadRequests, draft);
  const shown = before.filter((id) => shownIds.includes(id));
  if (shown.length === 0) return "send";
  if (yield* select(threadShowsCopy, draft))
    return yield* sendWithheld("The thread is still syncing, so your message wasn't sent.");
  if (draftChanged(draft, sent))
    return yield* sendWithheld("Your message changed, so it wasn't sent.");
  for (const id of shown) {
    if (yield* inFlight(Responding, held[id]!))
      return yield* sendWithheld(
        "An approval is already being answered, so your message wasn't sent.",
      );
  }
  const feedback = takesFeedback(held[shown[0]!]);
  if (
    feedback &&
    (sent.FileIds.length > 0 ||
      sent.ReplyTo !== undefined ||
      referencedRecords(sent.Text, draft.Contexts).length > 0)
  ) {
    draft.SendError = "Send approval feedback without attachments or added context.";
    return "withheld";
  }
  for (const id of feedback ? shown.slice(0, 1) : shown) {
    const request = (yield* select(threadRequests, draft))[id];
    if (request === undefined) continue;
    const refusal = yield* open(
      declineRequest(
        request.$Id,
        draft.EnvironmentId,
        draft.ThreadId,
        feedback ? { Text: sent.Text, CommandId: sent.CommandId } : null,
      ),
    );
    // The server may have taken the message with the decline. Failing the send as unanswered keeps
    // its command id, so sending again can't deliver it twice.
    if (feedback && refusal === unansweredFailure().message) throw unansweredFailure();
    if (refusal === undefined)
      return yield* sendWithheld(
        "An approval is already being answered, so your message wasn't sent.",
      );
    if (refusal !== null) {
      draft.SendError = refusal;
      return "withheld";
    }
  }
  if (feedback) return "delivered";
  if (draftChanged(draft, sent))
    return yield* sendWithheld("Approval declined. Your message changed, so it wasn't sent.");
  if ((yield* select(pendingApprovals, draft)).some((id) => !before.includes(id)))
    return yield* sendWithheld("Another approval arrived, so your message wasn't sent.");
  return "send";
}

function* sendTurn(
  draft: IThreadSession,
  turn: Omit<IStartTurn, "CommandId" | "MessageId" | "Attachments">,
  changes: IThreadChanges,
  ids: IHeldSend,
  approvals: string[],
): OpenGenerator<"sent" | "withheld" | "delivered"> {
  const attachments = yield* open(uploadFiles(resource(draft, "Composer/Files"), ids.FileIds));
  const redirected = yield* redirectApprovals(draft, ids, approvals);
  if (redirected !== "send") return redirected;
  yield* open(startTurn(turn, attachments, changes, ids));
  return "sent";
}

// Follows persistThreadSettingsForNextTurn in apps/web/src/components/ChatView.tsx.
/** What a turn changes on its thread before it starts; null leaves it as it is. */
interface IThreadChanges {
  /** The folder's branch, where it has left the thread's. */
  Branch: string | null;
  RuntimeMode: IWireRuntimeMode | null;
}

function* threadChanges(draft: IThreadSession): SelectorGenerator<IThreadChanges> {
  if (draft.NewThreadProjectId !== null) return { Branch: null, RuntimeMode: null };
  const mode = yield* effectiveRuntimeMode(draft);
  const held = yield* threadRuntimeMode(draft);
  return {
    Branch: (yield* movedBranch(draft))?.CurrentBranch ?? null,
    RuntimeMode: held === null || held === mode ? null : mode,
  };
}

function* changeThread(
  { EnvironmentId, ThreadId }: Pick<IStartTurn, "EnvironmentId" | "ThreadId">,
  { Branch, RuntimeMode }: IThreadChanges,
): ActionGenerator {
  if (Branch !== null)
    yield* sendThreadCommand(EnvironmentId, ThreadId, { Kind: "branch", Branch });
  if (RuntimeMode !== null)
    yield* sendThreadCommand(EnvironmentId, ThreadId, { Kind: "runtimeMode", Mode: RuntimeMode });
}

function* startTurn(
  turn: Omit<IStartTurn, "CommandId" | "MessageId" | "Attachments">,
  attachments: IWireAttachment[],
  changes: IThreadChanges,
  ids: Pick<IHeldSend, "CommandId" | "MessageId" | "Compact">,
): ActionGenerator {
  yield* changeThread(turn, changes);
  if (ids.Compact !== null) {
    const { Context: _context, ...compact } = turn;
    yield* startTurnEffect({
      ...compact,
      ...ids.Compact,
      Text: "/compact",
      Attachments: [],
      DispatchMode: "auto",
      IdleCompaction: "onReturn",
      WaitForSession: true,
    });
  }
  yield* startTurnEffect({
    ...turn,
    CommandId: ids.CommandId,
    MessageId: ids.MessageId,
    Attachments: attachments,
    // Steering into the compaction is rejected, so the message waits behind it.
    DispatchMode: ids.Compact !== null ? "queue" : turn.DispatchMode,
    WaitForSession: true,
  });
}

/**
 * The tokens the next send compacts first, or null when it sends as is.
 * Follows `resumeCompactionTokens` in apps/web/src/components/ChatView.tsx.
 */
export function* compactionOffer(draft: IThreadSession): SelectorGenerator<number | null> {
  // A fresh session doesn't inherit the history this would compact.
  if (draft.FreshSession || (yield* workspaceFolder(draft)) === "missing") return null;
  const tokens = yield* select(compactionCandidate, draft);
  return tokens === null || COMPACT_COMMAND_PATTERN.test(draft.Draft.trim()) ? null : tokens;
}

// Must not read the draft text: it walks the whole timeline, so its memo has to survive typing.
function* compactionCandidate(draft: IThreadSession): SelectorGenerator<number | null> {
  if (draft.NewThreadProjectId !== null) return null;
  const replica = yield* getData(draft, "Replica");
  const open = replica?.OpenThreads[draft.ThreadId];
  const config = replica?.Config;
  const selection = yield* effectiveModel(draft);
  if (open?.Thread == null || config == null || selection === null) return null;
  const local = yield* getData(draft, "Selection");
  return compactBeforeSendTokens({
    Thread: open,
    Items: () =>
      open.Timeline.filter((id) => isRowVisible(open, id)).map((id) => timelineItem(open, id)!),
    Selection: selection,
    Config: config,
    Idle: Object.values(open.Runs).every(
      (run) => !ACTIVE_RUN.has(run.status) && run.status !== "queued",
    ),
    Now: yield* minute(),
    EnvironmentId: draft.EnvironmentId,
    Dismissed: local?.Preferences.CompactionDismissed ?? [],
  });
}

export const toggleKeepFullHistory = action(function* toggleKeepFullHistory(
  draft: IThreadSession,
): ActionGenerator {
  draft.KeepFullHistory = !draft.KeepFullHistory;
  yield* cancelHeldSend(draft);
});

/** Arms or disarms a fresh session for the next message. */
export const setFreshSession = action(function* setFreshSession(
  draft: IThreadSession,
  fresh: boolean,
): ActionGenerator {
  draft.FreshSession = fresh;
  yield* cancelHeldSend(draft);
});

/** Runs a message that is one of this client's commands, and answers whether it was one. */
function* runSlashCommand(draft: IThreadSession, text: string): OpenGenerator<boolean> {
  const side = parseSideChatCommand(text);
  if (side !== null) {
    const { Blocked } = yield* select(sideChatOffer, draft);
    if (Blocked === null)
      yield* publishToNearest(draft, "SideChat/Requested", {
        ThreadId: draft.ThreadId,
        Text: text,
        Prompt: withReply(side.prompt, draft.ReplyTo),
      });
    else yield* toast({ Kind: "warning", Title: "Side chat not started", Description: Blocked });
    return true;
  }
  if (draft.Attachments.length > 0 || draft.ReplyTo !== undefined) return false;
  if (isForkComposerCommand(text)) {
    if ((yield* select(pendingApprovals, draft)).length > 0) return false;
    yield* forkLastResponse(draft, draft.Draft, "");
    return true;
  }
  if (!isClearComposerCommand(text) || !(yield* select(canClear, draft))) return false;
  draft.FreshSession = true;
  draft.Draft = "";
  delete draft.SendError;
  yield* storeDraft(draft);
  return true;
}

// Follows the voice case of deriveThreadTitleSeed in
// packages/client-runtime/src/operations/threadTitle.ts.
/** What a new thread started without words is called. */
const fileTitle = (files: ReadonlyArray<IPickedFile>): string =>
  files[0] !== undefined &&
  recordingSeconds(files[0]) !== null &&
  !files.some((file) => file.Kind === "image")
    ? "Voice"
    : "New thread";

/**
 * `auto` lets the server choose; during a run the composer asks for `steer` or `queue`.
 * `approvals` are the pending ones on screen as the person pressed send, which it declines.
 */
export const send = action(
  function* send(
    draft: IThreadSession,
    mode: IDispatchMode = "auto",
    approvals: string[] = [],
    follow: ISendFollow = "stay",
  ): OpenGenerator {
    const text = trimMessageText(draft.Draft);
    const fileIds = draft.Attachments.map((file) => file.Id);
    if ((text === "" && fileIds.length === 0) || (yield* inFlight(editFromHere, draft))) return;
    if (yield* inFlight([resumeStopped, controlGoal], draft)) return;
    if ((yield* select(workspaceFolder, draft)) === "missing") return;
    if (yield* waitsForFile(draft)) return;
    if (yield* runSlashCommand(draft, text)) return;
    const reply = draft.ReplyTo;
    const sentText = withReply(text, reply);
    const contexts = referencedRecords(
      sentText,
      reply === undefined ? draft.Contexts : [reply, ...draft.Contexts],
    );
    const replied = reply === undefined ? {} : { ReplyTo: reply.contextId as string };
    const title = titleText(text, contexts).slice(0, TITLE_LENGTH) || fileTitle(draft.Attachments);
    const projectId = draft.NewThreadProjectId;
    let newWorktree: INewWorktree | null = null;
    if (projectId !== null) {
      delete draft.SendError;
      const ready = yield* readyWorkspace(draft, projectId);
      if (ready.Refused) {
        if (ready.Reason !== null) draft.SendError = ready.Reason;
        return;
      }
      if (draftChanged(draft, { Text: text, FileIds: fileIds, ...replied })) {
        draft.SendError = "Draft changed while preparing this message. Review it and send again.";
        return;
      }
      newWorktree = ready.NewWorktree;
      if (draft.SeveralModels !== undefined) {
        yield* sendToModels(draft, {
          EnvironmentId: draft.EnvironmentId,
          Text: text,
          ...contextOf(contexts),
          RuntimeMode: yield* select(effectiveRuntimeMode, draft),
          InteractionMode: "default",
          DispatchMode: "auto",
          NewThread: {
            ProjectId: projectId,
            Title: title,
            Branch: draft.Workspace?.Branch ?? null,
            WorktreePath: null,
            NewWorktree: newWorktree,
            ...(yield* select(joinedGroup, draft)),
          },
        });
        return;
      }
    }
    const fresh = draft.FreshSession;
    const model = yield* select(effectiveModel, draft);
    const provider = yield* select(effectiveProvider, draft);
    const runtimeMode = yield* select(effectiveRuntimeMode, draft);
    const changes = yield* select(threadChanges, draft);
    const interaction = yield* select(interactionMode, draft);
    const compactFirst = !draft.KeepFullHistory && (yield* select(compactionOffer, draft)) !== null;
    const turn = {
      EnvironmentId: draft.EnvironmentId,
      ThreadId: draft.ThreadId,
      Text: sentText,
      ...contextOf(contexts),
      ModelSelection: model === null ? null : dispatchSelection(provider, model),
      RuntimeMode: runtimeMode,
      InteractionMode: interaction,
      DispatchMode: mode,
      ...(fresh ? { FreshContext: true as const } : {}),
      NewThread:
        projectId === null
          ? null
          : {
              ProjectId: projectId,
              Title: title,
              Branch: draft.Workspace?.Branch ?? null,
              WorktreePath: draft.Workspace?.WorktreePath ?? null,
              NewWorktree: newWorktree,
              ...(yield* select(joinedGroup, draft)),
            },
    };
    // The checkout's branch and the group's name can change between two tries of the same send.
    const { Branch: _branch, Group: _group, ...launch } = turn.NewThread ?? { Branch: null };
    const key = JSON.stringify([
      sentText,
      fileIds,
      turn.ModelSelection,
      runtimeMode,
      interaction,
      launch,
      ...(fresh ? ["fresh"] : []),
    ]);
    const held = draft.UnansweredSend;
    const loaded = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]?.Thread != null;
    // The launch may have posted this message already, which only the thread's stream can say.
    if (
      projectId === null &&
      held?.Launch === true &&
      !loaded &&
      held.Text === text &&
      held.FileIds.join() === fileIds.join()
    )
      return;
    // The server replays a command id it has seen, whatever the command now carries.
    const ids: IHeldSend =
      held?.Key === key && !(yield* select(heldSendShown, draft))
        ? JSON.parse(JSON.stringify(held))
        : {
            Key: key,
            Text: text,
            FileIds: fileIds,
            ...replied,
            Launch: projectId !== null,
            ...(yield* turnIds()),
            Compact: compactFirst ? yield* turnIds() : null,
            ...(fresh ? { Fresh: true as const } : {}),
          };
    delete draft.SendError;
    // Taken now, so a `/clear` used while this sends arms the message after it.
    draft.FreshSession = false;
    // Kept from the start, since a reload can lose the answer too.
    draft.UnansweredSend = ids;
    yield* storeDraft(draft);
    const settled = (failure: string | null) =>
      publishToNearest(draft, "Send/Settled", {
        ThreadId: draft.ThreadId,
        Follow: follow,
        Started: projectId !== null,
        Failure: failure,
      });
    if (follow !== "stay") {
      const { Mode, FromOrigin, Branch } = draft.Workspace ?? getDefaultDraftWorkspace();
      yield* publishToNearest(draft, "Send/Left", {
        ThreadId: draft.ThreadId,
        Follow: follow,
        ProjectId: projectId,
        Workspace: projectId === null ? null : { Mode, FromOrigin, Branch, WorktreePath: null },
      });
    }
    const [failure, outcome] =
      projectId !== null && model === null
        ? [serverFailure("No provider is available."), undefined]
        : yield* attempt(sendTurn(draft, turn, changes, ids, approvals), ServerError);
    if (fresh && outcome !== "sent") draft.FreshSession = true;
    if (outcome === "withheld") {
      delete draft.UnansweredSend;
      yield* storeDraft(draft);
      return;
    }
    if (failure) {
      if (!isUnanswered(failure)) {
        delete draft.UnansweredSend;
        yield* storeDraft(draft);
      }
      draft.SendError = failure.message;
      yield* catchUpSend(draft);
      if (follow !== "stay") yield* settled(failure.message);
      return;
    }
    yield* finishSend(draft, ids);
    if (projectId !== null) yield* becomeThread(draft);
    else yield* storeDraft(draft);
    if (follow !== "stay") yield* settled(null);
  },
  { whileRunning: "ignore" },
);

/** What Enter on an empty composer resumes, or null when there is nothing to. */
export function* resumable(draft: IThreadSession): SelectorGenerator<IResumePlan | null> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (open?.Thread == null || !(yield* threadSynchronized(open))) return null;
  if ((yield* workspaceFolder(draft)) === "missing") return null;
  return resumePlan(open);
}

// Follows apps/web/src/components/chat/useComposerResume.ts.
/** Continues the run that was stopped or limited, then releases the queue held behind it. */
export const resumeStopped = action(
  function* resumeStopped(draft: IThreadSession): OpenGenerator {
    const plan = yield* select(resumable, draft);
    if (plan === null || (yield* inFlight([send, editFromHere, controlGoal], draft))) return;
    const { EnvironmentId, ThreadId } = draft;
    const model = yield* select(effectiveModel, draft);
    const provider = yield* select(effectiveProvider, draft);
    const RuntimeMode = yield* select(effectiveRuntimeMode, draft);
    const changes = yield* select(threadChanges, draft);
    const InteractionMode = yield* select(interactionMode, draft);
    const ids = yield* turnIds();
    function* resume(): ActionGenerator {
      if (plan!.RunId !== null) {
        yield* changeThread(draft, changes);
        yield* startTurnEffect({
          EnvironmentId,
          ThreadId,
          ...ids,
          Text: "",
          Attachments: [],
          ModelSelection: model === null ? null : dispatchSelection(provider, model),
          RuntimeMode,
          InteractionMode,
          DispatchMode: "start",
          ContinuesRunId: plan!.RunId,
          NewThread: null,
        });
        if (!plan!.QueueHeld) return;
      }
      yield* withCommandId((commandId) =>
        queueCommandEffect({
          EnvironmentId,
          ThreadId,
          CommandId: commandId,
          Operation: { Kind: "resume" },
        }),
      );
    }
    delete draft.SendError;
    const [failure] = yield* attempt(open(resume()), ServerError);
    if (failure) yield* toastFailure("Could not resume thread", failure);
  },
  { whileRunning: "ignore" },
);

// Follows sendStandaloneCommand in apps/web/src/components/chat/useThreadLifecycle.tsx.
/** Resumes or clears the thread's goal, as a message of its own; the message box keeps its draft. */
export const controlGoal = action(
  function* controlGoal(draft: IThreadSession, command: "resume" | "clear"): OpenGenerator {
    if (yield* inFlight([send, editFromHere, resumeStopped], draft)) return;
    const model = yield* select(effectiveModel, draft);
    const provider = yield* select(effectiveProvider, draft);
    if (model === null || (yield* select(providerSendBlock, draft)) !== null) return;
    const turn = {
      EnvironmentId: draft.EnvironmentId,
      ThreadId: draft.ThreadId,
      Text: `/goal ${command}`,
      ModelSelection: dispatchSelection(provider, model),
      RuntimeMode: yield* select(effectiveRuntimeMode, draft),
      InteractionMode: yield* select(interactionMode, draft),
      DispatchMode: "auto" as const,
      NewThread: null,
    };
    const changes = yield* select(threadChanges, draft);
    const ids = { ...(yield* turnIds()), Compact: null };
    delete draft.SendError;
    const [failure] = yield* attempt(open(startTurn(turn, [], changes, ids)), ServerError);
    if (failure) draft.SendError = failure.message;
  },
  { whileRunning: "ignore" },
);

// Follows sendAppMessage in apps/web/src/components/ChatView.tsx.
/** Sends what an MCP app asked to say, once the person approved it; answers why it failed. */
export const sendAppMessage = action(function* sendAppMessage(
  draft: IThreadSession,
  text: string,
): OpenGenerator<string | null> {
  if (draft.NewThreadProjectId !== null) return "Messages from apps need a started thread.";
  const runtimeMode = yield* select(effectiveRuntimeMode, draft);
  const [failure] = yield* attempt(
    open(
      startTurnEffect({
        EnvironmentId: draft.EnvironmentId,
        ThreadId: draft.ThreadId,
        CommandId: yield* generateGuid(),
        MessageId: yield* generateGuid(),
        Text: text,
        Attachments: [],
        ModelSelection: null,
        RuntimeMode: runtimeMode,
        InteractionMode: "default",
        DispatchMode: "queue",
        NewThread: null,
      }),
    ),
    ServerError,
  );
  return failure?.message ?? null;
});

/** How long Stop stays disabled waiting for its run to end, as stock's `STOP_PENDING_MAX_MS`. */
export const STOP_PENDING_MAX_MS = 10_000;

function* runningRunId(draft: IThreadSession): SelectorGenerator<string | null> {
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  const run = thread === undefined ? null : newestRun(thread);
  return run === null || !ACTIVE_RUN.has(run.status) ? null : run.id;
}

// Follows resolveThreadErrorBanner and its session dismissal in apps/web/src/components/ChatView.tsx.
export function* threadError(draft: IThreadSession): SelectorGenerator<IThreadError | null> {
  if (draft.NewThreadProjectId !== null) return null;
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (open === undefined) return null;
  const error = threadRuntimeError(open);
  if (blamesWorkspace(error) || (yield* limitStop(draft)) !== null) return null;
  return shownThreadError(error, draft.DismissedErrors);
}

export const dismissThreadError = action(function* dismissThreadError(
  draft: IThreadSession,
  error: IThreadError,
): ActionGenerator {
  const key = threadErrorKey(error);
  if (!draft.DismissedErrors.includes(key)) draft.DismissedErrors.push(key);
});

// Follows useStopPhase in apps/web/src/components/chat/ComposerPrimaryActions.tsx: Stop stays
// pending past the command's reply, until its run ends, another run starts or the wait times out.
export function* stoppingRun(draft: IThreadSession): SelectorGenerator<boolean> {
  if (yield* inFlight(stopRun, draft)) return true;
  return draft.StopRunId != null && draft.StopRunId === (yield* runningRunId(draft));
}

export const Timeout = action(function* runTimeout(draft: IThreadSession): ActionGenerator {
  yield* stopTimer(Timeout, draft);
  delete draft.StopRunId;
});

named("Stop", { Timeout });

export const stopRun = action(
  function* stopRun(draft: IThreadSession): OpenGenerator {
    if (yield* select(threadShowsCopy, draft)) return;
    delete draft.StopError;
    const environmentId = draft.EnvironmentId;
    const threadId = draft.ThreadId;
    const runId = yield* select(runningRunId, draft);
    if (runId !== null) {
      draft.StopRunId = runId;
      yield* stopTimer(Timeout, draft);
      yield* startTimer(Timeout, draft, { everyMs: STOP_PENDING_MAX_MS });
    }
    const [failure] = yield* attempt(
      open(
        withCommandId((commandId) =>
          stopThreadEffect({
            EnvironmentId: environmentId,
            ThreadId: threadId,
            CommandId: commandId,
          }),
        ),
      ),
      ServerError,
    );
    if (failure) {
      draft.StopError = failure.message;
      delete draft.StopRunId;
      yield* stopTimer(Timeout, draft);
    }
    yield* settleStopped(draft);
  },
  { whileRunning: "ignore" },
);

/** After a Stop, taken or refused: it can have been pressed for work that had already ended. */
export function* settleStopped(draft: IThreadSession): ActionGenerator {
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (thread !== undefined) yield* handOff(settleEndedWork(thread));
}

export type IQueuePress =
  | Exclude<IQueueOperation, { Kind: "start" | "steer" | "edit" }>
  | { Kind: "edit"; RunId: string; Text: string; Alternate: boolean }
  | { Kind: "sendNow"; RunId: string };

// Follows sendQueuedMessage in apps/web/src/components/chat/QueuedRunsControl.tsx, and saveEdit's
// steer in apps/web/src/components/chat/useQueuedRunEdit.ts.
export const queueAction = action(
  function* queueAction(draft: IThreadSession, press: IQueuePress): OpenGenerator {
    yield* pressQueue(draft, press);
    yield* endQueuedEdits(draft);
  },
  { whileRunning: "ignore" },
);

export const beginQueuedEdit = action(function* beginQueuedEdit(
  draft: IThreadSession,
  runId: string,
): ActionGenerator {
  if (draft.QueuedEdits[runId] !== undefined) return;
  const message = yield* select((held: IThreadSession) => queuedMessage(held, runId), draft);
  const text = stripAttachmentOnlyBootstrapPrompt(message?.text ?? "");
  draft.QueuedEdits[runId] = { Text: text, Original: text };
  yield* storeDraft(draft);
});

function* queuedMessage(
  draft: IThreadSession,
  runId: string,
): SelectorGenerator<ReturnType<typeof runMessage>> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  return open === undefined ? undefined : runMessage(open, runId);
}

/** What a queued message will hold once its edit, if it has one, is saved. */
export function* queuedAttachments(
  draft: IThreadSession,
  runId: string,
): SelectorGenerator<{ Sent: IWireAttachment[]; Added: IPlacedFile<IQueuedPlace>[] }> {
  const removed = draft.QueuedEdits[runId]?.Removed ?? [];
  return {
    Sent: ((yield* queuedMessage(draft, runId))?.attachments ?? []).filter(
      (file) => !removed.includes(file.id),
    ),
    Added: draft.QueuedFiles.filter((file) => file.Place.QueuedRunId === runId),
  };
}

export const addQueuedFiles = action(function* addQueuedFiles(
  draft: IThreadSession,
  runId: string,
  picked: IPickedFile[],
): ActionGenerator {
  if (picked.length === 0) return;
  // The edit can end while an image is still preparing. Its place is gone if the message took it.
  const editing = draft.QueuedEdits[runId] !== undefined;
  for (const { Place: place, ...file } of picked) {
    if (place === undefined) yield* giveToMessage(draft, [file]);
    else if (editing) draft.QueuedFiles.push({ ...file, Place: { QueuedRunId: runId } });
    else yield* resource(draft, "Composer/Files").remove(file.Id);
  }
  yield* handOff(storeFiles(draft));
});

// Follows removeEditingAttachment in apps/web/src/components/chat/useQueuedRunEdit.ts.
/** Takes one of the message's own attachments off it, once the edit is saved. */
export const removeQueuedAttachment = action(function* removeQueuedAttachment(
  draft: IThreadSession,
  runId: string,
  attachmentId: string,
): ActionGenerator {
  const edit = draft.QueuedEdits[runId];
  const message = yield* select((held: IThreadSession) => queuedMessage(held, runId), draft);
  const file = message?.attachments.find((held) => held.id === attachmentId);
  if (edit === undefined || message === undefined || file === undefined) return;
  edit.Removed = [...(edit.Removed ?? []), attachmentId];
  edit.Text = withoutReferences(edit.Text, message, [file]);
  yield* storeDraft(draft);
});

const withoutReferences = (
  text: string,
  message: NonNullable<ReturnType<typeof runMessage>>,
  files: ReadonlyArray<IWireAttachment>,
): string =>
  files
    .flatMap((file) => attachmentContextIdsForRecord(message.context as never, file as never))
    .reduce((held, contextId) => removeInlineContextReference(held, contextId).prompt, text);

export const setQueuedEdit = action(function* setQueuedEdit(
  draft: IThreadSession,
  runId: string,
  text: string,
): ActionGenerator {
  const edit = draft.QueuedEdits[runId];
  if (edit === undefined) return;
  edit.Text = text;
  yield* storeDraft(draft);
});

export const cancelQueuedEdit = action(function* cancelQueuedEdit(
  draft: IThreadSession,
  runId: string,
): ActionGenerator {
  delete draft.QueuedEdits[runId];
  yield* dropFiles(draft, takeQueuedFiles(draft, runId));
  yield* storeDraft(draft);
});

function* dropFiles(draft: IThreadSession, files: IAttachmentDraft[]): ActionGenerator {
  if (files.length === 0) return;
  for (const file of files) yield* resource(draft, "Composer/Files").remove(file.Id);
  yield* handOff(storeFiles(draft));
}

/** Ends the edits whose message left the queue, once a queue command that may have taken it has answered. */
export const settleQueuedEdits = action(function* settleQueuedEdits(
  draft: IThreadSession,
): ActionGenerator {
  if (!(yield* inFlight(queueAction, draft))) yield* endQueuedEdits(draft);
});

interface IEndedEdits {
  Title: string;
  Ended: { RunId: string; Message: ReturnType<typeof runMessage> }[];
}

/** The edits whose message left the queue, or null while the thread isn't loaded. */
function* endedEdits(draft: IThreadSession): SelectorGenerator<IEndedEdits | null> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (open?.Thread == null) return null;
  return {
    Title: open.Thread.title,
    Ended: Object.keys(draft.QueuedEdits)
      .filter((runId) => open.Runs[runId]?.status !== "queued")
      .map((runId) => ({ RunId: runId, Message: runMessage(open, runId) })),
  };
}

// Follows the recovery in `openEdit` in apps/web/src/components/chat/useQueuedRunEdit.ts, and
// recoverQueuedMessageEdit in queuedMessageEdit.ts beside it.
function* endQueuedEdits(draft: IThreadSession): ActionGenerator {
  const edits = yield* select(endedEdits, draft);
  if (edits === null || edits.Ended.length === 0) return;
  const { Title: title } = edits;
  for (const { RunId: runId, Message: message } of edits.Ended) {
    const { Text, Original, Removed } = draft.QueuedEdits[runId]!;
    delete draft.QueuedEdits[runId];
    const files = takeQueuedFiles(draft, runId);
    const text =
      message === undefined ? Text : withoutReferences(Text, message, message.attachments);
    const changed =
      files.length > 0 ||
      (Removed ?? []).length > 0 ||
      trimMessageText(Text) !== trimMessageText(Original);
    if (!changed || (files.length === 0 && trimMessageText(text) === "")) continue;
    const kept = !/\S/.test(draft.Draft) && draft.Attachments.length === 0;
    if (kept) {
      draft.Draft = text;
      keepRecords(draft.Contexts, draftableRecords(message?.context as IWireMessageContext));
      yield* giveToMessage(draft, files);
      yield* resource(draft, "Composer/Files").setAside({ QueuedRunId: runId });
      yield* handOff(storeFiles(draft));
    } else yield* dropFiles(draft, files);
    yield* toast({
      Kind: kept ? "info" : "warning",
      Title: "Queued message is no longer queued",
      Description: `Your unsaved edit in “${title}” was ${kept ? "kept in the composer" : "discarded"}.`,
    });
  }
  yield* storeDraft(draft);
}

function* pressQueue(draft: IThreadSession, press: IQueuePress): OpenGenerator {
  const [failure] = yield* attempt(sendQueuePress(draft, press), ServerError);
  // Follows QueuedRunsControl.tsx for a send and useQueuedRunEdit.ts for an edit.
  if (failure)
    yield* toastFailure(
      press.Kind === "sendNow"
        ? "Could not send queued message"
        : press.Kind === "edit"
          ? "Could not save the edited queued message."
          : "Could not change the queue",
      failure,
    );
}

// Follows the kept records in submitQueuedRunEdit in apps/web/src/components/chat/useQueuedRunEdit.ts.
function savedAttachments(
  message: NonNullable<ReturnType<typeof runMessage>>,
  files: IWireAttachment[],
): IQueuedAttachments {
  const context =
    message.context === undefined
      ? undefined
      : (JSON.parse(JSON.stringify(message.context)) as IWireMessageContext);
  return {
    MessageId: message.id,
    Files: files,
    ...(context === undefined
      ? {}
      : {
          Context: {
            ...context,
            records: context.records.filter(
              (record) =>
                !("attachmentId" in record) ||
                files.some((file) => file.id === record.attachmentId),
            ),
          },
        }),
  };
}

function* sendQueuePress(draft: IThreadSession, press: IQueuePress): OpenGenerator {
  let operation: IQueueOperation | null;
  const saved = { FileIds: [] as string[], Removed: [] as string[] };
  if (press.Kind === "edit") {
    const { RunId } = press;
    const held = (session: IThreadSession) => queuedAttachments(session, RunId);
    saved.FileIds = (yield* select(held, draft)).Added.map((file) => file.Id);
    saved.Removed = [...(draft.QueuedEdits[RunId]?.Removed ?? [])];
    const files = resource(draft, "Composer/Files");
    const uploaded =
      saved.FileIds.length === 0 ? [] : yield* open(uploadFiles(files, saved.FileIds));
    const attached: IWireAttachment[] = [
      ...JSON.parse(JSON.stringify((yield* select(held, draft)).Sent)),
      ...uploaded,
    ];
    const text = restoreAttachmentOnlyBootstrapPrompt(
      trimMessageText(press.Text),
      attached.length > 0,
    );
    if (text === "") return;
    const message = yield* select(
      (session: IThreadSession) => queuedMessage(session, RunId),
      draft,
    );
    const changed = saved.FileIds.length > 0 || saved.Removed.length > 0;
    operation = {
      Kind: "edit",
      RunId,
      Text: text,
      ...(message === undefined || !changed
        ? {}
        : { Attached: savedAttachments(message, attached) }),
    };
  } else if (press.Kind !== "sendNow") operation = press;
  else if ((yield* select(queueWorkflow, draft)).CanSendNow) {
    operation = { Kind: "start", RunId: press.RunId };
  } else
    operation = yield* select((held: IThreadSession) => steerOperation(held, press.RunId), draft);
  if (operation === null) return;
  const environmentId = draft.EnvironmentId;
  const threadId = draft.ThreadId;
  const run = (operation: IQueueOperation) =>
    open(
      withCommandId((commandId) =>
        queueCommandEffect({
          EnvironmentId: environmentId,
          ThreadId: threadId,
          CommandId: commandId,
          Operation: operation,
        }),
      ),
    );
  yield* run(operation);
  if (saved.FileIds.length > 0) {
    // The message holds these uploads now, so they're let go of without deleting them.
    draft.QueuedFiles = draft.QueuedFiles.filter((file) => !saved.FileIds.includes(file.Id));
    yield* resource(draft, "Composer/Files").forget(saved.FileIds);
    yield* handOff(storeFiles(draft));
  }
  const edit = press.Kind === "edit" ? draft.QueuedEdits[press.RunId] : undefined;
  if (press.Kind === "edit" && edit !== undefined) {
    const { Added } = yield* select(
      (session: IThreadSession) => queuedAttachments(session, press.RunId),
      draft,
    );
    const removed = (edit.Removed ?? []).filter((id) => !saved.Removed.includes(id));
    if (edit.Text === press.Text && Added.length === 0 && removed.length === 0)
      delete draft.QueuedEdits[press.RunId];
    else {
      edit.Original = press.Text;
      if (removed.length > 0) edit.Removed = removed;
      else delete edit.Removed;
    }
    yield* storeDraft(draft);
  }
  // Only the opposite of the follow-up default asks to steer, as it does for a new follow-up.
  if (press.Kind !== "edit" || !press.Alternate) return;
  const followUp = yield* select(followUpBehavior, draft);
  const mode = resolveComposerDispatchMode({
    running: true,
    alternateModifier: true,
    activeTurnDefault: followUp,
  });
  if (mode !== "steer") return;
  const steer = yield* select((held: IThreadSession) => steerOperation(held, press.RunId), draft);
  if (steer !== null) yield* run(steer);
}

const REWIND_TIMEOUT_MS = 120_000;
const EMPTY_TARGETS: Record<string, number> = {};

export type IRewindChoice = "keepChanges" | "restoreFiles";

/** What "Revert files too" can restore on disk: every file, only the repositories, or nothing. */
export type IFileRestore = "files" | "repositories" | null;

const ConfirmRewind = askKind<{ TurnCount: number; FileRestore: IFileRestore }, IRewindChoice>(
  "Rewind/Confirm",
);

/** Answered with the failure, or null once the rewind has landed. */
const AwaitRewind = askKind<{ Watch: IRewindWatch }, string | null>("Rewind/Landing");

function* openThreadOf(draft: IThreadSession): SelectorGenerator<IOpenThread | undefined> {
  const replica = yield* getData(draft, "Replica");
  return replica?.OpenThreads[draft.ThreadId];
}

// Follows supportsConversationRollback in apps/web/src/components/ChatView.tsx.
function* rollbackSupported(draft: IThreadSession): SelectorGenerator<boolean> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  if (replica === undefined || thread?.Thread == null) return false;
  const activeId = thread.Thread.activeProviderThreadId;
  const instanceId =
    (activeId == null ? undefined : thread.ProviderThreads[activeId]?.providerInstanceId) ??
    thread.Thread.modelSelection.instanceId;
  const provider = replica.Providers.find((option) => option.InstanceId === instanceId);
  return provider !== undefined && provider.SupportsRollback !== false;
}

export function* threadWorking(draft: IThreadSession): SelectorGenerator<boolean> {
  const thread = yield* openThreadOf(draft);
  const run = thread === undefined ? null : newestRun(thread);
  return run !== null && ACTIVE_RUN.has(run.status);
}

/** The turn count each user row's "Edit from here" rewinds to, by row id. */
export function* revertTargets(draft: IThreadSession): SelectorGenerator<Record<string, number>> {
  const thread = yield* openThreadOf(draft);
  if (thread === undefined || !(yield* rollbackSupported(draft))) return EMPTY_TARGETS;
  return revertTurnCounts(thread, {
    ThreadStart: threadStartAvailable(thread),
    UnsettledRunId: unsettledRunId(thread),
    Available: availableRevertTurnCounts(thread),
  });
}

// Follows RevertConfirmHost in apps/web/src/components/chat/ChatOverlayHosts.tsx: the server
// refuses file restore outside an isolated worktree, and only a missing snapshot needs the task
// folder, whose repositories may still restore.
function* taskFolderToCheck(
  draft: IThreadSession,
  turnCount: number,
): SelectorGenerator<string | null> {
  const thread = yield* openThreadOf(draft);
  const worktreePath = thread?.Thread?.worktreePath ?? null;
  if (thread === undefined || worktreePath === null) return null;
  return findRevertCheckpoint(thread, turnCount)?.status === "missing" ? worktreePath : null;
}

function* fileRestore(
  draft: IThreadSession,
  turnCount: number,
  projectIsWorktree: boolean | null | undefined,
): SelectorGenerator<IFileRestore> {
  const thread = yield* openThreadOf(draft);
  if (thread?.Thread == null || thread.Thread.worktreePath === null) return null;
  return rewindFileRestore({
    projection: {
      checkpoints: Object.values(thread.Checkpoints),
      checkpointScopes: Object.values(thread.CheckpointScopes),
    } as never,
    checkpoint: findRevertCheckpoint(thread, turnCount),
    taskFolder:
      projectIsWorktree == null ? projectIsWorktree : { projectIsWorktree: projectIsWorktree },
  });
}

interface IRewindPlan {
  Prompt: string;
  Contexts: IContextRecord[];
  Attachments: IWireAttachment[];
  Watch: IRewindWatch;
  Checkpoint: { Id: string; ScopeId: string } | null;
}

function* rewindPlan(
  draft: IThreadSession,
  itemId: string,
  turnCount: number,
  commandId: string,
): SelectorGenerator<IRewindPlan | null> {
  const thread = yield* openThreadOf(draft);
  if (thread === undefined) return null;
  const item = timelineItem(thread, itemId);
  const watch = rewindWatch(thread, turnCount, commandId);
  if (item?.type !== "user_message" || watch === null) return null;
  const checkpoint = findRevertCheckpoint(thread, turnCount);
  return {
    Prompt: recallablePrompt(item.text),
    Contexts: draftableRecords(item.context),
    Attachments: item.attachments ?? [],
    Watch: watch,
    Checkpoint:
      checkpoint === undefined ? null : { Id: checkpoint.id, ScopeId: checkpoint.scopeId },
  };
}

function* rewindLanded(draft: IThreadSession, watch: IRewindWatch) {
  const thread = yield* openThreadOf(draft);
  return thread === undefined ? null : rewindOutcome(thread, watch);
}

function* sendRewind(
  files: ResourceHandle<"Composer/Files">,
  attachments: IWireAttachment[],
  request: Parameters<typeof rewindEffect>[0],
): ActionGenerator<IPickedFile[]> {
  const recalled = attachments.length === 0 ? [] : yield* files.recall(attachments);
  if (recalled === undefined)
    throw serverFailure("The composer closed before its files came back.");
  const [problem] = yield* attempt(rewindEffect(request));
  if (problem) {
    for (const file of recalled) yield* files.remove(file.Id);
    throw problem;
  }
  return recalled;
}

/** Waits for a rollback to land or fail. Undefined if the wait was abandoned. */
const awaitLanding = action(function* awaitLanding(
  draft: IThreadSession,
  watch: IRewindWatch,
): OpenGenerator<IRewindOutcome | undefined> {
  // The stream may have delivered the rollback while the command was in flight.
  const landed = yield* select((held: IThreadSession) => rewindLanded(held, watch), draft);
  if (landed !== null) return landed;
  yield* publishToNearest(draft, "Stream/Awaited", { ThreadId: draft.ThreadId });
  yield* startTimer(RewindTimeout, draft, { everyMs: REWIND_TIMEOUT_MS });
  const failure = yield* AwaitRewind.ask(draft, { Watch: watch });
  if (failure === undefined) return undefined;
  yield* stopTimer(RewindTimeout, draft);
  return failure === null ? { Done: true } : { Error: failure };
});

/**
 * Whether work in the session waits on news only the thread's stream brings, which keeps the
 * stream open once the person leaves. Anything added must end by itself, as a landing's timer makes
 * it, and publish `Stream/Awaited` as it starts and `Stream/WaitEnded` once this is false again.
 */
export function* awaitsStream(draft: IThreadSession): SelectorGenerator<boolean> {
  return yield* inFlight(awaitLanding, draft);
}

/**
 * Rewinds the thread to before a user message and puts that message back in the composer, after
 * the person confirms. Follows onRevertToTurnCount in useTimelineRewind.ts and rewindToMessage in
 * chatViewSend.ts, both in apps/web/src/components/chat. Answers whether the composer was filled.
 */
export const editFromHere = action(
  function* editFromHere(
    draft: IThreadSession,
    itemId: string,
    turnCount: number,
    /** Images for the message are still being prepared. */
    preparing = false,
  ): OpenGenerator<boolean> {
    if (!(yield* select(rollbackSupported, draft))) {
      draft.RewindError =
        "This provider does not support reverting conversation history. Start a new thread instead.";
      return false;
    }
    if (yield* select(threadShowsCopy, draft)) {
      draft.RewindError = "The thread is still syncing. Try again when it's done.";
      return false;
    }
    if ((yield* select(threadWorking, draft)) || (yield* inFlight(send, draft))) {
      draft.RewindError = "Interrupt the current turn before reverting checkpoints.";
      return false;
    }
    if (preparing) {
      draft.RewindError = "Wait for attachments to finish preparing before rewinding.";
      return false;
    }
    const taskFolderPath = yield* select(
      (held: IThreadSession) => taskFolderToCheck(held, turnCount),
      draft,
    );
    let projectIsWorktree: boolean | null | undefined;
    if (taskFolderPath !== null) {
      const [failure, isWorktree] = yield* attempt(
        open(
          taskFolderEffect({ EnvironmentId: draft.EnvironmentId, WorktreePath: taskFolderPath }),
        ),
        ServerError,
      );
      if (!failure) projectIsWorktree = isWorktree;
    }
    const choice = yield* ConfirmRewind.ask(draft, {
      TurnCount: turnCount,
      FileRestore: yield* select(
        (held: IThreadSession) => fileRestore(held, turnCount, projectIsWorktree),
        draft,
      ),
    });
    if (choice === undefined) return false;
    delete draft.RewindError;
    const commandId = yield* generateGuid();
    const plan = yield* select(
      (held: IThreadSession) => rewindPlan(held, itemId, turnCount, commandId),
      draft,
    );
    if (plan === null) {
      draft.RewindError = "The thread has changed. Select a message to rewind again.";
      return false;
    }
    if (draft.Attachments.length + plan.Attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      draft.RewindError =
        "Make room for this message's attachments in the composer before rewinding.";
      return false;
    }
    const files = resource(draft, "Composer/Files");
    const request = {
      EnvironmentId: draft.EnvironmentId,
      ThreadId: draft.ThreadId,
      CommandId: commandId,
      TurnCount: turnCount,
      RestoreFiles: choice === "restoreFiles",
      Checkpoint: plan.Checkpoint,
    };
    const [refused, recalled] = yield* attempt(
      open(sendRewind(files, plan.Attachments, request)),
      ServerError,
    );
    if (refused) {
      draft.RewindError = refused.message;
      return false;
    }
    const outcome = yield* open(awaitLanding(draft, plan.Watch));
    yield* publishToNearest(draft, "Stream/WaitEnded");
    if (outcome === undefined) return false;
    if ("Error" in outcome) {
      for (const file of recalled) yield* files.remove(file.Id);
      draft.RewindError = outcome.Error;
      return false;
    }
    yield* cancelHeldSend(draft);
    draft.Draft = rewoundPrompt(draft.Draft, plan.Prompt);
    keepRecords(draft.Contexts, plan.Contexts);
    yield* storeDraft(draft);
    if (recalled.length > 0) {
      draft.Attachments.push(...recalled);
      yield* handOff(storeFiles(draft));
    }
    return true;
  },
  { whileRunning: "ignore" },
);

export function* rewindConfirm(
  draft: IThreadSession,
): SelectorGenerator<AskOf<typeof ConfirmRewind> | null> {
  return (yield* ConfirmRewind.pending(draft))[0] ?? null;
}

/** The confirm dialog's answer; no choice cancels. */
export const chooseRewind = action(function* chooseRewind(
  _draft: IThreadSession,
  askId: AskId<IRewindChoice>,
  choice?: IRewindChoice,
): ActionGenerator {
  yield* answer(askId, choice);
});

function* answerLanding(draft: IThreadSession, timedOut: boolean): ActionGenerator {
  for (const { id, request } of yield* AwaitRewind.pending(draft)) {
    if (timedOut) {
      yield* answer(id, "Timed out waiting for the thread to rewind.");
      continue;
    }
    const outcome = yield* select(
      (held: IThreadSession) => rewindLanded(held, request.Watch),
      draft,
    );
    if (outcome !== null) yield* answer(id, "Error" in outcome ? outcome.Error : null);
  }
}

/** Run when the thread's stream moves a rollback along. */
export const checkRewind = action(function* checkRewind(draft: IThreadSession): ActionGenerator {
  yield* answerLanding(draft, false);
});

export const RewindTimeout = action(function* runRewindTimeout(
  draft: IThreadSession,
): ActionGenerator {
  yield* stopTimer(RewindTimeout, draft);
  yield* answerLanding(draft, true);
});

named("Rewind", { Timeout: RewindTimeout });

function* threadTitle(draft: IThreadSession): SelectorGenerator<string | null> {
  const replica = yield* getData(draft, "Replica");
  return (
    replica?.OpenThreads[draft.ThreadId]?.Thread?.title ??
    replica?.Shell.Threads[draft.ThreadId]?.title ??
    null
  );
}

// Follows onForkFromRun in apps/web/src/components/chat/useTimelineRewind.ts. Selecting a thread
// opens its stream without its shell row, so this doesn't wait for the row as stock does.
function* forkRun(draft: IThreadSession, sourceThreadId: string, runId: string): OpenGenerator {
  delete draft.ForkError;
  const title = yield* select(threadTitle, draft);
  if (title === null) return;
  const shownBefore = yield* select(shownPlace, draft);
  const targetThreadId = yield* generateGuid();
  const environmentId = draft.EnvironmentId;
  const [failure] = yield* attempt(
    open(
      withCommandId((commandId) =>
        forkThreadEffect({
          EnvironmentId: environmentId,
          CommandId: commandId,
          SourceThreadId: sourceThreadId,
          TargetThreadId: targetThreadId,
          RunId: runId,
          Title: `${title} fork`,
        }),
      ),
    ),
    ServerError,
  );
  if (failure) {
    draft.ForkError = failure.message;
    return;
  }
  if ((yield* select(shownPlace, draft)) !== shownBefore) return;
  yield* publishToNearest(draft, "Thread/Forked", { ThreadId: targetThreadId });
}

export const forkFromRun = action(forkRun, { whileRunning: "ignore" });

/**
 * Loads earlier pages until one shows the last response. Follows resolveLatestForkTarget in
 * packages/client-runtime/src/state/threadDetail.ts.
 */
function* findLatestFork(draft: IThreadSession): OpenGenerator<ILatestFork | null> {
  let found = yield* select(latestFork, draft);
  while (found?.Kind === "earlier") {
    const { Cursor: cursor } = found;
    const history = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]?.History;
    if (history == null) return null;
    const [failure] = yield* attempt(
      open(loadEarlier(history)),
      CallCancelled.about(loadEarlier, history),
      EntityRemoved.about(loadEarlier, history),
    );
    if (failure) return null;
    found = yield* select(latestFork, draft);
    if (found?.Kind === "earlier" && found.Cursor === cursor) return null;
  }
  return found;
}

/** Forks from the last response, leaving `rest` of a draft that still reads `sent`. */
function* forkLastResponse(draft: IThreadSession, sent: string, rest: string): OpenGenerator {
  const shownBefore = yield* select(shownPlace, draft);
  const found = yield* findLatestFork(draft);
  if ((yield* select(shownPlace, draft)) !== shownBefore) return;
  if (
    found?.Kind !== "run" ||
    draft.Draft !== sent ||
    draft.Attachments.length > 0 ||
    draft.ReplyTo !== undefined
  ) {
    yield* toast({ Kind: "info", Title: "Cannot fork from the last response." });
    return;
  }
  draft.Draft = rest;
  delete draft.SendError;
  yield* storeDraft(draft);
  yield* forkRun(draft, found.SourceThreadId, found.RunId);
}

export const forkLatest = action(forkLastResponse, { whileRunning: "ignore" });

export function* mergeBackRunId(draft: IThreadSession): SelectorGenerator<string | null> {
  const replica = yield* getData(draft, "Replica");
  const runs = Object.values(replica?.OpenThreads[draft.ThreadId]?.Runs ?? {});
  return resolveLatestMergeBackRun({ runs } as never)?.id ?? null;
}

// Follows merge in ThreadRelationshipsPanel, apps/web/src/components/chat/ThreadRelationshipsControl.tsx.
export const mergeBack = action(
  function* mergeBack(draft: IThreadSession, targetThreadId: string): OpenGenerator {
    const runId = yield* select(mergeBackRunId, draft);
    if (runId === null) return;
    const shownBefore = yield* select(shownPlace, draft);
    const environmentId = draft.EnvironmentId;
    const sourceThreadId = draft.ThreadId;
    const [failure] = yield* attempt(
      open(
        withCommandId((commandId) =>
          mergeBackEffect({
            EnvironmentId: environmentId,
            CommandId: commandId,
            SourceThreadId: sourceThreadId,
            TargetThreadId: targetThreadId,
            RunId: runId,
          }),
        ),
      ),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Could not merge back", failure);
      return;
    }
    if ((yield* select(shownPlace, draft)) !== shownBefore) return;
    yield* publishToNearest(draft, "Thread/MergedBack", { ThreadId: targetThreadId });
  },
  { whileRunning: "ignore" },
);

/** Whether the thread has a live agent session to disconnect. */
export function* canDisconnect(draft: IThreadSession): SelectorGenerator<boolean> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (open?.Thread == null) return false;
  return canDetachThreadProviderSession({
    thread: open.Thread,
    runs: Object.values(open.Runs),
    providerThreads: Object.values(open.ProviderThreads),
    providerSessions: Object.values(open.ProviderSessions),
  } as never);
}

// Follows detach in ThreadRelationshipsPanel, apps/web/src/components/chat/ThreadRelationshipsControl.tsx.
export const disconnectSession = action(
  function* disconnectSession(draft: IThreadSession): OpenGenerator {
    const [failure] = yield* attempt(
      open(sendThreadCommand(draft.EnvironmentId, draft.ThreadId, { Kind: "disconnect" })),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not disconnect agent session", failure);
  },
  { whileRunning: "ignore" },
);

function heldDrafts(draft: IThreadSession, requestId: string): Record<string, IQuestionDraft> {
  const held = draft.QuestionAnswers[requestId];
  if (held !== undefined) return held;
  draft.QuestionAnswers[requestId] = {};
  return draft.QuestionAnswers[requestId]!;
}

const plainDraft = (answer: {
  readonly selectedOptionValues?: ReadonlyArray<string>;
  readonly customAnswer?: string;
}): IQuestionDraft => ({
  ...(answer.customAnswer === undefined ? {} : { customAnswer: answer.customAnswer }),
  ...(answer.selectedOptionValues === undefined
    ? {}
    : { selectedOptionValues: [...answer.selectedOptionValues] }),
});

export const setQuestionCustomAnswer = action(function* setQuestionCustomAnswer(
  draft: IThreadSession,
  requestId: string,
  question: IQuestion,
  text: string,
): ActionGenerator {
  if (question.allowCustomAnswer === false) return;
  const held = heldDrafts(draft, requestId);
  held[question.id] = plainDraft(
    setPendingUserInputCustomAnswer(question, held[question.id], text),
  );
  yield* storeDraft(draft);
});

/** An image still preparing, as the files resource shows it. */
type IPreparingImage = IComposerFilesView["Preparing"][number];

// Follows onSelectActivePendingUserInputOption in apps/web/src/components/chat/usePendingThreadRequests.ts.
/** Answers whether the option was taken: the question's files must fit beside the message's. */
export const toggleQuestionOption = action(function* toggleQuestionOption(
  draft: IThreadSession,
  requestId: string,
  questions: ReadonlyArray<IQuestion>,
  questionId: string,
  optionValue: string,
  preparing: ReadonlyArray<IPreparingImage> = [],
): ActionGenerator<boolean> {
  const question = questions.find((entry) => entry.id === questionId);
  if (question === undefined) return false;
  const place = { RequestId: requestId, QuestionId: questionId };
  const moving = draft.QuestionFiles.filter((file) => samePlace(file.Place, place)).length;
  const landing = preparing.filter((image) => samePlace(image.Place, place)).length;
  if (moving + landing > 0) {
    const waiting = preparing.filter((image) => image.Place === undefined).length;
    const total = draft.Attachments.length + waiting + moving + landing;
    if (total > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      yield* toast({
        Kind: "error",
        Title: "The attachment limit has been reached.",
        Thread: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
      });
      return false;
    }
    if (moving > 0) {
      yield* giveToMessage(
        draft,
        takeQuestionFiles(draft, (held) => samePlace(held, place)),
      );
      yield* handOff(storeFiles(draft));
    } else yield* resource(draft, "Composer/Files").setAside(place);
  }
  const current = seededDrafts(questions, draft.QuestionAnswers[requestId])[questionId];
  const prompt = carryIntoPrompt(draft.Draft, current?.customAnswer);
  if (prompt !== draft.Draft) {
    draft.Draft = prompt;
    yield* toast({
      Kind: "info",
      Title: "Your typed text was set aside",
      Description: "It will be back in the composer once the question is answered.",
      Thread: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
    });
  }
  heldDrafts(draft, requestId)[questionId] = plainDraft(
    togglePendingUserInputOptionSelection(question, current, optionValue),
  );
  yield* storeDraft(draft);
  return true;
});

const QUESTION_ADVANCE_MS = 200;

function* threadRequests(
  draft: IThreadSession,
): SelectorGenerator<Record<string, IRuntimeRequest>> {
  const replica = yield* getData(draft, "Replica");
  return replica?.OpenThreads[draft.ThreadId]?.RuntimeRequests ?? {};
}

/** Where files go while a question holds the composer: `Place` is null when it can't take any. */
export function* questionTarget(
  draft: IThreadSession,
): SelectorGenerator<{ Place: IQuestionPlace | null } | null> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (open === undefined) return null;
  const [requestId] = yield* select(pendingQuestionIds, open);
  if (requestId === undefined) return null;
  const item = (yield* select(requestItems, open))[requestId];
  const request = open.RuntimeRequests[requestId];
  if (item?.type !== "user_input_request" || request === undefined) return null;
  const { Question: question } = questionProgress(
    item.questions,
    undefined,
    draft.QuestionIndex[requestId] ?? 0,
  );
  if (question === null) return null;
  const takesFiles =
    question.allowCustomAnswer !== false &&
    canAnswer(request) &&
    !(yield* inFlight(Responding, request)) &&
    !(yield* inFlight(answerWithFiles, draft));
  return { Place: takesFiles ? { RequestId: requestId, QuestionId: question.id } : null };
}

const requestFiles = (draft: IThreadSession, requestId: string) =>
  draft.QuestionFiles.filter((file) => file.Place.RequestId === requestId);

/** Uploads what's attached to the answers, then sends both. */
export const answerWithFiles = action(
  function* answerWithFiles(
    draft: IThreadSession,
    requestId: string,
    answers: NonNullable<ReturnType<typeof questionProgress>["Answers"]>,
    modelSelection: IWireModelSelection | null,
  ): OpenGenerator {
    delete draft.AttachmentError;
    const files = requestFiles(draft, requestId).map((file) => ({
      Id: file.Id,
      QuestionId: file.Place.QuestionId,
    }));
    const [failure, uploaded] = yield* attempt(
      open(
        uploadFiles(
          resource(draft, "Composer/Files"),
          files.map((file) => file.Id),
        ),
      ),
      ServerError,
    );
    if (failure) {
      draft.AttachmentError = failure.message;
      return;
    }
    const byQuestion: Record<string, IWireAttachment[]> = {};
    for (const [index, { QuestionId }] of files.entries()) {
      (byQuestion[QuestionId] ??= []).push(uploaded[index]!);
    }
    const request = (yield* select(threadRequests, draft))[requestId];
    if (request === undefined) return;
    yield* open(
      answerRequest(
        request.$Id,
        draft.EnvironmentId,
        draft.ThreadId,
        null,
        answers,
        modelSelection,
        byQuestion,
      ),
    );
  },
  { whileRunning: "ignore" },
);

/**
 * Answers on the last question, else moves to the next one once the current one is answered.
 * `blockedIds` are the questions whose files or pasted keys aren't ready to go.
 */
export const advanceQuestion = action(function* advanceQuestion(
  draft: IThreadSession,
  requestId: string,
  questions: ReadonlyArray<IQuestion>,
  blockedIds: ReadonlyArray<string> = [],
): ActionGenerator {
  const request = (yield* select(threadRequests, draft))[requestId];
  if (request === undefined || !canAnswer(request)) return;
  if (yield* select(threadShowsCopy, draft)) return;
  if (yield* inFlight(answerWithFiles, draft)) return;
  const files = requestFiles(draft, requestId);
  const current = questionProgress(
    questions,
    draft.QuestionAnswers[requestId],
    draft.QuestionIndex[requestId] ?? 0,
    (questionId) => ({
      Count: files.filter((file) => file.Place.QuestionId === questionId).length,
      Busy: blockedIds.includes(questionId),
    }),
  );
  if (current.IsLastQuestion) {
    if (current.Answers === null) return;
    const saved = (yield* select(threadModelSelection, draft)) ?? undefined;
    const pick = draft.ModelSelection ?? undefined;
    const model = questionAnswerModel(
      { responseCapability: request.responseCapability.type } as ThreadPendingUserInput,
      saved as unknown as ModelSelection | undefined,
      pick as unknown as ModelSelection | undefined,
    );
    const modelSelection = "modelSelection" in model ? (pick ?? null) : null;
    if (files.length > 0) {
      yield* handOff(answerWithFiles(draft, requestId, current.Answers, modelSelection));
      return;
    }
    yield* handOff(
      answerRequest(
        request.$Id,
        draft.EnvironmentId,
        draft.ThreadId,
        null,
        current.Answers,
        modelSelection,
      ),
    );
    return;
  }
  if (current.CanAdvance) {
    yield* setQuestionIndex(draft, requestId, current.QuestionIndex + 1);
  }
});

/** Follows stock's card: a single-select pick moves on after a beat, unless the person moved first. */
export const chooseQuestionOption = action(
  function* chooseQuestionOption(
    draft: IThreadSession,
    requestId: string,
    questions: ReadonlyArray<IQuestion>,
    questionId: string,
    optionValue: string,
    preparing: ReadonlyArray<IPreparingImage> = [],
    blockedIds: ReadonlyArray<string> = [],
  ): OpenGenerator {
    const taken = yield* toggleQuestionOption(
      draft,
      requestId,
      questions,
      questionId,
      optionValue,
      preparing,
    );
    const question = questions.find((entry) => entry.id === questionId);
    if (!taken || question === undefined || question.multiSelect) return;
    yield* open(delay(QUESTION_ADVANCE_MS));
    const current = questionProgress(
      questions,
      draft.QuestionAnswers[requestId],
      draft.QuestionIndex[requestId] ?? 0,
    );
    if (current.Question?.id === questionId)
      yield* advanceQuestion(draft, requestId, questions, blockedIds);
  },
  { whileRunning: "restart" },
);

export const setQuestionIndex = action(function* setQuestionIndex(
  draft: IThreadSession,
  requestId: string,
  index: number,
): ActionGenerator {
  draft.QuestionIndex[requestId] = index;
  yield* storeDraft(draft);
});

// Follows returnUnsentAnswersToThreadDraft in apps/web/src/questionAttachments.ts.
/** Drops drafts for requests no longer pending; an unanswered one's text and files move into the draft. */
export const settleQuestions = action(function* settleQuestions(
  draft: IThreadSession,
  pendingIds: ReadonlyArray<string>,
  unansweredIds: ReadonlyArray<string>,
): ActionGenerator {
  const before = draft.Draft;
  let dropped = false;
  for (const [requestId, drafts] of Object.entries(draft.QuestionAnswers)) {
    if (pendingIds.includes(requestId)) continue;
    if (unansweredIds.includes(requestId)) {
      for (const answer of Object.values(drafts)) {
        draft.Draft = carryIntoPrompt(draft.Draft, answer.customAnswer);
      }
    }
    delete draft.QuestionAnswers[requestId];
    dropped = true;
  }
  for (const requestId of Object.keys(draft.QuestionIndex)) {
    if (pendingIds.includes(requestId)) continue;
    delete draft.QuestionIndex[requestId];
    dropped = true;
  }
  if (draft.Draft !== before || dropped) yield* storeDraft(draft);
  yield* settlePendingKeysEffect({
    ThreadId: draft.ThreadId,
    PendingIds: [...pendingIds],
    UnansweredIds: [...unansweredIds],
  });
  const closed = takeQuestionFiles(draft, (place) => !pendingIds.includes(place.RequestId));
  if (closed.length === 0) return;
  const unsent = closed.filter((file) => unansweredIds.includes(file.Place.RequestId));
  for (const file of closed) {
    if (!unsent.includes(file)) yield* resource(draft, "Composer/Files").remove(file.Id);
  }
  yield* giveToMessage(draft, unsent);
  yield* handOff(storeFiles(draft));
});

/** Whether the server streams a command's output; one that doesn't sends it with the whole item. */
export function* streamsCommandOutput(draft: IThreadSession): SelectorGenerator<boolean> {
  const config = (yield* getData(draft, "Replica"))?.Config;
  return config?.environment?.capabilities.commandOutputStreaming === true;
}

type IDetailWanted = Pick<IToolDetail, "ThreadId" | "ItemId" | "Revision">;

function* wantedDetails(draft: IThreadSession): SelectorGenerator<IDetailWanted[]> {
  const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (open === undefined) return [];
  const streams = yield* streamsCommandOutput(draft);
  return Object.keys(draft.ExpandedRows).flatMap((id) => {
    const item = timelineItem(open, id);
    if (item === undefined || draft.CommandOutputs[id] !== undefined) return [];
    if (rowFetch(item, streams) !== "detail") return [];
    return [
      {
        ThreadId: open.Rows[id]?.sourceThreadId ?? draft.ThreadId,
        ItemId: id,
        Revision: detailRevision(item),
      },
    ];
  });
}

/** Fetches the item of each expanded row that needs it, and again once it's revised. */
export const followToolDetails = action(function* followToolDetails(
  draft: IThreadSession,
): ActionGenerator {
  for (const wanted of yield* select(wantedDetails, draft)) {
    const held = draft.ToolDetails[wanted.ItemId];
    if (held?.Revision === wanted.Revision) continue;
    if (held === undefined) yield* openDetail(draft, wanted);
    else {
      held.Revision = wanted.Revision;
      yield* handOff(loadToolDetail(held, draft.EnvironmentId));
    }
  }
});

function* openDetail(draft: IThreadSession, wanted: IDetailWanted): ActionGenerator {
  draft.ToolDetails[wanted.ItemId] = yield* entity<IToolDetail>({
    ...wanted,
    Item: null,
    Missing: false,
    Error: null,
  });
  yield* handOff(loadToolDetail(draft.ToolDetails[wanted.ItemId]!, draft.EnvironmentId));
}

/**
 * `source` names the thread that ran the row and what its expanded body needs: a command's live
 * output, or the whole item of a tool whose output the wire leaves out.
 */
export const toggleRowExpanded = action(function* toggleRowExpanded(
  draft: IThreadSession,
  rowId: string,
  source?: { ThreadId: string } & ({ Fetch: "output" } | { Fetch: "detail"; Revision: string }),
): ActionGenerator {
  if (draft.ExpandedRows[rowId]) {
    delete draft.ExpandedRows[rowId];
    delete draft.CommandOutputs[rowId];
    delete draft.ToolDetails[rowId];
    return;
  }
  draft.ExpandedRows[rowId] = true;
  if (source === undefined) return;
  if (source.Fetch === "detail") {
    const { ThreadId, Revision } = source;
    yield* openDetail(draft, { ThreadId, ItemId: rowId, Revision });
    return;
  }
  draft.CommandOutputs[rowId] = yield* entity<ICommandOutputRow>({
    ThreadId: source.ThreadId,
    ItemId: rowId,
  });
  yield* openOutput(draft, draft.CommandOutputs[rowId]!);
});

export function* openOutput(draft: IThreadSession, row: ICommandOutputRow): ActionGenerator {
  yield* openResource(row, "Command/Output", {
    type: "commandOutput",
    params: {
      EnvironmentId: draft.EnvironmentId,
      ThreadId: row.ThreadId,
      ItemId: row.ItemId,
    },
  });
}

/** Where a thread's view is: the main one, the one beside it, or neither. A page may cover both. */
export type IThreadPlace = "main" | "side" | null;

const placeOf = transientKind("Thread/Place", { Place: null as IThreadPlace });

/** Moves the session's terminals, command output and git status to a new place; false if it's there already. */
export function* placeSession(
  draft: IThreadSession,
  place: IThreadPlace,
): ActionGenerator<boolean> {
  const held = yield* placeOf(draft);
  const before = held.Place;
  if (before === place) return false;
  held.Place = place;
  if (place === null) yield* stopJump(draft);
  else if (before === null) yield* arrive(draft);
  // A thread beside the main one has no terminal drawer, so one moving there detaches first.
  if (place === null || before === "main") yield* handOff(detachThread(draft));
  if (place !== null) yield* handOff(reattachThread(draft));
  return true;
}

/** Closes what only a shown thread needs; `reattachThread` opens it again. */
const detachThread = action(function* detachThread(draft: IThreadSession): ActionGenerator {
  draft.Panels.Details.Popover = false;
  draft.Panels.Dialog.Open = false;
  for (const row of Object.values(draft.CommandOutputs)) {
    yield* closeResource(row, "Command/Output");
  }
  yield* handOff(detachTerminal(draft.Terminal));
  for (const { Panel } of terminalTabsOf(draft.Panels.Right)) yield* handOff(detachTerminal(Panel));
  yield* followCheckout(draft);
});

const reattachThread = action(function* reattachThread(draft: IThreadSession): ActionGenerator {
  for (const row of Object.values(draft.CommandOutputs)) {
    yield* openOutput(draft, row);
  }
  yield* handOff(restoreTerminal(draft.Terminal));
  for (const { Panel } of terminalTabsOf(draft.Panels.Right))
    yield* handOff(reattachTerminalTab(Panel));
  yield* followCheckout(draft);
});

export const rememberScroll = action(function* rememberScroll(
  draft: IThreadSession,
  scroll: IThreadSession["Scroll"],
): ActionGenerator {
  draft.Scroll = scroll;
});

// Follows MarkdownCodeBlock in apps/web/src/components/chat/MarkdownCodeBlock.tsx (`wrapOverride`).
export const codeWrapped = (
  held: Readonly<Record<string, boolean>>,
  blockKey: string,
  wordWrap: boolean,
): boolean => held[blockKey] ?? wordWrap;

export const toggleCodeWrap = action(function* toggleCodeWrap(
  draft: IThreadSession,
  blockKey: string,
  wrapped: boolean,
): ActionGenerator {
  draft.CodeWrap[blockKey] = !wrapped;
});

/** Switches a Mermaid or Markdown block between its source and what it draws. */
export const toggleBlockView = action(function* toggleBlockView(
  draft: IThreadSession,
  blockKey: string,
): ActionGenerator {
  if (draft.SwitchedBlocks[blockKey]) delete draft.SwitchedBlocks[blockKey];
  else draft.SwitchedBlocks[blockKey] = true;
});

/**
 * Opens the diff panel on a scope, or for null on the scope picked last. A turn scope without a
 * count follows the latest turn, and `file` scrolls a turn diff to that file.
 */
export const openDiff = action(function* openDiff(
  draft: IThreadSession,
  scope: IDiffScope | null,
  turnCount: number | null,
  file: string | null = null,
  threadId: string = draft.ThreadId,
): ActionGenerator {
  if (scope === null) yield* placeDefaultDiff(draft);
  else {
    const panel = yield* newDiff(draft, scope, turnCount, file, false, threadId);
    openSurface(draft.Panels.Right, { Kind: "diff", Panel: panel });
  }
  yield* panelChanged(draft);
});

/** The caller settles the panel. */
export function* placeDefaultDiff(draft: IThreadSession): ActionGenerator {
  const panel = yield* defaultDiff(draft, yield* select(diffDefaultScope, draft));
  openSurface(draft.Panels.Right, { Kind: "diff", Panel: panel });
}

/** The scope menu's pick, which later opens start on, as stock's `setDefaultScope`. */
export const chooseDiffScope = action(function* chooseDiffScope(
  draft: IThreadSession,
  scope: "branch" | "unstaged" | "latest",
): ActionGenerator {
  const chosen: IDiffDefaultScope = scope === "latest" ? "latest-turn" : scope;
  yield* publishToNearest(draft, "Diff/DefaultScope", { Scope: chosen });
  openSurface(draft.Panels.Right, { Kind: "diff", Panel: yield* defaultDiff(draft, chosen) });
  yield* panelChanged(draft);
});

/** Shows one commit of the repository the Git scopes read. */
export const openDiffCommit = action(function* openDiffCommit(
  draft: IThreadSession,
  sha: string,
  subject: string,
): ActionGenerator {
  const panel = yield* newDiff(draft, "commit", null, null, false, draft.ThreadId, {
    Commit: { Sha: sha, Subject: subject },
  });
  openSurface(draft.Panels.Right, { Kind: "diff", Panel: panel });
  yield* panelChanged(draft);
});

/** Shows the edit one tool call recorded. `threadId` is the thread that ran it. */
export const openToolCallDiff = action(function* openToolCallDiff(
  draft: IThreadSession,
  threadId: string,
  itemId: string,
): ActionGenerator {
  const panel = yield* newDiff(draft, "tool-call", null, null, false, threadId, {
    ToolCallId: itemId,
  });
  openSurface(draft.Panels.Right, { Kind: "diff", Panel: panel });
  yield* panelChanged(draft);
});

// Follows `resolveToolCallDiffTarget` in apps/web/src/diffPanelStore.ts, and `toolCallRolledBack`
// in apps/web/src/components/DiffPanel.tsx.
/** Reads a tool call again once it has finished, and leaves one whose turn was rolled back. */
export const followToolCall = action(function* followToolCall(
  draft: IThreadSession,
): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  const { ToolCallId: itemId, ToolCall: held } = panel ?? {};
  if (panel?.Scope !== "tool-call" || itemId === undefined) return;
  const { RolledBack, SettledAt } = yield* select(
    toolCallNow(panel.ThreadId, itemId, held?.runId),
    draft,
  );
  if (RolledBack) {
    yield* replaceDiff(draft, "branch");
    yield* storePanel(draft);
    return;
  }
  if (held == null || SettledAt === null) return;
  if (SettledAt !== held.updatedAt) yield* reloadDiff(draft);
});

/** Whether a tool call's turn was rolled back, and when the call last changed if it has finished. */
const toolCallNow = (threadId: string, itemId: string, runId: string | null | undefined) =>
  function* toolCallNow(
    draft: IThreadSession,
  ): SelectorGenerator<{ RolledBack: boolean; SettledAt: string | null }> {
    const threads = (yield* getData(draft, "Replica"))?.OpenThreads ?? {};
    const own = threads[draft.ThreadId];
    const thread = threads[threadId];
    const rolledBack = (runs: IOpenThread | undefined, id: string | null | undefined) =>
      id != null && runs?.Runs[id]?.status === "rolled_back";
    const item = thread?.TurnItems[itemId];
    return {
      RolledBack:
        rolledBack(thread, runId) ||
        Object.values(own?.Subagents ?? {}).some(
          (subagent) => subagent.childThreadId === threadId && rolledBack(own, subagent.runId),
        ),
      SettledAt: item === undefined || UNSETTLED_ITEM.has(item.status) ? null : item.updatedAt,
    };
  };

/** Compares the branch with another one; null goes back to the one the server picks. */
export const compareDiffWith = action(function* compareDiffWith(
  draft: IThreadSession,
  ref: string | null,
): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  if (panel?.Scope !== "branch" || (panel.ComparesWith ?? null) === ref) return;
  keepShownDiff(draft, panel);
  if (ref === null) delete panel.ComparesWith;
  else panel.ComparesWith = ref;
  clearDiff(panel);
  yield* reloadDiff(draft);
  yield* storePanel(draft);
});

function* diffDefaultScope(draft: IThreadSession): SelectorGenerator<IDiffDefaultScope> {
  const local = yield* getData(draft, "Selection");
  return local?.Preferences.DiffScope ?? "branch";
}

// Follows `diffSelection` in apps/web/src/components/DiffPanel.tsx: a latest-turn default shows
// the branch while the thread has no turn.
function* defaultDiff(
  draft: IThreadSession,
  scope: IDiffDefaultScope,
): ActionGenerator<IDiffPanel> {
  if (scope !== "latest-turn") return yield* newDiff(draft, scope, null, null, false);
  const latest = yield* select(latestThreadDiffTurn, draft);
  return yield* newDiff(draft, latest === null ? "branch" : "turn", null, null, true);
}

/** Doesn't bring the diff forward, since this can run while another tab is in front. */
function* replaceDiff(draft: IThreadSession, scope: IDiffDefaultScope): ActionGenerator {
  const panel = yield* defaultDiff(draft, scope);
  const surface = surfaceOf(draft.Panels.Right, DIFF_SURFACE);
  if (surface?.Kind !== "diff") return;
  surface.Panel = panel;
  yield* reloadDiff(draft);
}

function* newDiff(
  draft: IThreadSession,
  chosen: IDiffScope,
  turnCount: number | null,
  file: string | null,
  followsLatest: boolean,
  threadId: string = draft.ThreadId,
  target: Pick<IDiffPanel, "Commit" | "ToolCallId"> = {},
): ActionGenerator<IDiffPanel> {
  const held = diffOf(draft.Panels.Right);
  if (held !== null) keepShownDiff(draft, held);
  const settings = yield* select(diffSettings, draft);
  const toTurnCount =
    chosen === "turn" ? (turnCount ?? (yield* select(latestThreadDiffTurn, draft))) : null;
  const repository =
    chosen === "turn" || chosen === "tool-call"
      ? null
      : pickGitRepository(yield* select(diffGitRepositories, draft), held?.GitRepository);
  return yield* entity<IDiffPanel>({
    ThreadId: threadId,
    Scope: chosen,
    TurnCount: toTurnCount,
    Latest: followsLatest || (chosen === "turn" && turnCount === null),
    File: chosen === "turn" && file !== null && file.trim() !== "" ? file : null,
    Repository: null,
    GitRepository: repository?.RepositoryPath ?? held?.GitRepository ?? null,
    ...target,
    ...(held?.ComparesWith === undefined ? {} : { ComparesWith: held.ComparesWith }),
    ...(held?.Note === undefined ? {} : { Note: { ...held.Note } }),
    IgnoreWhitespace: settings.IgnoreWhitespace,
    Collapsed: {},
    Text: chosen === "turn" && toTurnCount === null ? "" : null,
    Repositories: [],
    Patches: {},
    ReadAt: 0,
    Stale: true,
  });
}

function* reloadDiff(draft: IThreadSession): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  if (panel === null) return;
  panel.Stale = true;
  yield* readShown(draft);
}

/** The whitespace choice can change while the diff is off screen: in another thread or Settings. */
function* matchWhitespace(draft: IThreadSession, panel: IDiffPanel): ActionGenerator {
  const { IgnoreWhitespace } = yield* select(diffSettings, draft);
  if (panel.IgnoreWhitespace === IgnoreWhitespace) return;
  keepShownDiff(draft, panel);
  panel.IgnoreWhitespace = IgnoreWhitespace;
  if (panel.Scope === "tool-call") return;
  if (panel.Scope !== "turn" || panel.TurnCount !== null) clearDiff(panel);
  panel.Stale = true;
}

function* isSelected(draft: IThreadSession): SelectorGenerator<boolean> {
  return (yield* getData(draft, "Selection"))?.SelectedThreadId === draft.ThreadId;
}

/** Reads the tab on screen if it's stale, and stops following Git status for a diff that isn't. */
function* readShown(draft: IThreadSession): ActionGenerator {
  const { Right } = draft.Panels;
  const selected = yield* select(isSelected, draft);
  const shown = selected ? shownSurface(Right) : null;
  const diff = diffOf(Right);
  if (diff !== null && shown?.Kind !== "diff") yield* unfollowDiff(diff);
  if (!selected) {
    delete draft.KeptDiffs;
    if (diff !== null) diff.Patches = boundPatches(diff.Patches);
  }
  for (const panel of pullRequestsOf(Right)) {
    if (shown?.Kind !== "pullRequest" || shown.Panel !== panel) yield* unfollowPullRequest(panel);
  }
  for (const { Panel } of terminalTabsOf(Right)) yield* handOff(settleTerminalTab(Panel, false));
  if (selected && draft.Panels.Dialog.Open) yield* readFiles(draft, draft.Panels.Dialog);
  if (shown === null || shown.Kind === "thread" || shown.Kind === "terminal") return;
  if (shown.Kind === "pullRequests" || shown.Kind === "device") return;
  if (shown.Kind === "pullRequest") {
    yield* followPullRequest(shown.Panel);
    return;
  }
  if (shown.Kind === "issue") {
    yield* showIssue(shown.Panel);
    return;
  }
  if (shown.Kind === "browser") {
    yield* handOff(browserTabShown(draft.Browser, shown.TabId));
    return;
  }
  if (shown.Kind === "diff") {
    yield* reachRepositories(draft);
    yield* matchWhitespace(draft, shown.Panel);
    if (shown.Panel.Stale) yield* readDiff(draft, shown.Panel);
    return;
  }
  if (shown.Kind === "subagents") {
    if (Right.Family?.Stale !== false) yield* handOff(loadFamily(draft));
    return;
  }
  if (shown.Kind === "files") shown.Cwd = (yield* select(searchRoot, draft)) ?? shown.Cwd;
  yield* readFiles(draft, Right);
}

/** Reads the file on screen if it's stale, and settles the folder browser. */
function* readFiles(draft: IThreadSession, panel: IRightPanel): ActionGenerator {
  const file = fileOf(panel);
  if (file?.Stale === true) {
    file.Stale = false;
    yield* handOff(loadFile(file));
  }
  yield* settleTree(panel, draft.EnvironmentId);
}

// Follows familyQueryAtom in packages/client-runtime/src/state/threadFamilies.ts.
/** Reads the thread's idle subagents, which the shell leaves out. The shell's catching up reads again. */
const loadFamily = action(
  function* loadFamily(draft: IThreadSession): OpenGenerator {
    const { Right } = draft.Panels;
    const replica = yield* getData(draft, "Replica");
    Right.Family ??= { Read: "pending", Stale: true, Rows: null };
    if (replica === undefined || !(yield* select(shellSynchronized, replica.Shell))) return;
    Right.Family.Stale = false;
    // A server without families sends every subagent in the shell.
    if (replica.Config !== null && replica.Config.shellThreadFamilies !== true) {
      Right.Family.Read = "settled";
      return;
    }
    if (Right.Family.Read === "failed") Right.Family.Read = "pending";
    const [failure, rows] = yield* attempt(
      open(threadFamilyEffect({ EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId })),
      ServerError,
    );
    Right.Family = {
      Read: failure ? "failed" : "settled",
      Stale: false,
      Rows: failure ? (Right.Family?.Rows ?? null) : rows,
    };
  },
  { whileRunning: "restart" },
);

export const retryFamily = action(function* retryFamily(draft: IThreadSession): ActionGenerator {
  yield* handOff(loadFamily(draft));
});

/** The shell caught up, perhaps from a snapshot without the idle subagents it held. */
export const followFamily = action(function* followFamily(draft: IThreadSession): ActionGenerator {
  if (draft.Panels.Right.Family === null) return;
  draft.Panels.Right.Family.Stale = true;
  yield* readShown(draft);
});

export const openSubagents = action(function* openSubagents(
  draft: IThreadSession,
): ActionGenerator {
  const { Right } = draft.Panels;
  if (Right.Family?.Read === "failed") Right.Family.Stale = true;
  openSurface(Right, { Kind: "subagents" });
  yield* panelChanged(draft);
});

/** Follows what a tab's read found out: whether its path is a folder, which shows as one. */
export const followFileKind = action(function* followFileKind(
  draft: IThreadSession,
): ActionGenerator {
  yield* readShown(draft);
});

/** Tries again what couldn't be read while the server was out of reach. */
export const followReconnect = action(function* followReconnect(
  draft: IThreadSession,
): ActionGenerator {
  const diff = diffOf(draft.Panels.Right);
  // Git status reads a Git scope again by itself.
  if (diff?.Error !== undefined && !isGitScope(diff.Scope)) {
    delete diff.Error;
    diff.Stale = true;
  }
  for (const panel of pullRequestsOf(draft.Panels.Right)) {
    if (panel.Error !== undefined || panel.ActivityError !== undefined) panel.Stale = true;
  }
  yield* readShown(draft);
  yield* handOff(checkWorkspace(draft));
  if (draft.Details?.FileScripts === null) yield* handOff(readFileScripts(draft.Details));
  for (const panel of [draft.Panels.Right, draft.Panels.Dialog])
    if (panel.Tree !== null && shownTree(panel) !== null)
      yield* handOff(retryFailedFolders(panel.Tree));
});

/** The thread's project if it tracks folders. */
function* trackingProject(
  draft: IThreadSession,
): SelectorGenerator<{ Id: string; Root: string } | null> {
  const id = yield* projectId(draft);
  const project = id === null ? undefined : (yield* getData(draft, "Replica"))?.Shell.Projects[id];
  if (id === null || project === undefined || (project.trackedFolders?.length ?? 0) === 0)
    return null;
  return { Id: id, Root: project.workspaceRoot };
}

/** Reads which repositories the thread reaches, for a project that tracks folders. */
function* reachRepositories(draft: IThreadSession, again = false): ActionGenerator {
  const cwd = yield* select(searchRoot, draft);
  const project = yield* select(trackingProject, draft);
  if (cwd === null || project === null) {
    delete draft.Reached;
    return;
  }
  if (draft.Reached?.Cwd !== cwd) draft.Reached = { Cwd: cwd };
  else if (!again) return;
  yield* handOff(loadReached(draft, project.Id, cwd, cwd === project.Root ? null : cwd));
}

const loadReached = action(
  function* loadReached(
    draft: IThreadSession,
    project: string,
    cwd: string,
    worktreePath: string | null,
  ): OpenGenerator {
    const [failure, found] = yield* attempt(
      open(
        reachedRepositoriesEffect({
          EnvironmentId: draft.EnvironmentId,
          ProjectId: project,
          Cwd: cwd,
          WorktreePath: worktreePath,
        }),
      ),
      ServerError,
    );
    if (draft.Reached?.Cwd !== cwd) return;
    draft.Reached = {
      Cwd: cwd,
      ...(failure ? { Found: null, Error: failure.message } : { Found: found }),
    };
    yield* readShown(draft);
  },
  { whileRunning: "restart" },
);

function* threadAndProjectsLoaded(draft: IThreadSession): SelectorGenerator<boolean> {
  const replica = yield* getData(draft, "Replica");
  return (
    replica?.OpenThreads[draft.ThreadId]?.Thread != null &&
    Object.keys(replica.Shell.Projects).length > 0
  );
}

function* readDiff(draft: IThreadSession, panel: IDiffPanel): ActionGenerator {
  if (panel.Scope === "turn") {
    panel.Stale = false;
    if (panel.TurnCount === null) return;
    yield* handOff(
      loadDiff(panel, {
        Scope: "turn",
        EnvironmentId: draft.EnvironmentId,
        ThreadId: panel.ThreadId,
        ToTurnCount: panel.TurnCount,
      }),
    );
    return;
  }
  if (panel.Scope === "tool-call") {
    panel.Stale = false;
    if (panel.ToolCallId === undefined) return;
    yield* handOff(
      loadDiff(panel, {
        Scope: "tool-call",
        EnvironmentId: draft.EnvironmentId,
        ThreadId: panel.ThreadId,
        ItemId: panel.ToolCallId,
      }),
    );
    return;
  }
  // Until they're known, the thread's folder could stand in for the repository picked.
  if (draft.Reached !== undefined && draft.Reached.Found === undefined) return;
  const cwd = yield* select(diffGitCwd, draft);
  if (cwd === null) {
    // After a reload the thread can arrive before the projects, whose arrival reads this again.
    if (yield* select(threadAndProjectsLoaded, draft))
      panel.Error = "This thread's project isn't loaded yet.";
    return;
  }
  panel.Stale = false;
  yield* followDiffStatus(panel, draft.EnvironmentId, cwd, keptDiff(draft, panel, cwd));
}

/** What to show in a Git scope until its read lands: its last visit, or the change counts' read. */
function keptDiff(draft: IThreadSession, panel: IDiffPanel, cwd: string): IKeptDiff | null {
  const kept = draft.KeptDiffs?.[keptDiffKey(cwd, panel)];
  if (kept !== undefined) return kept;
  const details = draft.Details?.Cwd === cwd ? draft.Details : null;
  const compared = details?.Changes?.Compared;
  return panel.Scope === "branch" &&
    panel.ComparesWith === undefined &&
    compared?.IgnoreWhitespace === panel.IgnoreWhitespace
    ? {
        Diff: compared.Diff,
        Patches: {},
        ReadAt: details?.ChangesRead?.At ?? 0,
        Revision: details?.ChangesRead?.Revision ?? null,
      }
    : null;
}

const KEPT_DIFFS = 4;

function keepShownDiff(draft: IThreadSession, panel: IDiffPanel): void {
  const kept = keepDiff(panel);
  if (kept === null) return;
  const others = Object.entries(draft.KeptDiffs ?? {}).filter(([key]) => key !== kept.Key);
  draft.KeptDiffs = Object.fromEntries([
    ...others.slice(1 - KEPT_DIFFS),
    [kept.Key, kept.Kept] as const,
  ]);
}

/** Stock's repository picker for the Git scopes; null reads the thread's own folder. */
export const selectDiffGitRepository = action(function* selectDiffGitRepository(
  draft: IThreadSession,
  repositoryPath: string | null,
): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  if (panel === null || panel.GitRepository === repositoryPath) return;
  keepShownDiff(draft, panel);
  panel.GitRepository = repositoryPath;
  // Neither a commit nor a branch of the repository being left means anything in the next one.
  if (panel.Scope === "commit") panel.Scope = "branch";
  delete panel.Commit;
  delete panel.ComparesWith;
  panel.Collapsed = {};
  clearDiff(panel);
  yield* reloadDiff(draft);
  yield* storePanel(draft);
});

function clearDiff(panel: IDiffPanel): void {
  panel.Text = null;
  panel.Repositories = [];
  panel.Patches = {};
  delete panel.Files;
  delete panel.Incomplete;
  delete panel.HeadRef;
  delete panel.BaseRef;
  delete panel.MergeBase;
  delete panel.Truncated;
  delete panel.Error;
}

// Follows the workspaceMutationId refetch in apps/web/src/components/DiffPanel.tsx.
export const followWorkspace = action(function* followWorkspace(
  draft: IThreadSession,
): ActionGenerator {
  for (const panel of filePanels(draft)) {
    if (panel.Source.Kind !== "workspace") continue;
    panel.Revision += 1;
    // Stock rereads media through its revisioned URL, never as text.
    if (!previewsFromUrl(panel.Source.Path)) panel.Stale = true;
  }
  for (const { Tree } of [draft.Panels.Right, draft.Panels.Dialog])
    if (Tree !== null) Tree.Stale = true;
  for (const kept of Object.values(draft.KeptDiffs ?? {})) kept.ReadAt = 0;
  if (draft.Details !== null) draft.Details.ChangesRead = null;
  yield* readShown(draft);
  const panel = diffOf(draft.Panels.Right);
  if (panel === null) return;
  yield* followTurns(draft, panel);
  yield* storePanel(draft);
});

function* followTurns(draft: IThreadSession, panel: IDiffPanel): ActionGenerator {
  if (panel.Scope === "commit" || panel.Scope === "tool-call") return;
  if (panel.Scope !== "turn") {
    if (panel.Latest && (yield* select(latestThreadDiffTurn, draft)) !== null)
      yield* replaceDiff(draft, "latest-turn");
    else yield* reloadDiff(draft);
    return;
  }
  if (!panel.Latest) {
    yield* reconcileTurn(draft, panel);
    return;
  }
  const toTurnCount = yield* select(latestThreadDiffTurn, draft);
  if (toTurnCount === null || toTurnCount === panel.TurnCount) return;
  panel.TurnCount = toTurnCount;
  panel.File = null;
  panel.Repository = null;
  panel.Collapsed = {};
  clearDiff(panel);
  yield* reloadDiff(draft);
}

/** The pinned turn while it can be shown, else the latest one that can. Null if the thread isn't open. */
const turnToPin = (threadId: string, pinned: number) =>
  function* turnToPin(
    draft: IThreadSession,
  ): SelectorGenerator<{ TurnCount: number | null } | null> {
    const thread = (yield* getData(draft, "Replica"))?.OpenThreads[threadId];
    if (thread === undefined) return null;
    const turns = diffTurns(thread);
    const turn = turns.find(({ TurnCount }) => TurnCount === pinned) ?? turns[0];
    return { TurnCount: turn?.TurnCount ?? null };
  };

// Follows `reconcileTurnSelection` in apps/web/src/diffPanelStore.ts: a pinned turn that drops
// out, as a discard does, moves to the latest turn, or to the default scope when none is left.
function* reconcileTurn(draft: IThreadSession, panel: IDiffPanel): ActionGenerator {
  if (panel.TurnCount === null) return;
  const turn = yield* select(turnToPin(panel.ThreadId, panel.TurnCount), draft);
  if (turn === null || turn.TurnCount === panel.TurnCount) return;
  if (turn.TurnCount === null) {
    yield* replaceDiff(draft, yield* select(diffDefaultScope, draft));
    return;
  }
  panel.TurnCount = turn.TurnCount;
  panel.Collapsed = {};
  clearDiff(panel);
  yield* reloadDiff(draft);
}

/** The Refresh button, which reads every loaded patch again whether its file changed or not. */
export const refreshDiff = action(function* refreshDiff(draft: IThreadSession): ActionGenerator {
  for (const patch of Object.values(diffOf(draft.Panels.Right)?.Patches ?? {})) patch.Again = true;
  yield* reachRepositories(draft, true);
  yield* reloadDiff(draft);
});

export const selectDiffRepository = action(function* selectDiffRepository(
  draft: IThreadSession,
  key: string | null,
): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  if (panel === null) return;
  panel.Repository = key;
  panel.File = null;
  yield* storePanel(draft);
});

export const toggleDiffWhitespace = action(function* toggleDiffWhitespace(
  draft: IThreadSession,
): ActionGenerator {
  const { IgnoreWhitespace } = yield* select(diffSettings, draft);
  yield* publishToNearest(draft, "Diff/IgnoreWhitespace", { Ignore: !IgnoreWhitespace });
});

export const followWhitespace = action(function* followWhitespace(
  draft: IThreadSession,
): ActionGenerator {
  yield* handOff(followChanges(draft));
  yield* readShown(draft);
});

export const setDiffFilesCollapsed = action(function* setDiffFilesCollapsed(
  draft: IThreadSession,
  keys: string[],
  collapsed: boolean,
): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  if (panel === null) return;
  for (const key of keys) panel.Collapsed[key] = collapsed;
});

// Follows openFile and openAttachment in apps/web/src/rightPanelStore.ts.
/**
 * Opens a workspace path, or an absolute host one, in the Files preview at `line`. A folder opens
 * in the folder browser, and the workspace's own, ".", in the Files tab.
 */
export const openFile = action(function* openFile(
  draft: IThreadSession,
  requestedPath: string,
  line: number | null,
): ActionGenerator {
  yield* openFileAt(draft, requestedPath, line, {});
});

interface IShowFileOptions {
  /** Picked in the folder browser, which stays beside the file as it is. */
  FromTree?: boolean;
  /** Opens a tab that the next file opened this way replaces. */
  Preview?: boolean;
  Trail?: string | null;
  /** The panel, unless given. The workspace's own folder always opens there. */
  Place?: IFilesPlace;
}

/** Every file the thread holds open. */
export const filePanels = ({ Panels }: IThreadSession): IFilePanel[] =>
  [...Panels.Right.Surfaces, ...Panels.Dialog.Surfaces].flatMap((surface) =>
    surface.Kind === "file" ? [surface.Panel] : [],
  );

export function* openFileAt(
  draft: IThreadSession,
  requestedPath: string,
  line: number | null,
  options: IShowFileOptions,
): ActionGenerator {
  const cwd = yield* select(searchRoot, draft);
  if (cwd === null) return;
  const path = previewPath(panelFilePath(requestedPath), cwd);
  if (path === null) {
    openSurface(draft.Panels.Right, { Kind: "files", Cwd: cwd, Trail: null });
    yield* panelChanged(draft);
    return;
  }
  const revealLine = line !== null && Number.isInteger(line) && line > 0 ? line : null;
  const source = { Kind: "workspace", Path: path, Cwd: cwd } as const;
  if (options.Place === "Dialog")
    yield* showInDialog(draft, source, revealLine, options.FromTree === true);
  else yield* showFile(draft, source, revealLine, options);
}

// Follows openFileLinkFromChat in apps/web/src/components/files/FilePreviewDialog.tsx.
function* showInDialog(
  draft: IThreadSession,
  source: IFileSource,
  revealLine: number | null,
  fromTree: boolean,
): ActionGenerator {
  if (!draft.Panels.Dialog.Open) draft.Panels.Dialog = getDefaultRightPanel();
  const { Dialog } = draft.Panels;
  const id = fileSurfaceId(source);
  const held = surfaceOf(Dialog, id);
  if (held?.Kind === "file") {
    held.Panel.RevealLine = revealLine;
    held.Panel.RevealId += 1;
  } else
    Dialog.Surfaces = [{ Kind: "file", Panel: yield* newFile(draft, source, revealLine, null) }];
  bringForward(Dialog, id);
  if (fromTree) keepTreePlace(Dialog);
  draft.Offers.Choice += 1;
  yield* readShown(draft);
}

export const closeFileDialog = action(function* closeFileDialog(
  draft: IThreadSession,
): ActionGenerator {
  draft.Panels.Dialog.Open = false;
  draft.Offers.Choice += 1;
});

export const openAttachment = action(function* openAttachment(
  draft: IThreadSession,
  source: IFileSource,
): ActionGenerator {
  yield* showFile(draft, source, null, {});
});

function* showFile(
  draft: IThreadSession,
  source: IFileSource,
  revealLine: number | null,
  { FromTree = false, Preview = false, Trail = null }: IShowFileOptions,
): ActionGenerator {
  const { Right } = draft.Panels;
  if (FromTree || surfaceOf(Right, FILES_SURFACE) !== null) Right.Explorer = true;
  removeSurfaces(Right, [FILES_SURFACE]);
  const id = fileSurfaceId(source);
  const held = surfaceOf(Right, id);
  const cwdOf = (from: IFileSource) => (from.Kind === "workspace" ? from.Cwd : null);
  const preview = Preview && (held?.Kind !== "file" || held.Panel.Preview);
  if (held?.Kind === "file" && cwdOf(held.Panel.Source) === cwdOf(source)) {
    held.Panel.RevealLine = revealLine;
    held.Panel.RevealId += 1;
    held.Panel.Preview = preview;
    bringForward(Right, id);
  } else {
    const opened: ISurface = {
      Kind: "file",
      Panel: yield* newFile(draft, source, revealLine, Trail, preview),
    };
    const at = preview && held === null ? Right.Surfaces.findIndex(isPreviewTab) : -1;
    if (at === -1) openSurface(Right, opened);
    else {
      Right.Surfaces[at] = opened;
      bringForward(Right, id);
    }
  }
  if (FromTree) keepTreePlace(Right);
  yield* panelChanged(draft);
}

export function* newFile(
  draft: IThreadSession,
  source: IFileSource,
  revealLine: number | null,
  trail: string | null,
  preview = false,
): ActionGenerator<IFilePanel> {
  return yield* entity<IFilePanel>({
    EnvironmentId: draft.EnvironmentId,
    ThreadId: draft.ThreadId,
    Source: source,
    Trail: trail,
    Preview: preview,
    RevealLine: revealLine,
    RevealId: 1,
    Read: null,
    Revision: 0,
    Saves: 0,
    Stale: true,
    Note: null,
    LostNotes: [],
  });
}

// Follows keepFile in apps/web/src/rightPanelStore.ts.
/** Keeps a preview tab, so the next file picked in the folder browser opens beside it. */
export const keepFile = action(function* keepFile(
  draft: IThreadSession,
  id: string,
): ActionGenerator {
  const held = surfaceOf(draft.Panels.Right, id);
  if (held?.Kind !== "file" || !held.Panel.Preview) return;
  held.Panel.Preview = false;
  yield* storePanel(draft);
});

// Follows settleFileReveal in apps/web/src/rightPanelStore.ts.
/** Rendering chosen over a link's line drops the line, so a remount keeps the file rendered. */
export const settleFileReveal = action(function* settleFileReveal(
  draft: IThreadSession,
  revealId: number,
): ActionGenerator {
  const file = fileOf(draft.Panels.Right);
  if (file === null || file.RevealLine === null || file.RevealId !== revealId) return;
  file.RevealLine = null;
  yield* storePanel(draft);
});

export function* detailsOpen(draft: IThreadSession): SelectorGenerator<boolean> {
  const selection = yield* getData(draft, "Selection");
  return selection?.Preferences.DetailsOpen ?? true;
}

const detailsShown = ({ Fits, Popover }: IDetailsPanel, open: boolean) => (Fits && open) || Popover;

function* refreshWhenShown(
  draft: IThreadSession,
  wasShown: boolean,
  open: boolean,
): ActionGenerator {
  if (!wasShown && detailsShown(draft.Panels.Details, open) && draft.Details !== null) {
    yield* handOff(refreshStatus(draft.Details));
    yield* handOff(loadChanges(draft.Details));
  }
}

/** Reads the details card's change counts again, unless it's closed: opening it reads them. */
export const followChanges = action(function* followChanges(
  draft: IThreadSession,
): ActionGenerator {
  const open = yield* select(detailsOpen, draft);
  if (draft.Details !== null && detailsShown(draft.Panels.Details, open))
    yield* handOff(loadChanges(draft.Details));
});

/** Pinning is this device's choice for every thread, so it goes up to the environment. */
export const toggleDetails = action(function* toggleDetails(
  draft: IThreadSession,
): ActionGenerator {
  const details = draft.Panels.Details;
  let open = yield* select(detailsOpen, draft);
  const wasShown = detailsShown(details, open);
  if (details.Fits) {
    open = !open;
    yield* publishToNearest(draft, "Details/Pinned", { Open: open });
  } else details.Popover = !details.Popover;
  yield* refreshWhenShown(draft, wasShown, open);
});

export const closeDetailsPopover = action(function* closeDetailsPopover(
  draft: IThreadSession,
): ActionGenerator {
  draft.Panels.Details.Popover = false;
});

export const fitDetails = action(function* fitDetails(
  draft: IThreadSession,
  fits: boolean,
): ActionGenerator {
  const open = yield* select(detailsOpen, draft);
  const wasShown = detailsShown(draft.Panels.Details, open);
  draft.Panels.Details.Fits = fits;
  yield* refreshWhenShown(draft, wasShown, open);
});

// Stock's file tabs hold only a path, which its panel reads in the thread's folder of the moment.
function* moveFiles(draft: IThreadSession): ActionGenerator {
  const cwd = yield* select(searchRoot, draft);
  if (cwd === null) return;
  let moved = false;
  for (const Panel of filePanels(draft)) {
    if (Panel.Source.Kind !== "workspace" || Panel.Source.Cwd === cwd) continue;
    Panel.Source = { Kind: "workspace", Path: Panel.Source.Path, Cwd: cwd };
    Panel.Read = null;
    Panel.Stale = true;
    moved = true;
  }
  if (moved) yield* storePanel(draft);
}

function* moveDiff(draft: IThreadSession): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  if (panel?.Status === undefined) return;
  const cwd = yield* select(diffGitCwd, draft);
  if (cwd === null || cwd === panel.Status.Cwd) return;
  clearDiff(panel);
  panel.Stale = true;
}

export const followCheckout = action(function* followCheckout(
  draft: IThreadSession,
): ActionGenerator {
  yield* moveFiles(draft);
  yield* moveDiff(draft);
  yield* readShown(draft);
  const cwd = (yield* select(threadVisible, draft))
    ? ((yield* select(checkout, draft))?.Cwd ?? null)
    : null;
  if (cwd === (draft.Details?.Cwd ?? null)) return;
  delete draft.ScriptError;
  draft.Details =
    cwd === null
      ? null
      : yield* entity<IThreadDetails>(
          getDefaultThreadDetails(draft.EnvironmentId, draft.ThreadId, cwd),
        );
  if (draft.Workspace !== null) draft.Workspace.Head = null;
  if (draft.Details !== null) yield* handOff(openDetails(draft.Details));
  if (draft.Details !== null && draft.Workspace !== null) yield* handOff(settleWorkspace(draft));
  yield* publishToNearest(draft, "Git/StatusFollowed");
});

function rememberedSurface(
  surface: Exclude<ISurface, ITerminalSurface | { Kind: "browser" }>,
): IReopenableSurface;
function rememberedSurface(surface: ISurface): IRememberedSurface;
function rememberedSurface(surface: ISurface): IRememberedSurface {
  switch (surface.Kind) {
    case "browser":
      return { Kind: "browser", TabId: surface.TabId };
    case "device": {
      const { Target, Title } = surface;
      return { Kind: "device", Target: Target === null ? null : { ...Target }, Title };
    }
    case "terminal": {
      const { Id, Panel } = surface;
      return { Kind: "terminal", Id, Layout: Panel.Layout, Launches: launchesOf(Panel) };
    }
    case "subagents":
      return { Kind: "subagents" };
    case "thread":
      return { Kind: "thread", ThreadId: surface.ThreadId };
    case "file": {
      const { Source, RevealLine, Trail, Preview } = surface.Panel;
      return {
        Kind: "file",
        Source,
        RevealLine,
        ...(Trail === null ? {} : { Trail }),
        ...(Preview ? { Preview } : {}),
      };
    }
    case "files":
      return { Kind: "files", Cwd: surface.Cwd, Trail: surface.Trail };
    case "pullRequest": {
      const { Reference, Url, FromList, Tab } = surface.Panel;
      return { Kind: "pullRequest", Reference: { ...Reference }, Url, FromList, Tab };
    }
    case "pullRequests":
      return { Kind: "pullRequests" };
    case "issue": {
      const { Reference, Url, DisplayKey } = surface.Panel;
      return { Kind: "issue", Reference: { ...Reference }, Url, DisplayKey };
    }
    case "diff": {
      const { ThreadId, Scope, TurnCount, Latest, File, Repository, GitRepository } = surface.Panel;
      const { Commit, ComparesWith, ToolCallId } = surface.Panel;
      return {
        Kind: "diff",
        ThreadId,
        Scope,
        TurnCount,
        Latest,
        File,
        Repository,
        GitRepository,
        ...(Commit === undefined ? {} : { Commit: { ...Commit } }),
        ...(ComparesWith === undefined ? {} : { ComparesWith }),
        ...(ToolCallId === undefined ? {} : { ToolCallId }),
      };
    }
  }
}

function* storePanel(draft: IThreadSession): ActionGenerator {
  const { Open, Maximized, Width, FrontId, Surfaces, Explorer } = draft.Panels.Right;
  const { ClosedDevices } = draft.Panels.Right;
  const offered = Object.keys(draft.Offers.Offered).length > 0;
  yield* rememberPanelEffect({
    ThreadId: draft.ThreadId,
    Panel:
      Open || Width !== null || Surfaces.length > 0 || offered || ClosedDevices.length > 0
        ? {
            Open,
            Maximized,
            Width,
            FrontId,
            Surfaces: Surfaces.map(rememberedSurface),
            ...(Explorer ? { Explorer } : {}),
            ...(offered ? { Offered: { ...draft.Offers.Offered } } : {}),
            ...(ClosedDevices.length > 0 ? { ClosedDevices: [...ClosedDevices] } : {}),
          }
        : null,
  });
}

function* restoredSurface(
  draft: IThreadSession,
  surface: IRememberedSurface,
): ActionGenerator<ISurface> {
  if (
    surface.Kind === "thread" ||
    surface.Kind === "files" ||
    surface.Kind === "browser" ||
    surface.Kind === "device" ||
    surface.Kind === "pullRequests" ||
    surface.Kind === "subagents"
  )
    return surface;
  if (surface.Kind === "file") {
    const { Source, RevealLine, Trail, Preview } = surface;
    const panel = yield* newFile(draft, Source, RevealLine, Trail ?? null, Preview === true);
    return { Kind: "file", Panel: panel };
  }
  if (surface.Kind === "pullRequest") {
    const { Reference, Url, FromList, Tab } = surface;
    const panel = getDefaultPullRequestPanel(draft.EnvironmentId, Reference, Url, FromList, Tab);
    return { Kind: "pullRequest", Panel: yield* entity<IPullRequestPanel>(panel) };
  }
  if (surface.Kind === "issue") {
    const { Reference, Url, DisplayKey } = surface;
    const panel = getDefaultIssuePanel(draft.EnvironmentId, Reference, Url, DisplayKey);
    return { Kind: "issue", Panel: yield* entity<IIssuePanel>(panel) };
  }
  if (surface.Kind === "terminal") {
    const { Id, Layout, Launches } = surface;
    return { Kind: "terminal", Id, Panel: yield* terminalTab(draft, Layout, Launches) };
  }
  const { Kind: _kind, ...kept } = surface;
  const panel = yield* entity<IDiffPanel>({
    ...kept,
    ...(kept.Commit === undefined ? {} : { Commit: { ...kept.Commit } }),
    IgnoreWhitespace: (yield* select(diffSettings, draft)).IgnoreWhitespace,
    Collapsed: {},
    Text: null,
    Repositories: [],
    Patches: {},
    ReadAt: 0,
    Stale: true,
  });
  return { Kind: "diff", Panel: panel };
}

// Follows reopenClosedView in apps/web/src/reopenClosedView.ts.
/** Brings a closed tab back in front, in the workspace the thread has now. */
export function* reopenSurface(draft: IThreadSession, closed: IReopenableSurface): ActionGenerator {
  if (closed.Kind === "browser") {
    yield* handOff(openBrowserTab(draft, closed.Page));
    return;
  }
  const cwd = yield* select(searchRoot, draft);
  if (closed.Kind === "file") {
    const { Source, RevealLine, Trail } = closed;
    const source =
      Source.Kind === "workspace" && cwd !== null ? { ...Source, Cwd: cwd } : { ...Source };
    yield* showFile(draft, source, RevealLine, { Trail: Trail ?? null });
    return;
  }
  const { Right } = draft.Panels;
  const surface = yield* restoredSurface(
    draft,
    closed.Kind === "files" ? { ...closed, Cwd: cwd ?? closed.Cwd } : { ...closed },
  );
  if (surfaceOf(Right, surfaceId(surface)) === null) openSurface(Right, surface);
  else bringForward(Right, surfaceId(surface));
  yield* panelChanged(draft);
}

function* restorePanel(draft: IThreadSession): ActionGenerator {
  const held = yield* rememberedPanelEffect({ ThreadId: draft.ThreadId });
  if (held === null) return;
  const { Right } = draft.Panels;
  for (const surface of held.Surfaces) Right.Surfaces.push(yield* restoredSurface(draft, surface));
  const front = surfaceOf(Right, held.FrontId) ?? Right.Surfaces[0];
  Right.FrontId = front === undefined ? null : surfaceId(front);
  Right.Open = held.Open;
  Right.Maximized = held.Maximized;
  Right.Width = held.Width;
  Right.Explorer = held.Explorer === true;
  Right.ClosedDevices = [...(held.ClosedDevices ?? [])];
  draft.Offers.Offered = { ...held.Offered };
}

/** Stores the panel and reads its tab on screen. The caller then runs `followLive`. */
export function* settlePanel(draft: IThreadSession): ActionGenerator {
  yield* storePanel(draft);
  yield* readShown(draft);
}

/** For a change the person made, which the panel then won't open another tab over by itself. */
export function* panelChanged(draft: IThreadSession): ActionGenerator {
  draft.Offers.Choice += 1;
  // What opens in the panel would land behind the dialog.
  if (draft.Panels.Right.Open) draft.Panels.Dialog.Open = false;
  yield* panelFollowed(draft);
}

/** For a change nobody chose. */
export function* panelFollowed(draft: IThreadSession): ActionGenerator {
  const shown = shownSurface(draft.Panels.Right);
  if (floatIdOf(shown) === draft.Browser.Float?.Id) draft.Browser.Float = null;
  const { Device } = draft;
  if (Device !== undefined && surfaceOf(draft.Panels.Right, Device.SurfaceId) === null)
    Device.TabClosed = true;
  yield* settlePanel(draft);
  yield* publishToNearest(draft, "Side/Placed");
}

/** What to remember of the tabs once they're closed, the one in front last. */
function* closableTabs(draft: IThreadSession): SelectorGenerator<IClosedTab[]> {
  const { Surfaces, FrontId } = draft.Panels.Right;
  const isFront = (held: ISurface) => surfaceId(held) === FrontId;
  const frontLast = [...Surfaces.filter((held) => !isFront(held)), ...Surfaces.filter(isFront)];
  return frontLast.flatMap((held) => {
    if (held.Kind === "terminal") return [];
    const place = { ThreadId: draft.ThreadId, SurfaceId: surfaceId(held) };
    if (held.Kind !== "browser") return [{ ...place, Surface: rememberedSurface(held) }];
    const tab = draft.Browser.Tabs[held.TabId];
    if (tab === undefined) return [];
    return [{ ...place, Surface: { Kind: "browser", TabId: held.TabId, Page: pageOf(tab) } }];
  });
}

// Follows addBrowserSurface in apps/web/src/components/preview/addBrowserSurface.ts.
/** Opens a browser tab in front, right after the tab `sourceId` names when it's a copy of that one. */
export const openBrowserTab = action(function* openBrowserTab(
  draft: IThreadSession,
  page: IBrowserPage = {},
  sourceId: string | null = null,
): OpenGenerator {
  yield* openPage(draft, page, "Unable to open browser", sourceId);
});

/** Opens an address the person picked, which joins the project's recent pages. Says whether it did. */
function* openPicked(
  draft: IThreadSession,
  url: string,
  failure: string | null,
): OpenGenerator<boolean> {
  const tabId = yield* openPage(draft, { Url: url }, failure);
  if (tabId !== null) yield* handOff(recordVisit(draft.Browser, tabId, url));
  return tabId !== null;
}

// Follows openDiscoveredPort in apps/web/src/components/preview/openDiscoveredPort.ts.
export const openServerInBrowserTab = action(function* openServerInBrowserTab(
  draft: IThreadSession,
  url: string,
): OpenGenerator {
  yield* openPicked(draft, url, "Unable to open preview");
});

// Follows openExternalLinkInPreview in apps/web/src/components/ChatMarkdown.tsx.
export const openLinkInBrowserTab = action(function* openLinkInBrowserTab(
  draft: IThreadSession,
  url: string,
): OpenGenerator {
  yield* openPicked(draft, url, "Unable to open link in browser");
});

// Follows useOpenLink in apps/web/src/browser/useOpenLink.ts.
/** Opens a clicked link, and says whether it did, for the caller to open it elsewhere if not. */
export const followLinkInBrowserTab = action(function* followLinkInBrowserTab(
  draft: IThreadSession,
  url: string,
): OpenGenerator<boolean> {
  return yield* openPicked(draft, url, null);
});

// Follows openFileInPreview in apps/web/src/browser/openFileInPreview.ts.
/** Opens a file at an address signed for it. `origin` is this page's. */
export const openFileInBrowserTab = action(function* openFileInBrowserTab(
  draft: IThreadSession,
  file: IBrowserFile,
  origin: string,
): OpenGenerator {
  const inside = mediaFileReference(file.Path, file.Cwd).relativePath !== undefined;
  const failureTitle = "Unable to open file in browser";
  const resource: AssetResource = {
    _tag: inside ? "workspace-file" : "media-file",
    threadId: ThreadId.make(file.ThreadId),
    path: file.Path,
  };
  const folder = (yield* select(unsent, draft)) ? file.Cwd : undefined;
  const [failure, asset] = yield* attempt(
    open(
      assetUrlEffect({
        EnvironmentId: draft.EnvironmentId,
        Resource: folder === undefined ? resource : draftFileResource(resource, folder),
      }),
    ),
    ServerError,
  );
  if (failure) yield* toastFailure(failureTitle, failure);
  else yield* openPage(draft, { Url: new URL(asset.Url, origin).toString() }, failureTitle);
});

export interface IBrowserFile {
  /** The thread that named the file, whose workspace it's read from. */
  ThreadId: string;
  Path: string;
  Cwd: string | undefined;
}

/**
 * Opens a page in a new tab, beside `sourceId`'s, and gives the tab's id unless the server refused.
 * A null `failureTitle` shows no toast.
 */
function* openPage(
  draft: IThreadSession,
  page: IBrowserPage,
  failureTitle: string | null,
  sourceId: string | null = null,
): OpenGenerator<string | null> {
  const defaults = yield* select(browserDefaults, draft.Browser);
  const [failure, tab] = yield* attempt(
    open(
      openBrowserTabEffect({
        EnvironmentId: draft.EnvironmentId,
        ThreadId: draft.ThreadId,
        Tab: {
          ...(page.Url === undefined ? {} : { url: page.Url }),
          viewport: page.Viewport ?? defaults.Viewport,
          profileId: page.ProfileId ?? defaults.ProfileId,
          zoomFactor: page.ZoomFactor ?? defaults.ZoomFactor,
          colorScheme: page.ColorScheme ?? defaults.ColorScheme,
        },
      }),
    ),
    ServerError,
  );
  if (failure) {
    if (failureTitle !== null) yield* toastFailure(failureTitle, failure);
    return null;
  }
  holdTab(draft.Browser, tab);
  const { Right } = draft.Panels;
  const id = browserSurfaceId(tab.tabId);
  openSurface(Right, { Kind: "browser", TabId: tab.tabId });
  if (sourceId !== null) {
    const others = Right.Surfaces.filter((held) => surfaceId(held) !== id);
    const source = others.findIndex((held) => surfaceId(held) === browserSurfaceId(sourceId));
    if (source !== -1)
      Right.Surfaces = others.toSpliced(source + 1, 0, { Kind: "browser", TabId: tab.tabId });
  }
  yield* panelChanged(draft);
  return tab.tabId;
}

/** Brings a tab the page on screen opened to the front, which the server may not have listed yet. */
export const showBrowserTab = action(function* showBrowserTab(
  draft: IThreadSession,
  tabId: string,
): ActionGenerator {
  openSurface(draft.Panels.Right, { Kind: "browser", TabId: tabId });
  yield* panelChanged(draft);
});

/** Moves a tab from the panel, which hides, to a small player over the chat. */
export const floatBrowserTab = action(function* floatBrowserTab(
  draft: IThreadSession,
  tabId: string,
): ActionGenerator {
  yield* handOff(floatTab(draft.Browser, tabId));
  yield* handOff(hideRightPanel(draft));
});

/** Moves a device from the panel, which hides, to a small player over the chat. */
export const floatDeviceTab = action(function* floatDeviceTab(
  draft: IThreadSession,
  target: IDeviceTarget,
): ActionGenerator {
  floatDevice(draft, target);
  yield* handOff(hideRightPanel(draft));
});

export const floatDevice = (draft: IThreadSession, target: IDeviceTarget): void =>
  changeFloat(draft.Browser, deviceSurfaceId(target), target);

/** The `Float.Id` a tab of the panel would float under, or null for one that can't. */
function floatIdOf(surface: ISurface | null): string | null {
  if (surface?.Kind === "browser") return surface.TabId;
  return surface?.Kind === "device" && surface.Target !== null ? surfaceId(surface) : null;
}

export function* autoFloats(draft: IThreadSession): SelectorGenerator<boolean> {
  const settings = (yield* getData(draft, "Selection"))?.ClientSettings;
  return settings?.browserAutoShowFloatingPreview ?? DEFAULT_BROWSER_AUTO_SHOW_FLOATING_PREVIEW;
}

// Follows revealServerTabs in apps/web/src/components/preview/agentOpenedPreviews.ts.
/** Floats a tab an agent shows, or brings it forward in the panel if the agent insists. */
function* revealTab(draft: IThreadSession, { TabId, Force }: IRevealedTab): ActionGenerator {
  if (!Force && !(yield* select(autoFloats, draft))) return;
  const { Right } = draft.Panels;
  const held = surfaceOf(Right, browserSurfaceId(TabId)) !== null;
  if (held && Force) {
    openSurface(Right, { Kind: "browser", TabId });
    yield* panelFollowed(draft);
  } else if (!held || !Right.Open) yield* handOff(floatTab(draft.Browser, TabId));
}

/** Follows the tabs the server has, and shows those an agent asked to. */
export const followBrowserTabs = action(function* followBrowserTabs(
  draft: IThreadSession,
  openers: Record<string, string>,
  revealed: IRevealedTab[],
): ActionGenerator {
  if (!draft.Browser.Listed) return;
  // First, so a new tab isn't in the panel yet.
  for (const tab of revealed) yield* revealTab(draft, tab);
  const tabIds = panelTabs(draft.Browser).map((tab) => tab.tabId);
  if (matchBrowserTabs(draft.Panels.Right, tabIds, openers)) yield* panelFollowed(draft);
});

// Follows togglePreviewPanel in apps/web/src/components/chat/useRightPanelActions.ts.
export const toggleBrowser = action(function* toggleBrowser(
  draft: IThreadSession,
): ActionGenerator {
  const { Right } = draft.Panels;
  if (shownSurface(Right)?.Kind === "browser") {
    yield* handOff(hideRightPanel(draft));
    return;
  }
  const tabs = browserTabsOf(Right);
  const last = tabs.find((tabId) => tabId === draft.Browser.ActiveTabId) ?? tabs.at(-1);
  if (last !== undefined) yield* handOff(showSurface(draft, browserSurfaceId(last)));
  else yield* handOff(openBrowserTab(draft));
});

export const openTerminalTab = action(function* openTerminalTab(
  draft: IThreadSession,
): ActionGenerator {
  const surface = yield* newTerminalTab(draft);
  if (surface === null) return;
  openSurface(draft.Panels.Right, surface);
  yield* panelChanged(draft);
  yield* focusTerminalTab(draft);
});

/** Moves the keyboard to the terminal tab on screen, if the panel shows one. */
function* focusTerminalTab(draft: IThreadSession): ActionGenerator {
  const terminal = terminalOf(draft.Panels.Right);
  if (terminal !== null) yield* handOff(settleTerminalTab(terminal, true));
}

/** Follows what a terminal tab's shells did, and takes the tab out with its last one. */
export const followTerminalTab = action(function* followTerminalTab(
  draft: IThreadSession,
  closedHere: boolean,
): ActionGenerator {
  const { Right } = draft.Panels;
  const front = Right.FrontId;
  const empty = terminalTabsOf(Right).filter((tab) => tab.Panel.Layout.TerminalIds.length === 0);
  if (empty.length === 0) {
    yield* storePanel(draft);
    return;
  }
  removeSurfaces(Right, empty.map(surfaceId));
  yield* closedHere ? panelChanged(draft) : panelFollowed(draft);
  if (closedHere && Right.FrontId !== front && !(yield* typingElsewhereEffect()))
    yield* focusTerminalTab(draft);
});

// Follows cycleThreadTerminal in apps/web/src/lib/cycleThreadTerminal.ts.
/** Moves to the shell before or after the active one, across all the panel's terminal tabs. */
export const cycleTerminalTab = action(function* cycleTerminalTab(
  draft: IThreadSession,
  direction: "previous" | "next",
): ActionGenerator {
  const { Right } = draft.Panels;
  const activeId = terminalOf(Right)?.Layout.ActiveTerminalId;
  const shells = terminalTabsOf(Right).flatMap((tab) =>
    tab.Panel.Layout.TerminalIds.map((TerminalId) => ({ Tab: tab, TerminalId })),
  );
  const index = shells.findIndex((shell) => shell.TerminalId === activeId);
  if (index === -1) return;
  const next = shells[(index + (direction === "next" ? 1 : -1) + shells.length) % shells.length]!;
  bringForward(Right, surfaceId(next.Tab));
  yield* handOff(activateShell(next.Tab.Panel, next.TerminalId, false));
  yield* panelChanged(draft);
  yield* focusTerminalTab(draft);
});

/**
 * Only for the person's own close: the environment then deletes a side chat that holds nothing, and
 * a terminal's tab goes with the last of its shells. Whatever else takes a tab out calls
 * `removeSurfaces`.
 */
export const closeSurfaces = action(function* closeSurfaces(
  draft: IThreadSession,
  ids: string[],
): ActionGenerator {
  const { Right } = draft.Panels;
  const threadIds = Right.Surfaces.flatMap((held) =>
    held.Kind === "thread" && ids.includes(surfaceId(held)) ? [held.ThreadId] : [],
  );
  const tabs = yield* select(closableTabs, draft);
  const closed = tabs.filter((tab) => ids.includes(tab.SurfaceId));
  const terminals = terminalTabsOf(Right).filter((tab) => ids.includes(surfaceId(tab)));
  const kept = terminals.map(surfaceId);
  const browserTabs = browserTabsOf(Right).filter((tabId) => ids.includes(browserSurfaceId(tabId)));
  const front = Right.FrontId;
  for (const held of Right.Surfaces) {
    const id = surfaceId(held);
    if (held.Kind !== "device" || held.Target === null || !ids.includes(id)) continue;
    if (!Right.ClosedDevices.includes(id)) Right.ClosedDevices.push(id);
  }
  removeSurfaces(
    Right,
    ids.filter((id) => !kept.includes(id)),
  );
  yield* panelChanged(draft);
  if (Right.FrontId !== front) yield* focusTerminalTab(draft);
  for (const { Panel } of terminals)
    for (const shell of Object.values(Panel.Shells)) yield* handOff(endShell(shell));
  for (const tabId of browserTabs) yield* handOff(closeBrowserTab(draft.Browser, tabId));
  yield* publishToNearest(draft, "Panel/TabsClosed", { Tabs: closed });
  for (const threadId of threadIds)
    yield* publishToNearest(draft, "Side/Closed", { ThreadId: threadId });
});

export const showSurface = action(function* showSurface(
  draft: IThreadSession,
  id: string,
): ActionGenerator {
  if (surfaceOf(draft.Panels.Right, id) === null) return;
  bringForward(draft.Panels.Right, id);
  yield* panelChanged(draft);
  yield* focusTerminalTab(draft);
});

/** Moves tabs together to the place of the one they were dropped on, and keeps a preview tab among them. */
export const moveSurfaces = action(function* moveSurfaces(
  draft: IThreadSession,
  ids: string[],
  targetId: string,
): ActionGenerator {
  const { Right } = draft.Panels;
  const order = movedOrder(Right.Surfaces.map(surfaceId), ids, targetId);
  if (order === null) return;
  Right.Surfaces = order.map((id) => surfaceOf(Right, id)!);
  for (const surface of Right.Surfaces)
    if (surface.Kind === "file" && ids.includes(surfaceId(surface))) surface.Panel.Preview = false;
  yield* storePanel(draft);
});

/** Whether closing the thread's view would lose something the person hasn't sent. */
export function* holdsUnsent(draft: IThreadSession): SelectorGenerator<boolean> {
  return (
    /\S/.test(draft.Draft) ||
    draft.ReplyTo !== undefined ||
    draft.Attachments.length > 0 ||
    draft.QuestionFiles.length > 0 ||
    draft.QueuedFiles.length > 0 ||
    draft.UnansweredSend !== undefined ||
    (yield* heldSend(draft))
  );
}

export const toggleRightPanel = action(function* toggleRightPanel(
  draft: IThreadSession,
): ActionGenerator {
  const { Right } = draft.Panels;
  if (Right.Open) {
    yield* handOff(hideRightPanel(draft));
    return;
  }
  Right.Open = true;
  yield* panelChanged(draft);
  yield* focusTerminalTab(draft);
});

// Follows closeRightPanel in apps/web/src/lib/closeRightPanel.ts.
/**
 * Hides the panel. A page or a device on screen in it floats over the chat instead, unless that's
 * switched off.
 */
export const hideRightPanel = action(function* hideRightPanel(
  draft: IThreadSession,
): ActionGenerator {
  const { Right } = draft.Panels;
  const shown = shownSurface(Right);
  const tab = shown?.Kind === "browser" ? draft.Browser.Tabs[shown.TabId] : undefined;
  const device = shown?.Kind === "device" ? shown.Target : null;
  if (yield* select(autoFloats, draft)) {
    if (tab !== undefined && tab.navStatus._tag !== "Idle")
      yield* handOff(floatTab(draft.Browser, tab.tabId));
    if (device !== null) floatDevice(draft, device);
  }
  hidePanel(Right);
  yield* panelChanged(draft);
});

/** A hidden panel opens maximized. */
export const toggleMaximized = action(function* toggleMaximized(
  draft: IThreadSession,
): ActionGenerator {
  const { Right } = draft.Panels;
  Right.Maximized = !(Right.Open && Right.Maximized);
  Right.Open = true;
  yield* panelChanged(draft);
});

/** Gives the thread its room back, for something that opens under a maximized panel. */
export const restoreSize = action(function* restoreSize(draft: IThreadSession): ActionGenerator {
  if (!draft.Panels.Right.Maximized) return;
  draft.Panels.Right.Maximized = false;
  yield* storePanel(draft);
});

export const resizeRightPanel = action(function* resizeRightPanel(
  draft: IThreadSession,
  width: number,
): ActionGenerator {
  draft.Panels.Right.Width = width;
  yield* storePanel(draft);
});

export const runScript = action(function* runScript(
  draft: IThreadSession,
  script: ProjectScript,
): OpenGenerator {
  const held = yield* select(checkout, draft);
  if (held === null) return;
  delete draft.ScriptError;
  yield* publishToNearest(draft, "Script/Run", { ProjectId: held.ProjectId, ScriptId: script.id });
  const refused = yield* runInTerminal(
    draft.Terminal,
    script.command,
    script.stopOnSettle === true,
  );
  if (refused !== null) draft.ScriptError = refused;
  else if (script.autoOpenPreview && script.previewUrl && (yield* select(hasBrowser, draft)))
    yield* openPage(draft, { Url: script.previewUrl }, "Could not open preview");
});

/**
 * The thread whose terminal runs a command from this one's replies: the main one, which a side chat
 * or subagent shares only when it works in the same checkout.
 */
export function* commandHost(draft: IThreadSession): SelectorGenerator<IThreadSession | null> {
  const hostId = yield* visibleThreadId(draft);
  if (hostId === null) return null;
  const host = (yield* getData(draft, "Selection"))?.ThreadSessions[hostId];
  if (host === undefined) return null;
  const own = yield* checkout(draft);
  return own !== null && own.Cwd === (yield* checkout(host))?.Cwd ? host : null;
}

/** Runs a command from a reply. Answers why it couldn't, or null. */
export const runReplyCommand = action(function* runReplyCommand(
  draft: IThreadSession,
  command: string,
): OpenGenerator<string | null> {
  const host = yield* select(commandHost, draft);
  if (host === null) return "This thread's terminal isn't open here.";
  yield* restoreSize(host);
  return yield* runInTerminal(host.Terminal, command, false, true);
});

export function* diffLoading(draft: IThreadSession): SelectorGenerator<boolean> {
  const panel = diffOf(draft.Panels.Right);
  return panel !== null && panel.Text === null && (yield* inFlight(loadDiff, panel));
}

export default createProvider<IThreadSession>("ThreadSession");
