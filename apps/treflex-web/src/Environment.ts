import {
  AuthPreviewOperateScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  EnvironmentId,
  type ProjectScript,
  type ResolvedKeybindingsConfig,
  sessionGrantsScope,
  ThreadId,
} from "@t3tools/contracts";
import type { IndirectUploadRoute } from "@t3tools/client-runtime/connection";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import {
  findProjectByPath,
  inferProjectTitleFromPath,
} from "@t3tools/client-runtime/state/projects";
import {
  getLatestThreadForProject,
  planPinnedReorder,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  answer,
  askKind,
  attempt,
  bind,
  closeResource,
  entity,
  generateGuid,
  type ActionGenerator,
  type Entity,
  type Id,
  inFlight,
  isEnded,
  type OpenGenerator,
  type SelectorGenerator,
  open,
  openResource,
  receiver,
  registerDataSource,
  resource,
  select,
  handOff,
  startTimer,
  stopTimer,
  named,
  type ResourceDeliveryOf,
  action,
  transientKind,
} from "treflex";
import { createProvider } from "treflex-solid";
import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
  sideThreadKindOf,
} from "@t3tools/client-runtime/side-thread";

import { followActivity, reportActivity } from "./Activity";
import { address, type IAddress, writeAddressEffect } from "./Infrastructure/address";
import {
  cloneControlEffect,
  threadFamilyEffect,
  forkThreadEffect,
  type INewProject,
  type IProjectCommand,
  type IThreadCommand,
  type IWireModelSelection,
  newProjectEffect,
  openInEditorEffect,
  openInFileManagerEffect,
  projectCommandEffect,
  sendThreadCommand,
  startCloneEffect,
  withCommandId,
} from "./Infrastructure/commandEffects";
import { followBackgroundWork } from "./backgroundWork";
import {
  type INewThreadDraft,
  storeDraftEffect,
  storedNewThreadsEffect,
  storeDraftFilesEffect,
} from "./Infrastructure/draftMemory";
import { rememberedModelsEffect } from "./Infrastructure/modelMemory";
import { forgetPendingKeysEffect } from "./Infrastructure/pendingKeys";
import { addProjectSettingsOf, type IAddProjectSettings } from "./addProjectPaths";
import { editorChoices, type IEditors } from "./editors";
import { followBrowser, getDefaultBrowser, type IBrowser } from "./Browser";
import { getDefaultGitWork, type IGitWork } from "./GitWork";
import { newThreadModelOverride } from "./newThreadDefaults";
import { moveDraftBranch, readHead } from "./newThreadWorkspace";
import { type IRemoteOpenMode, remoteEditors, remoteOpenMode } from "./remoteOpen";
import {
  clockNowEffect,
  type IPreferences,
  storedEditorEffect,
  storedPreferencesEffect,
  storeEditorEffect,
} from "./Infrastructure/preferences";
import { storedThemesEffect } from "./Infrastructure/themeStorage";
import { followDefaultTheme, followPublishedThemes } from "./ThemeLibrary";
import { SETTLED_PAGE } from "./olderSettled";
import {
  closeFilteredNotifications,
  colorScheme,
  fillSettled,
  followDevice,
  setPreferences,
  sidebarStops,
} from "./Preferences";
import type { IShelves } from "./sidebarLayout";
import type { IAccessPage } from "./AccessPage";
import { type IArchivePage, loadArchived } from "./ArchivePage";
import { followDevices, getDefaultDevices, type IDevices } from "./Devices";
import type { IDevicesPage } from "./DevicesPage";
import { dropDevice, showOpenedDevice } from "./DeviceTabs";
import type { IDiagnosticsPage } from "./DiagnosticsPage";
import type { ILicensesPage } from "./LicensesPage";
import type { IMaintenancePage } from "./MaintenancePage";
import type { IScheduledTasksPage } from "./ScheduledTasksPage";
import type { ISourceControlPage } from "./SourceControlPage";
import type { IToolsPage } from "./ToolsPage";
import {
  getDefaultDrafts,
  hasContent,
  type IDrafts,
  isDiscarded,
  newestFirst,
  newThreadDraft,
  readStoredDrafts,
} from "./Drafts";
import {
  getDefaultThreadUndo,
  type IThreadUndo,
  offerUndo,
  planUndo,
  withdrawOvertaken,
  withdrawUndo,
} from "./ThreadUndo";
import { startModels } from "./SeveralModels";
import { followStash } from "./Stash";
import type { IStashEntry } from "./Infrastructure/stashMemory";
import { arriveSent, leaveSent } from "./SendFollow";
import { subagentsTab } from "./subagentsOverview";
import type { IUsagePage } from "./UsagePage";
import {
  applyTerminalEvent,
  closeShell,
  followServerTerminals,
  getDefaultTerminal,
  type ITerminal,
} from "./Terminal";
import { type IWireClientSettings, storedClientSettingsEffect } from "./Infrastructure/settings";
import { forgetClosed, rememberClosed } from "./ClosedTabs";
import { followDiffNotes } from "./DiffNotes";
import { fileSaved, fileSaveFailed, type IFileDraft, saveShownFile } from "./FileDrafts";
import { type IClosedTab, storedClosedTabsEffect } from "./Infrastructure/closedTabsMemory";
import { rememberPanelEffect } from "./Infrastructure/rightPanelMemory";
import { rememberTerminalEffect } from "./Infrastructure/terminalMemory";
import {
  getDefaultOpenThread,
  type IOpenThread,
  openThreadStream,
  resumeThread,
  retainThread,
  showsCopy,
  stopKeeping,
} from "./OpenThread";
import { dropThreadCopyEffect } from "./Infrastructure/threadCopy";
import {
  addressOf,
  applyConfigEvent,
  applyNotificationMode,
  followDiagnostics,
  followMaintenance,
  followTools,
  followUsageScan,
  followWorkflows,
  loadPages,
  openView,
  showPane,
  showView,
  syncAddress,
} from "./Settings";
import { shownPlace, threadStarted, visibleThreadId } from "./checkout";
import { compactionDismissalKey, dismissedIn } from "./compaction";
import { keepRecords, referencedRecords } from "./contextRecords";
import {
  dictationBusy,
  dropDictation,
  editDictation,
  getDefaultDictation,
  type IDictation,
  openDictation,
  recording,
  refuseTranscript,
} from "./Dictation";
import { applyFieldTranscript, fieldText } from "./DictationFields";
import { isPanelField } from "./Infrastructure/dictation";
import { applyPanelTranscript, panelText } from "./PanelDictation";
import type { IWireProject } from "./Infrastructure/wire";
import { isUnanswered, ServerError } from "./Infrastructure/serverError";
import { storedSideChatForkEffect, storeSideChatForkEffect } from "./Infrastructure/sideChatForks";
import { toastFailure } from "./Infrastructure/toasts";
import type { IConfigIssue } from "./keybindingsWarning";
import type { IAgentStop } from "./lineage";
import { afterDelete, beforeDelete, land, landAfterLoss, landElsewhere } from "./homeDraft";
import { type ILinkQuestion, openPromptLink, releaseLinks } from "./linkedPrompt";
import { checkWorkspace } from "./missingWorkspace";
import { lookUpLineageTitles } from "./lineageTitles";
import type { IProjectFaviconTarget } from "./projectIcon";
import { toSortableThread } from "./projectOrder";
import { canFind, dropFind, openFindOn, showSought } from "./threadFind";
import { loadPlace } from "./threadJump";
import type { IResultFind } from "./threadSearch";
import type { IThreadGroup } from "./threadGroups";
import { type ITitleRequest, titleRequest } from "./titleRegeneration";
import {
  childInputs,
  getDefaultShell,
  holdOlderRows,
  holdOpenedRows,
  type IShell,
  type IVisitOptions,
  openShellStream,
  trackTitleRegenerations,
  visitShown,
} from "./Shell";
import {
  deviceSurfaceId,
  diffOf,
  DIFF_SURFACE,
  openSurface,
  removeSurfaces,
  shownSurface,
  sideThreadOf,
  threadSurfaceId,
} from "./RightPanel";
import {
  addContextRecord,
  applyTranscript,
  awaitsStream,
  followToolDetails,
  checkRewind,
  clearSent,
  effectiveModel,
  effectiveRuntimeMode,
  followBrowserTabs,
  followChanges,
  followWhitespace,
  followCheckout,
  followFileKind,
  followTerminalTab,
  followFamily,
  followToolCall,
  followWorkspace,
  forgetPicks,
  getDefaultThreadSession,
  holdsUnsent,
  openDiff,
  openToolCallDiff,
  type IPanels,
  panels,
  type IReplica,
  type ISelection,
  type ISideChatMessage,
  type IThreadPlace,
  type IThreadSession,
  placeSession,
  restoreDraft,
  send as sendMessage,
  settlePanel,
  settleQuestions,
  settleQueuedEdits,
  settleSend,
  storeDraft,
  threadProjectId,
  Files,
} from "./ThreadSession";
import { type IIssuesPage, openIssues, readIssues, selectedIssue } from "./IssuesPage";
import { followPanels } from "./ProactivePanels";
import { type IPullsPage, openPulls, readList, selectedPull } from "./PullRequestsPage";
import type { IReviewGuide } from "./ReviewGuide";
import { followGuide, followGuides, openGuide, showTour, tellOfGuide } from "./ReviewGuides";
import { getDefaultScriptEdits, type IScriptEdits, threadScripts } from "./ScriptEdits";
import { workflowParentId } from "./workflowOpening";
import { shownPane } from "./workflowPane";
import type { IDefinitionDraft, IWorkflowsPage } from "./WorkflowsPage";
import type { IEnvironmentSession } from "./Infrastructure/environmentInfo";

declare module "treflex" {
  interface ResourceRegistry {
    "Project/Clones": { type: "projectClones" };
    "Server/Config": { type: "serverConfigStream" };
    "Session/Grant": { type: "sessionGrant" };
    "Terminal/List": { type: "terminalList" };
    "Notify/Device": { type: "threadNotifier" };
    "Keybindings/Warning": { type: "keybindingsWarning" };
    "Device/History": { type: "addressHistory" };
  }
}

const CONFIG_REOPEN_MS = 1_000;
/** As stock's `waitForThreadShell`. */
const SIDE_CHAT_SHELL_WAIT_MS = 5_000;

export interface IEnvironment extends Entity<IEnvironment> {
  EnvironmentId: string;
  Label: string;
  FileAttachmentLimit: number | null;
  UploadRoute: IndirectUploadRoute | null;
  /** The server's hostname as this client reaches it, which says whether they share a machine. */
  Hostname: string;
  /** What this client's session may do here, as the server last answered. */
  Session: IEnvironmentSession;
  Replica: IReplica;
  Local: ISelection & {
    ThreadSessions: Record<string, IThreadSession>;
    ClientSettings: IWireClientSettings | null;
    Preferences: IPreferences;
    Shelves: IShelves;
    SystemDark: boolean;
    ViewportDebug: boolean;
    /** The editor this device last opened with, as stock stores it. */
    Editor: string | null;
    Dictation: IDictation;
    ScriptEdits: IScriptEdits;
    Devices: IDevices;
    UsagePage: IUsagePage | null;
    ArchivePage: IArchivePage | null;
    SourceControlPage: ISourceControlPage | null;
    LicensesPage: ILicensesPage | null;
    MaintenancePage: IMaintenancePage | null;
    DiagnosticsPage: IDiagnosticsPage | null;
    ScheduledTasksPage: IScheduledTasksPage | null;
    AccessPage: IAccessPage | null;
    DevicesPage: IDevicesPage | null;
    ToolsPage: IToolsPage | null;
    WorkflowsPage: IWorkflowsPage | null;
    /** Kept once it has shown, with its rows and tabs, as the Pull requests page is, unlike the other pages. */
    IssuesPage: IIssuesPage | null;
    PullRequestsPage: IPullsPage | null;
    /** The review guides of the pull requests shown, by `pullRequestKey`. */
    Guides: Record<string, IReviewGuide>;
    /** Unsent reasons for answers to workflow questions, by question. */
    WorkflowReasons: Record<string, string>;
    /** Workflow files edited here, by name. */
    WorkflowDrafts: Record<string, IDefinitionDraft>;
    Drafts: IDrafts;
    /** Messages set aside on this device, newest first. */
    Stash: IStashEntry[];
    ThreadUndo: IThreadUndo;
    /** Right panel tabs the person closed in any thread, newest first. */
    ClosedTabs: IClosedTab[];
    /** Edited files the server doesn't have yet, by `fileDraftKey`. */
    FileDrafts: Record<string, IFileDraft>;
    /** Provider problems closed in any thread, by `providerStatusKey`, until the page reloads. */
    DismissedProviderStatuses: string[];
    /** The server's time of the last sign-in to an MCP server from a thread, by `sessionSignInKey`. */
    McpSignIns: Record<string, number>;
    /** What the prompt link opened last asks before it goes on. */
    LinkQuestion: ILinkQuestion | null;
  };
}

export function* newEnvironment(
  environmentId: string,
  label: string,
  fileAttachmentLimit: number | null,
  uploadRoute: IndirectUploadRoute | null,
  hostname: string,
  session: IEnvironmentSession,
): ActionGenerator<IEnvironment> {
  const shell = yield* entity<IShell>(getDefaultShell(environmentId));
  const replica = yield* entity<IReplica>({
    Providers: [],
    InstanceBadges: {},
    ModelFavorites: [],
    Shell: shell,
    OpenThreads: {},
    Config: null,
    Terminals: null,
  });
  const dictation = yield* entity<IDictation>(getDefaultDictation());
  const scriptEdits = yield* entity<IScriptEdits>(
    getDefaultScriptEdits(environmentId, sessionGrantsScope(session, AuthSettingsWriteScope)),
  );
  const local = yield* entity<IEnvironment["Local"]>({
    SelectedThreadId: null,
    ThreadSessions: {},
    View: null,
    ClientSettings: yield* storedClientSettingsEffect(),
    Preferences: yield* storedPreferencesEffect(),
    Shelves: {
      WorkingOpen: false,
      SnoozedOpen: false,
      SettledOpen: false,
      SettledShown: SETTLED_PAGE,
      SettledFailed: false,
    },
    SystemDark: false,
    Themes: yield* storedThemesEffect(),
    IgnoreWhitespace: null,
    ViewportDebug: false,
    Editor: yield* storedEditorEffect(),
    Dictation: dictation,
    ScriptEdits: scriptEdits,
    Devices: yield* entity<IDevices>(getDefaultDevices(environmentId)),
    UsagePage: null,
    ArchivePage: null,
    SourceControlPage: null,
    LicensesPage: null,
    MaintenancePage: null,
    DiagnosticsPage: null,
    ScheduledTasksPage: null,
    AccessPage: null,
    DevicesPage: null,
    ToolsPage: null,
    WorkflowsPage: null,
    IssuesPage: null,
    PullRequestsPage: null,
    Guides: {},
    WorkflowReasons: {},
    WorkflowDrafts: {},
    Drafts: getDefaultDrafts(),
    Stash: [],
    ThreadUndo: getDefaultThreadUndo(),
    ClosedTabs: yield* storedClosedTabsEffect(),
    FileDrafts: {},
    DismissedProviderStatuses: [],
    McpSignIns: {},
    LinkQuestion: null,
  });
  return yield* entity<IEnvironment>({
    EnvironmentId: environmentId,
    Label: label,
    FileAttachmentLimit: fileAttachmentLimit,
    UploadRoute: uploadRoute,
    Hostname: hostname,
    Session: session,
    Replica: replica,
    Local: local,
  });
}

// Follows the effect in apps/web/src/components/ChatView.tsx that persists a resume compaction's
// "Don't ask again" answer, so the offer stays off for that provider in every thread.
function* rememberCompactionDismissal(draft: IEnvironment, threadId: string): ActionGenerator {
  const open = draft.Replica.OpenThreads[threadId];
  if (open?.Thread == null || !dismissedIn(open)) return;
  const activeId = open.Thread.activeProviderThreadId;
  const instanceId =
    (activeId == null ? undefined : open.ProviderThreads[activeId]?.providerInstanceId) ??
    open.Thread.modelSelection.instanceId;
  const key = compactionDismissalKey(draft.EnvironmentId, instanceId);
  const held = draft.Local.Preferences.CompactionDismissed;
  if (held.includes(key)) return;
  yield* setPreferences(draft, { CompactionDismissed: [...held, key] });
}

function* openConfigStream(draft: IEnvironment): ActionGenerator {
  yield* openResource(draft, "Server/Config", {
    type: "serverConfigStream",
    action: Config,
    params: {
      EnvironmentId: draft.EnvironmentId,
    },
  });
}

function* openTerminalList(draft: IEnvironment): ActionGenerator {
  if (!sessionGrantsScope(draft.Session, AuthTerminalReadScope)) return;
  yield* openResource(draft, "Terminal/List", {
    type: "terminalList",
    action: TerminalList,
    params: { EnvironmentId: draft.EnvironmentId },
  });
}

export const init = action(function* init(draft: IEnvironment): ActionGenerator {
  yield* registerDataSource(draft, "Replica", draft.Replica);
  yield* registerDataSource(draft, "Selection", draft.Local);
  yield* registerDataSource(draft, "Connection", draft);
  bind(draft, EnvironmentReceiver);
  yield* followDevice(draft);
  yield* followStash(draft);
  yield* followActivity(draft);
  yield* openResource(draft, "Notify/Device", { type: "threadNotifier", action: Device });
  yield* openResource(draft, "Keybindings/Warning", {
    type: "keybindingsWarning",
    action: Warning,
  });
  yield* applyNotificationMode(draft);
  yield* openShellStream(draft.Replica.Shell);
  yield* openResource(draft, "Project/Clones", {
    type: "projectClones",
    params: {
      EnvironmentId: draft.EnvironmentId,
    },
  });
  yield* openResource(draft.Replica.Shell, "Project/Favicons", {
    type: "projectFavicons",
    params: {
      EnvironmentId: draft.EnvironmentId,
    },
  });
  yield* openConfigStream(draft);
  yield* openTerminalList(draft);
  yield* openResource(draft, "Session/Grant", {
    type: "sessionGrant",
    action: Grant,
    params: { EnvironmentId: draft.EnvironmentId },
  });
  yield* openDictation(draft.Local.Dictation);
  // A restored address isn't an open, and its thread's row hasn't arrived yet: the shell
  // receiver visits a due completion once the row lands and no page covers it.
  const held = yield* address();
  if (held.NewThreadIn !== null) {
    yield* showThread(draft, yield* addressedDraft(draft, held.NewThreadIn, held.Draft));
  } else if (held.Thread !== null) yield* showThread(draft, held.Thread);
  if (held.View !== null) yield* showView(draft, held.View);
  yield* syncAddress(draft, false);
  yield* openResource(draft, "Device/History", { type: "addressHistory", action: History });
  if (held.Link !== undefined) yield* handOff(openPromptLink(draft, held.Link));
});

const followAddress = action(function* followAddress(
  draft: IEnvironment,
  held: IAddress,
): ActionGenerator {
  let threadId = held.Thread;
  if (held.NewThreadIn !== null) {
    threadId = yield* addressedDraft(draft, held.NewThreadIn, held.Draft);
    // Corrected in place first: selecting a thread the address doesn't name drops the forward entries.
    yield* writeAddressEffect({ Address: addressOf(draft, threadId, held.View), Push: false });
  }
  if (held.View === null && threadId !== null) yield* selectThread(draft, threadId);
  else {
    const previous = draft.Local.SelectedThreadId;
    if (threadId !== null && threadId !== previous) yield* showThread(draft, threadId);
    if (threadId === null && previous !== null) {
      draft.Local.SelectedThreadId = null;
      yield* followLive(draft);
    }
    yield* openView(draft, held.View);
  }
  yield* syncAddress(draft, false);
});

export function* sessionOf(
  draft: IEnvironment,
  threadId: string,
  newThreadProjectId: string | null = null,
): ActionGenerator<IThreadSession> {
  const held = draft.Local.ThreadSessions[threadId];
  if (held !== undefined) return held;
  const environmentId = draft.EnvironmentId;
  const browser = yield* entity<IBrowser>(getDefaultBrowser(environmentId, threadId));
  const git = yield* entity<IGitWork>(getDefaultGitWork(environmentId, threadId));
  const terminal = yield* entity<ITerminal>(getDefaultTerminal(environmentId, threadId));
  draft.Local.ThreadSessions[threadId] = yield* entity<IThreadSession>({
    ...getDefaultThreadSession(environmentId, threadId, newThreadProjectId),
    Browser: browser,
    Git: git,
    Terminal: terminal,
  });
  const session = draft.Local.ThreadSessions[threadId]!;
  yield* openResource(session, "Composer/Files", {
    type: "composerFiles",
    action: Files,
    params: {
      EnvironmentId: draft.EnvironmentId,
      ThreadId: threadId,
    },
  });
  yield* restoreDraft(session);
  return session;
}

/** The thread the Workflows page shows in place of its run, unless the server has none by that id. */
export function workflowThreadId(draft: IEnvironment): string | null {
  const { View, WorkflowsPage } = draft.Local;
  if (View?.Kind !== "workflows" || View.Pane === null) return null;
  const here = View.Env === null || View.Env === draft.EnvironmentId;
  return here && WorkflowsPage?.LostPane !== View.Pane ? View.Pane : null;
}

/**
 * The selected thread, unless it's a draft no send has started, the side thread on screen beside
 * it, and the one on the Workflows page. The other side threads its panel has tabs for aren't placed.
 */
function placedThreads(draft: IEnvironment): Map<string, IThreadPlace> {
  const placed = new Map<string, IThreadPlace>();
  const selected = draft.Local.SelectedThreadId;
  const host = draft.Local.ThreadSessions[selected ?? ""];
  if (selected !== null && host?.NewThreadProjectId == null) {
    placed.set(selected, "main");
    const side = host === undefined ? null : sideThreadOf(host.Panels.Right);
    if (side !== null && side !== selected) placed.set(side, "side");
  }
  const pane = workflowThreadId(draft);
  if (pane !== null && !placed.has(pane)) placed.set(pane, "side");
  return placed;
}

/** The threads whose approvals show above a placed thread's message box. */
function approvingThreads(draft: IEnvironment): Set<string> {
  const { Threads } = draft.Replica.Shell;
  return new Set(
    [...placedThreads(draft).keys()].flatMap((parentId) =>
      childInputs(Threads, parentId)
        .filter((child) => child.Request === "approval")
        .map((child) => child.ThreadId),
    ),
  );
}

/** The threads that started a placed thread's workflow, which hold how its agents stand. */
function workflowParents(draft: IEnvironment): Set<string> {
  return new Set(
    [...placedThreads(draft).keys()].flatMap((threadId) => {
      const thread = draft.Replica.OpenThreads[threadId];
      const parentId = thread === undefined ? null : workflowParentId(thread);
      return parentId === null ? [] : [parentId];
    }),
  );
}

/** The threads read for what a placed thread shows of them. */
const besidePlaced = (draft: IEnvironment): Set<string> =>
  new Set([...approvingThreads(draft), ...workflowParents(draft)]);

/**
 * Opens the Workflows page's thread in the main view, for what goes in the right panel: that's the
 * selected thread's, which the page covers.
 */
export const leaveWorkflows = action(function* leaveWorkflows(
  draft: IEnvironment,
): ActionGenerator {
  const pane = workflowThreadId(draft);
  if (pane !== null) yield* selectThread(draft, pane);
});

/**
 * Whether a thread's stream stays open: while it's selected or beside the selected one, covered by
 * a page or not, while it asks one of those for approval or started its workflow, or while its
 * session waits on the stream.
 * For which thread the person can see use `visibleThreadId`, and for where they are, `shownPlace`.
 */
function* isLive(draft: IEnvironment, threadId: string): ActionGenerator<boolean> {
  if (placedThreads(draft).has(threadId) || besidePlaced(draft).has(threadId)) return true;
  const session = draft.Local.ThreadSessions[threadId];
  return session !== undefined && (yield* select(awaitsStream, session));
}

/**
 * Closes the stream of every thread that isn't live and opens those of the selected thread, the one
 * beside it, any below them asking for approval and any that started their workflow. Whatever
 * changes one of those, or a wait on a stream, calls it after.
 */
export const followLive = action(function* followLive(draft: IEnvironment): ActionGenerator {
  // A fresh session restores its panel's tabs, which place a side thread too.
  if (draft.Local.SelectedThreadId !== null) yield* sessionOf(draft, draft.Local.SelectedThreadId);
  // Before the closes: a thread placed again during one would count as there already, and stay closed.
  const placed = placedThreads(draft);
  for (const thread of Object.values(draft.Replica.OpenThreads)) {
    if (!(yield* isLive(draft, thread.ThreadId))) yield* retainThread(thread);
  }
  for (const session of Object.values(draft.Local.ThreadSessions)) {
    if (!placed.has(session.ThreadId) && (yield* placeSession(session, null)))
      yield* followBrowserAt(draft, session, null);
    // A draft is never placed, but its page shows its checkout and its browser tabs.
    if (session.NewThreadProjectId !== null) {
      yield* handOff(followCheckout(session));
      const selected = session.ThreadId === draft.Local.SelectedThreadId;
      yield* followBrowserAt(draft, session, selected ? "main" : null);
    }
  }
  for (const [threadId, place] of placed) {
    const session = yield* sessionOf(draft, threadId);
    if (!(yield* placeSession(session, place))) continue;
    yield* openStream(draft, threadId);
    yield* followBrowserAt(draft, session, place);
  }
  for (const threadId of besidePlaced(draft))
    if (!placed.has(threadId)) yield* openStream(draft, threadId);
  yield* followDeviceTabs(draft);
  yield* handOff(followPanels(draft));
});

/** Follows the devices for the panel, for one that floats, and for those an agent may open. */
function* followDeviceTabs(draft: IEnvironment): ActionGenerator {
  const { Devices, ThreadSessions } = draft.Local;
  const sessions = Object.values(ThreadSessions);
  if (Devices.Current && Devices.State !== null) {
    const { sessions: open } = Devices.State;
    for (const { ThreadId, Browser } of sessions) {
      const device = Browser.Float?.Device;
      if (device === undefined) continue;
      const held = open.some(
        (one) =>
          one.threadId === ThreadId &&
          one.hostId === device.HostId &&
          one.deviceId === device.DeviceId,
      );
      if (!held) Browser.Float = null;
    }
  }
  const right = ThreadSessions[draft.Local.SelectedThreadId ?? ""]?.Panels.Right;
  const settings = draft.Replica.Config?.settings;
  yield* handOff(
    followDevices(Devices, {
      listed: right?.Open === true && right.Surfaces.some(({ Kind }) => Kind === "device"),
      shown: right !== undefined && shownSurface(right)?.Kind === "device",
      watched:
        (settings?.enableDeviceSupport === true && settings.enableAgentDeviceAccess === true) ||
        sessions.some(({ Browser }) => Browser.Float?.Device !== undefined),
    }),
  );
}

/** Only the main thread's panel has browser tabs. */
function* followBrowserAt(
  draft: IEnvironment,
  session: IThreadSession,
  place: IThreadPlace,
): ActionGenerator {
  const allowed = sessionGrantsScope(draft.Session, AuthPreviewOperateScope);
  yield* handOff(followBrowser(session.Browser, place === "main", allowed));
}

function* openStream(draft: IEnvironment, threadId: string): ActionGenerator {
  const discarded = yield* discards(draft);
  if (discarded.ThreadIds.includes(threadId))
    discarded.ThreadIds = discarded.ThreadIds.filter((id) => id !== threadId);
  const held = draft.Replica.OpenThreads[threadId];
  if (held !== undefined) {
    yield* resumeThread(held);
    return;
  }
  draft.Replica.OpenThreads[threadId] = yield* entity<IOpenThread>(
    getDefaultOpenThread(draft.EnvironmentId, threadId),
  );
  yield* openThreadStream(draft.Replica.OpenThreads[threadId]!);
}

// Follows openSideThread in apps/web/src/lib/sideChatPane.ts and the parent check in
// onOpenThread in apps/web/src/components/chat/useThreadLifecycle.tsx.
/** Opens a subagent or side chat beside the selected thread, or in its place, by the setting and `intent`. */
export const openSideThread = action(function* openSideThread(
  draft: IEnvironment,
  threadId: string,
  intent: SideThreadOpenIntent,
): ActionGenerator {
  const hostId = yield* select(visibleThreadId, draft);
  const host = hostId === null ? undefined : draft.Local.ThreadSessions[hostId];
  const parentId =
    hostId === null
      ? null
      : (draft.Replica.OpenThreads[hostId]?.Thread?.lineage.parentThreadId ?? null);
  const panelAvailable =
    host !== undefined &&
    host.NewThreadProjectId === null &&
    threadId !== hostId &&
    threadId !== parentId;
  const target = resolveSideThreadOpenTarget({
    preference: draft.Local.ClientSettings?.sideThreadOpenTarget ?? "panel",
    intent,
    panelAvailable,
  });
  if (target === "main" || host === undefined) {
    if (host !== undefined) yield* dropPanels(host, threadId);
    yield* selectThread(draft, threadId);
    return;
  }
  yield* showSideThread(draft, host, threadId);
});

function* dropPanels(host: IThreadSession, threadId: string): ActionGenerator {
  const { Right } = host.Panels;
  const held = Right.Surfaces.length;
  const diffs = diffOf(Right)?.ThreadId === threadId && host.ThreadId !== threadId;
  removeSurfaces(Right, [threadSurfaceId(threadId), ...(diffs ? [DIFF_SURFACE] : [])]);
  if (Right.Surfaces.length < held) yield* settlePanel(host);
}

function* dropFromPanels(draft: IEnvironment, threadId: string): ActionGenerator {
  for (const host of Object.values(draft.Local.ThreadSessions)) yield* dropPanels(host, threadId);
}

// Follows `parentPanel.openToolDiff` in apps/web/src/components/ChatView.tsx.
/** Opens a turn's diff in the selected thread's panel, which a side thread's rows share. */
export const openTurnDiff = action(function* openTurnDiff(
  draft: IEnvironment,
  threadId: string,
  turnCount: number,
  file: string | null,
): ActionGenerator {
  yield* leaveWorkflows(draft);
  const host = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (host !== undefined) yield* handOff(openDiff(host, "turn", turnCount, file, threadId));
});

/** Opens a tool call's edit in the selected thread's panel. */
export const openToolDiff = action(function* openToolDiff(
  draft: IEnvironment,
  threadId: string,
  itemId: string,
): ActionGenerator {
  yield* leaveWorkflows(draft);
  const host = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (host !== undefined) yield* handOff(openToolCallDiff(host, threadId, itemId));
});

/** Any session's diff can show a tool call of `threadId`: a side thread's opens in its host's. */
function* followToolCalls(draft: IEnvironment, threadId: string): ActionGenerator {
  for (const session of Object.values(draft.Local.ThreadSessions)) {
    const panel = diffOf(session.Panels.Right);
    if (
      panel?.Scope === "tool-call" &&
      (panel.ThreadId === threadId || session.ThreadId === threadId)
    )
      yield* handOff(followToolCall(session));
  }
}

function* showSideThread(
  draft: IEnvironment,
  host: IThreadSession,
  threadId: string,
): ActionGenerator {
  openSurface(host.Panels.Right, { Kind: "thread", ThreadId: threadId });
  yield* settlePanel(host);
  yield* followLive(draft);
}

function isSideChat(draft: IEnvironment, threadId: string): boolean {
  const thread =
    draft.Replica.OpenThreads[threadId]?.Thread ?? draft.Replica.Shell.Threads[threadId];
  return sideThreadKindOf(thread) === "side-chat";
}

/** Whether a side chat holds nothing of the person's, so closing it can delete it if it's unused. */
function* isDiscardable(draft: IEnvironment, threadId: string): ActionGenerator<boolean> {
  if (!isSideChat(draft, threadId)) return false;
  const session = draft.Local.ThreadSessions[threadId];
  if (session !== undefined && (yield* select(holdsUnsent, session))) return false;
  const dictating = yield* select(recording, draft.Local.Dictation);
  return dictating.ThreadId !== threadId || !dictationBusy(dictating.Phase);
}

/**
 * Side chats the server was asked to delete if unused. Its reply doesn't say whether it did, so each
 * waits here for its row to leave the shell, or until it opens again.
 */
const discards = transientKind("SideChat/Discards", { ThreadIds: [] as string[] });

const discardSideChat = action(function* discardSideChat(
  draft: IEnvironment,
  threadId: string,
): OpenGenerator {
  if (draft.Replica.Shell.Threads[threadId] !== undefined)
    (yield* discards(draft)).ThreadIds.push(threadId);
  yield* threadCommand(draft, threadId, { Kind: "delete", OnlyIfUnused: true });
});

function* forgetDiscarded(draft: IEnvironment): ActionGenerator {
  const held = yield* discards(draft);
  const gone = held.ThreadIds.filter((id) => draft.Replica.Shell.Threads[id] === undefined);
  if (gone.length === 0) return;
  held.ThreadIds = held.ThreadIds.filter((id) => !gone.includes(id));
  for (const threadId of gone) yield* forgetSession(draft, threadId);
}

// Follows deleteSideChat in apps/web/src/components/chat/SideThreadPane.tsx.
export const deleteSideChat = action(function* deleteSideChat(
  draft: IEnvironment,
  threadId: string,
): OpenGenerator {
  const failure = yield* tryThreadCommand(draft, threadId, { Kind: "delete" });
  if (failure !== null) yield* toastFailure("Could not delete the side chat", failure);
});

// Follows stopSubagent and stopWorkflow in ThreadRelationshipsControl.tsx and SideThreadPane.tsx,
// apps/web/src/components/chat.
export const stopAgent = action(
  function* stopAgent(draft: IEnvironment, target: IAgentStop): OpenGenerator {
    const thread = draft.Replica.OpenThreads[target.ThreadId];
    if (thread !== undefined && (yield* select(showsCopy, thread))) return;
    const failure = yield* tryThreadCommand(
      draft,
      target.ThreadId,
      target.Kind === "workflow"
        ? { Kind: "stopWorkflow", SubagentId: target.SubagentId }
        : { Kind: "stopSubagent", SubagentId: target.SubagentId },
    );
    if (failure !== null) yield* toastFailure(`Could not stop ${target.Kind}`, failure);
  },
  { whileRunning: "ignore" },
);

// Follows addToChat in apps/web/src/components/chat/SideThreadPane.tsx.
/** Adds a side chat to the next message of the thread it's shown beside, once. */
export const addSideChatToDraft = action(function* addSideChatToDraft(
  draft: IEnvironment,
  threadId: string,
): ActionGenerator {
  const host = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  const thread = draft.Replica.Shell.Threads[threadId];
  if (host === undefined || thread === undefined) return;
  const record = threadContextRecord(
    { environmentId: EnvironmentId.make(draft.EnvironmentId), threadId: ThreadId.make(threadId) },
    thread.title,
  );
  const added = referencedRecords(host.Draft, host.Contexts);
  if (added.some((held) => held.contextId === record.contextId)) return;
  yield* handOff(addContextRecord(host, record, true));
});

// Follows resolveThreadOpenRoute in apps/web/src/lib/sideChatPane.ts.
/** A link to a thread opens it, or for a side chat, its parent with the side chat beside it. */
export const openThreadLink = action(function* openThreadLink(
  draft: IEnvironment,
  threadId: string,
): ActionGenerator {
  const lineage = draft.Replica.Shell.Threads[threadId]?.lineage;
  const parentId = lineage?.sideChat === true ? lineage.parentThreadId : null;
  yield* selectThread(draft, parentId ?? threadId);
  const host = parentId === null ? undefined : draft.Local.ThreadSessions[parentId];
  if (host !== undefined) yield* showSideThread(draft, host, threadId);
});

const startedOnServer = (draft: IEnvironment, threadId: string) =>
  threadStarted(draft.Replica.Shell.Threads[threadId]);

// Follows the fork-only path of useSideChat in apps/web/src/components/chat/useSideChat.ts, which
// always opens the side chat beside its thread.
/**
 * Forks a thread's latest stable point into a side chat, carrying the composer's picks: the selected
 * thread, or the one `/side` was sent from. That message leaves its composer only once the side chat
 * holds it, and the side chat's own composer sends it.
 */
export const startSideChat = action(
  function* startSideChat(draft: IEnvironment, message?: ISideChatMessage): OpenGenerator {
    const hostId = message?.ThreadId ?? draft.Local.SelectedThreadId;
    const picked = hostId === null ? undefined : draft.Local.ThreadSessions[hostId];
    if (hostId === null || picked === undefined) return;
    delete picked.SideChatError;
    const picks = JSON.parse(
      JSON.stringify({ ModelSelection: picked.ModelSelection, RuntimeMode: picked.RuntimeMode }),
    ) as Pick<IThreadSession, "ModelSelection" | "RuntimeMode">;
    const environmentId = draft.EnvironmentId;
    const parent = { EnvironmentId: environmentId, ThreadId: hostId };
    const failed = (error: string) => {
      const held = draft.Local.ThreadSessions[hostId];
      if (held !== undefined) held.SideChatError = error;
    };
    if (message !== undefined) {
      picks.ModelSelection = yield* select(effectiveModel, picked);
      picks.RuntimeMode = yield* select(effectiveRuntimeMode, picked);
    }
    const fileIds = message === undefined ? [] : picked.Attachments.map((file) => file.Id);
    const [reply] = referencedRecords(
      message?.Prompt ?? "",
      picked.ReplyTo === undefined ? [] : [picked.ReplyTo],
    );
    const files =
      fileIds.length === 0
        ? []
        : ((yield* open(resource(picked, "Composer/Files").stored(fileIds))) ?? []);
    if (files.length < fileIds.length) {
      failed("An attachment couldn't be uploaded.");
      return;
    }
    let targetThreadId: string;
    // A reused fork not yet loaded at the retry may turn out to have its own run: fork afresh.
    for (let reuse = true; ; reuse = false) {
      let reused = reuse ? yield* storedSideChatForkEffect(parent) : null;
      if (reused !== null && startedOnServer(draft, reused.TargetThreadId)) {
        yield* storeSideChatForkEffect({ ...parent, Fork: null, CommandId: reused.CommandId });
        reused = null;
      }
      const fork = reused ?? {
        TargetThreadId: yield* generateGuid(),
        CommandId: yield* generateGuid(),
      };
      yield* storeSideChatForkEffect({ ...parent, Fork: fork, CommandId: fork.CommandId });
      const [failure] = yield* attempt(
        open(
          forkThreadEffect({
            EnvironmentId: environmentId,
            CommandId: fork.CommandId,
            SourceThreadId: hostId,
            TargetThreadId: fork.TargetThreadId,
            RunId: null,
            Title: "Side chat",
          }),
        ),
        ServerError,
      );
      if (failure) {
        if (!isUnanswered(failure)) {
          yield* storeSideChatForkEffect({ ...parent, Fork: null, CommandId: fork.CommandId });
        }
        failed(failure.message);
        return;
      }
      if (!(yield* waitForShellRow(draft, fork.TargetThreadId))) {
        if (reused !== null) {
          yield* storeSideChatForkEffect({ ...parent, Fork: null, CommandId: fork.CommandId });
        }
        failed("The side chat was created, but it did not reach this client.");
        return;
      }
      yield* storeSideChatForkEffect({ ...parent, Fork: null, CommandId: fork.CommandId });
      const shell = draft.Replica.Shell.Threads[fork.TargetThreadId];
      if (shell === undefined || shell.archivedAt != null) {
        failed("The side chat is no longer available.");
        return;
      }
      if (reused === null || !startedOnServer(draft, fork.TargetThreadId)) {
        targetThreadId = fork.TargetThreadId;
        break;
      }
    }
    // Before the session exists, which picks up the files kept for its thread as it's made.
    if (files.length > 0) yield* storeDraftFilesEffect({ ThreadId: targetThreadId, Files: files });
    const side = yield* sessionOf(draft, targetThreadId);
    side.ModelSelection = picks.ModelSelection;
    side.RuntimeMode = picks.RuntimeMode;
    const host = draft.Local.ThreadSessions[hostId];
    if (message !== undefined) {
      side.Draft = message.Prompt;
      if (reply !== undefined) keepRecords(side.Contexts, [reply]);
      keepRecords(side.Contexts, referencedRecords(message.Prompt, host?.Contexts ?? []));
      yield* storeDraft(side);
      if (host !== undefined) {
        yield* clearSent(host, {
          Text: message.Text,
          FileIds: fileIds,
          ...(reply === undefined ? {} : { ReplyTo: reply.contextId }),
        });
        yield* storeDraft(host);
      }
    }
    if (workflowThreadId(draft) === hostId) yield* selectThread(draft, hostId);
    if (host !== undefined) yield* showSideThread(draft, host, targetThreadId);
    if (message !== undefined) yield* handOff(sendMessage(side));
  },
  { whileRunning: "ignore" },
);

const AwaitShellRow = askKind<{ ThreadId: string }, boolean>("SideChat/Shell");

// Follows waitForThreadShell in apps/web/src/state/entities.ts.
function* waitForShellRow(draft: IEnvironment, threadId: string): OpenGenerator<boolean> {
  if (draft.Replica.Shell.Threads[threadId] !== undefined) return true;
  yield* startTimer(ShellWait, draft, { everyMs: SIDE_CHAT_SHELL_WAIT_MS });
  const arrived = yield* AwaitShellRow.ask(draft, { ThreadId: threadId });
  yield* stopTimer(ShellWait, draft);
  return arrived === true;
}

function* answerShellRowWaits(draft: IEnvironment, timedOut: boolean): ActionGenerator {
  for (const { id, request } of yield* AwaitShellRow.pending(draft)) {
    const arrived = draft.Replica.Shell.Threads[request.ThreadId] !== undefined;
    if (arrived || timedOut) yield* answer(id, arrived);
  }
}

export const closeThread = action(function* closeThread(
  draft: IEnvironment,
  threadId: string,
): ActionGenerator {
  delete draft.Replica.OpenThreads[threadId];
  const session = draft.Local.ThreadSessions[threadId];
  if (session !== undefined) yield* placeSession(session, null);
});

/** `searchQuery` is the palette query that picked the thread, which the server learns for ranking. */
export const selectThread = action(function* selectThread(
  draft: IEnvironment,
  threadId: string,
  searchQuery?: string,
): ActionGenerator {
  const covered = draft.Local.View !== null;
  if (covered) yield* showView(draft, null);
  const kept = draft.Local.Drafts.Stored.find((held) => held.ThreadId === threadId);
  if (kept !== undefined && !startedOnServer(draft, threadId))
    yield* sessionOf(draft, threadId, kept.ProjectId);
  const changed = draft.Local.SelectedThreadId !== threadId;
  if (changed) yield* showThread(draft, threadId);
  yield* syncAddress(draft);
  if (!changed && covered) {
    const session = draft.Local.ThreadSessions[threadId];
    if (session !== undefined) yield* handOff(followCheckout(session));
  }
  if (changed || covered) {
    const options = searchQuery ? { Opened: true, SearchQuery: searchQuery } : { Opened: true };
    yield* handOff(visitShown(draft.Replica.Shell, options));
  }
});

/** Opens a thread at the message a search found, with find in thread on the match. */
export const openSearchResult = action(function* openSearchResult(
  draft: IEnvironment,
  threadId: string,
  find: IResultFind,
  searchQuery?: string,
): ActionGenerator {
  const session = yield* sessionOf(draft, threadId);
  // The match is where it opens, not where the reader left it.
  if (yield* select(canFind, session)) session.Scroll = null;
  yield* selectThread(draft, threadId, searchQuery);
  yield* openFindOn(session, yield* select(colorScheme, draft), find);
});

export function* showThread(draft: IEnvironment, threadId: string): ActionGenerator {
  yield* resource(draft, "Notify/Device").opened(threadId);
  yield* placeThread(draft, threadId);
}

/** Find closes with the thread it's in; its timer stops itself. */
function* leaveFind(draft: IEnvironment): ActionGenerator {
  const threadId = draft.Local.SelectedThreadId ?? "";
  const session = draft.Local.ThreadSessions[threadId];
  if (session?.Find !== undefined) yield* dropFind(session, draft.Replica.OpenThreads[threadId]);
}

function* placeThread(draft: IEnvironment, threadId: string): ActionGenerator {
  if (draft.Local.SelectedThreadId !== threadId) yield* leaveFind(draft);
  draft.Local.SelectedThreadId = threadId;
  draft.Local.Drafts.Opened = newThreadDraft(draft.Local.ThreadSessions[threadId]);
  yield* followLive(draft);
  yield* handOff(loadShellRow(draft, { Opened: true }));
}

/** Closes a thread if it's the open one, with none in its place. */
export function* leaveThread(draft: IEnvironment, threadId: string): ActionGenerator {
  if (draft.Local.SelectedThreadId !== threadId) return;
  yield* leaveFind(draft);
  draft.Local.SelectedThreadId = null;
  yield* syncAddress(draft, false);
  yield* followLive(draft);
}

// Follows the family mount of the open thread, `mount` in
// packages/client-runtime/src/state/threadFamilies.ts.
/** Reads the open thread's row, or its listed ancestor's, when the shell left it out, then visits the thread. */
const loadShellRow = action(
  function* loadShellRow(draft: IEnvironment, options: IVisitOptions = {}): OpenGenerator {
    const threadId = draft.Local.SelectedThreadId;
    const shell = draft.Replica.Shell;
    if (threadId === null || shell.OlderSettled === null) return;
    if (shell.Threads[threadId] !== undefined) return;
    if (draft.Local.ThreadSessions[threadId]?.NewThreadProjectId != null) return;
    // A failure leaves the thread open without its row until the shell next synchronizes.
    const [failure, family] = yield* attempt(
      open(threadFamilyEffect({ EnvironmentId: draft.EnvironmentId, ThreadId: threadId })),
      ServerError,
    );
    if (failure || !(yield* holdOpenedRows(draft.Replica.Shell, family))) return;
    if (draft.Local.SelectedThreadId === threadId)
      yield* handOff(visitShown(draft.Replica.Shell, options));
  },
  { whileRunning: "restart" },
);

function carriedModel(draft: IEnvironment, destination: string): IWireModelSelection | null {
  const source = draft.Local.SelectedThreadId;
  if (source === null || source === destination) return null;
  const session = draft.Local.ThreadSessions[source];
  if (session?.ModelSelection != null) return session.ModelSelection;
  if (session?.NewThreadProjectId != null) return session.SeededModel;
  return (
    draft.Replica.OpenThreads[source]?.Thread?.modelSelection ??
    draft.Replica.Shell.Threads[source]?.modelSelection ??
    null
  );
}

/** A project's unsent new threads, newest first, those kept by another tab included. */
function* unsentDrafts(draft: IEnvironment, projectId: string): ActionGenerator<INewThreadDraft[]> {
  const sessions = draft.Local.ThreadSessions;
  const found = Object.values(sessions).flatMap((session) => newThreadDraft(session) ?? []);
  for (const held of yield* storedNewThreadsEffect()) {
    if (sessions[held.ThreadId] !== undefined || held.ProjectId !== projectId) continue;
    if (startedOnServer(draft, held.ThreadId))
      yield* handOff(settleSend(yield* sessionOf(draft, held.ThreadId, projectId)));
    else found.push(held);
  }
  return found
    .filter((held) => held.ProjectId === projectId && !isDiscarded(draft, held.ThreadId))
    .sort(newestFirst);
}

// Follows createNewThreadHandler in apps/web/src/hooks/useHandleNewThread.ts.
/**
 * The draft New thread opens: the project's empty one, or a fresh one when all hold something. One
 * for a thread group is never an ordinary one, and joins the group once sent.
 */
export function* freshDraft(
  draft: IEnvironment,
  projectId: string,
  group?: IThreadGroup,
): ActionGenerator<string> {
  const empty = (yield* unsentDrafts(draft, projectId)).find(
    (held) =>
      held.GroupId === group?.id &&
      !hasContent(held) &&
      draft.Local.ThreadSessions[held.ThreadId]?.UnansweredSend === undefined,
  );
  const threadId = empty?.ThreadId ?? (yield* generateGuid());
  const session = yield* sessionOf(draft, threadId, projectId);
  if (group !== undefined) session.Group = group;
  session.CreatedAt ??= new Date(yield* clockNowEffect()).toISOString();
  if (draft.Local.SelectedThreadId !== threadId) yield* forgetPicks(session);
  if (session.ModelSelection === null) yield* seedModel(draft, session, projectId);
  return threadId;
}

/** The thread a new thread's address opens, which keeps its model, as stock's draft route does. */
function* addressedDraft(
  draft: IEnvironment,
  projectId: string,
  threadId: string | undefined,
): ActionGenerator<string> {
  if (threadId !== undefined && !isDiscarded(draft, threadId)) {
    if (draft.Local.ThreadSessions[threadId] !== undefined) return threadId;
    if (startedOnServer(draft, threadId)) return threadId;
  }
  const unsent = yield* unsentDrafts(draft, projectId);
  const held =
    threadId === undefined
      ? unsent.find((kept) => kept.GroupId === undefined)
      : unsent.find((kept) => kept.ThreadId === threadId);
  if (held === undefined) return yield* freshDraft(draft, projectId);
  const session = yield* sessionOf(draft, held.ThreadId, projectId);
  if (session.ModelSelection === null && session.SeededModel === null)
    yield* seedModel(draft, session, projectId);
  return held.ThreadId;
}

export function* seedModel(
  draft: IEnvironment,
  session: IThreadSession,
  projectId: string,
): ActionGenerator {
  const carry = carriedModel(draft, session.ThreadId);
  const last = (yield* rememberedModelsEffect()).Last;
  const offered = draft.Replica.Providers.some(
    (provider) =>
      provider.InstanceId === last?.instanceId &&
      provider.Models.some((model) => model.Slug === last.model),
  );
  const config = draft.Replica.Config;
  const override =
    config === null
      ? carry
      : newThreadModelOverride(
          {
            Config: config,
            ProjectId: projectId,
            Project: draft.Replica.Shell.Projects[projectId],
            Now: yield* clockNowEffect(),
          },
          carry,
          offered,
        );
  const chosen = override ?? (offered ? last : null);
  session.SeededModel = chosen === null ? null : JSON.parse(JSON.stringify(chosen));
  yield* storeDraft(session);
}

export const newThread = action(function* newThread(
  draft: IEnvironment,
  projectId: string,
): ActionGenerator {
  yield* selectThread(draft, yield* freshDraft(draft, projectId));
});

/** Drops what only this client holds for a deleted thread; the streams remove its replica rows. */
export function* forgetSession(draft: IEnvironment, threadId: string): ActionGenerator {
  yield* withdrawUndo(draft, threadId);
  const { Drafts: drafts } = draft.Local;
  drafts.Stored = drafts.Stored.filter((held) => held.ThreadId !== threadId);
  yield* storeDraftEffect({ ThreadId: threadId, Draft: null });
  yield* storeDraftFilesEffect({ ThreadId: threadId, Files: [] });
  yield* forgetPendingKeysEffect({ ThreadId: threadId });
  yield* dropDictation(draft.Local.Dictation, threadId);
  delete draft.Local.ThreadSessions[threadId];
  yield* dropFromPanels(draft, threadId);
  yield* rememberTerminalEffect({ ThreadId: threadId, Terminal: null });
  yield* rememberPanelEffect({ ThreadId: threadId, Panel: null });
  yield* forgetClosed(draft, threadId);
  if (draft.Local.SelectedThreadId === threadId) {
    draft.Local.SelectedThreadId = null;
    yield* syncAddress(draft, false);
  }
  yield* followLive(draft);
  yield* dropCopy(draft, threadId);
}

/** Deletes the device's copy of a thread, after anything that leaves the thread, which keeps it. */
function* dropCopy(draft: IEnvironment, threadId: string): ActionGenerator {
  const held = draft.Replica.OpenThreads[threadId];
  if (held !== undefined) yield* stopKeeping(held);
  yield* dropThreadCopyEffect({ EnvironmentId: draft.EnvironmentId, ThreadId: threadId });
}

// Follows the failure toasts of the thread actions in apps/web/src/components/Sidebar.tsx and
// ArchivedThreadsPanel.tsx.
const COMMAND_FAILURES: Partial<Record<IThreadCommand["Kind"], string>> = {
  settle: "Failed to settle thread",
  unsettle: "Failed to un-settle thread",
  snooze: "Failed to snooze thread",
  unsnooze: "Failed to wake thread",
  pin: "Failed to pin thread",
  unpin: "Failed to unpin thread",
  reorderPin: "Failed to reorder pinned threads",
  rename: "Failed to rename thread",
  group: "Failed to update the thread group",
  regenerateTitle: "Failed to regenerate thread title",
  markUnread: "Failed to mark thread unread",
  archive: "Failed to archive thread",
  unarchive: "Failed to unarchive thread",
  delete: "Failed to delete thread",
  autoSettle: "Failed to update auto-settle",
  unlinkPullRequest: "Failed to unlink pull request",
  linkIssue: "Could not link the issue",
  unlinkIssue: "Could not unlink the issue",
  watchPullRequest: "Failed to change what the thread watches",
  stopGuestShare: "Failed to stop sharing",
  sendGuestMessage: "Failed to send the guest's message",
  dismissGuestMessage: "Failed to dismiss the guest's message",
};

/**
 * Sends a thread command and hands back the server's refusal, or null once it's taken. A settle,
 * snooze or unpin can then be undone for a while. `together` is every thread the same press deletes.
 */
export function* tryThreadCommand(
  draft: IEnvironment,
  threadId: string,
  command: IThreadCommand,
  together: readonly string[] = [],
): OpenGenerator<ServerError | null> {
  const undo = yield* planUndo(draft, threadId, command.Kind);
  // Only an open thread's stream reports a deletion; the shell doesn't say why a row left.
  const deletes = command.Kind === "delete" && command.OnlyIfUnused !== true;
  const next = deletes ? yield* beforeDelete(draft, threadId, together) : null;
  const [failure] = yield* attempt(
    open(sendThreadCommand(draft.EnvironmentId, threadId, command)),
    ServerError,
  );
  if (failure) {
    if (deletes) yield* afterDelete(draft, threadId, null);
    return failure;
  }
  if (command.Kind === "delete") yield* withdrawUndo(draft, threadId);
  yield* withdrawOvertaken(draft, threadId, command.Kind);
  if (undo !== null) yield* offerUndo(draft, undo);
  if (deletes) {
    yield* forgetSession(draft, threadId);
    yield* afterDelete(draft, threadId, next);
  }
  return null;
}

/** Sends a thread command; a refusal shows as a toast, and the result says whether it went through. */
export const threadCommand = action(function* threadCommand(
  draft: IEnvironment,
  threadId: string,
  command: IThreadCommand,
): OpenGenerator<boolean> {
  const failure = yield* tryThreadCommand(draft, threadId, command);
  if (failure === null) return true;
  yield* toastFailure(COMMAND_FAILURES[command.Kind] ?? "That didn't work", failure);
  return false;
});

/** An unarchive or delete from the Archive page, which reads the archive again once it's taken. */
export const archivedThreadCommand = action(function* archivedThreadCommand(
  draft: IEnvironment,
  threadId: string,
  kind: "unarchive" | "delete",
): OpenGenerator {
  if (!(yield* threadCommand(draft, threadId, { Kind: kind }))) return;
  const page = draft.Local.ArchivePage;
  if (page !== null) yield* handOff(loadArchived(page));
});

// Follows the reorder-pinned plan in apps/web/src/components/Sidebar.tsx, which writes the moved
// thread's key between its new neighbours, or respreads the keys when they leave no room.
/** Moves a pinned thread to its place in `order`, the pinned threads it now sits among. */
export const reorderPin = action(function* reorderPin(
  draft: IEnvironment,
  threadId: string,
  order: string[],
): OpenGenerator {
  const keysById = new Map(
    Object.values(draft.Replica.Shell.Threads)
      .filter((thread) => thread.pinnedAt != null)
      .map((thread) => [thread.id, thread.pinOrderKey] as const),
  );
  const writes = planPinnedReorder({ orderedIds: order, keysById, movedId: threadId });
  for (const write of writes) {
    if (!(yield* threadCommand(draft, write.id, { Kind: "reorderPin", OrderKey: write.orderKey })))
      return;
  }
});

// Follows attemptSettle and planForwardNavigation in apps/web/src/components/Sidebar.tsx.
/** Settles a thread and, when it's the open one, moves on to the next unparked row or a new thread. */
export const settleThread = action(function* settleThread(
  draft: IEnvironment,
  threadId: string,
): OpenGenerator {
  yield* settleThreads(draft, [threadId]);
});

// Follows settleThreads in apps/web/src/components/Sidebar.tsx, whose co-settling threads the
// open one's move skips.
export const settleThreads = action(function* settleThreads(
  draft: IEnvironment,
  threadIds: string[],
): OpenGenerator {
  const unsettled = threadIds.filter(
    (id) => draft.Replica.Shell.Threads[id]?.settledOverride !== "settled",
  );
  for (const failure of yield* parkThreads(draft, unsettled, { Kind: "settle" }))
    yield* toastFailure("Failed to settle thread", failure);
});

// Follows attemptSnooze and snoozeThreads in apps/web/src/components/Sidebar.tsx.
/** Snoozes threads, moving on from the open one, and reports a batch's refusals in one toast. */
export const snoozeThreads = action(function* snoozeThreads(
  draft: IEnvironment,
  threadIds: string[],
  until: string,
): OpenGenerator {
  const failures = yield* parkThreads(draft, threadIds, { Kind: "snooze", Until: until });
  const [first] = failures;
  if (first === undefined) return;
  const count = failures.length;
  yield* toastFailure(
    threadIds.length === 1
      ? "Failed to snooze thread"
      : count === threadIds.length
        ? "Failed to snooze threads"
        : `Failed to snooze ${count} ${count === 1 ? "thread" : "threads"}`,
    first,
  );
});

// Follows the bulk delete of handleMultiSelectContextMenu in apps/web/src/components/Sidebar.tsx.
/** Deletes the selected threads and reports the refusals in one toast. */
export const deleteThreads = action(function* deleteThreads(
  draft: IEnvironment,
  threadIds: string[],
): OpenGenerator {
  let first: ServerError | null = null;
  for (const threadId of threadIds) {
    const failure = yield* tryThreadCommand(draft, threadId, { Kind: "delete" }, threadIds);
    first ??= failure;
  }
  if (first !== null) yield* toastFailure("Failed to delete threads", first);
});

/** Sends a settle or snooze to each thread, moves on once the open one is parked, and returns the refusals. */
function* parkThreads(
  draft: IEnvironment,
  threadIds: string[],
  command: Extract<IThreadCommand, { Kind: "settle" | "snooze" }>,
): OpenGenerator<ServerError[]> {
  const openId = draft.Local.SelectedThreadId;
  const advance =
    openId !== null && threadIds.includes(openId)
      ? yield* candidatesAfterParking(draft, openId, new Set(threadIds))
      : null;
  const failures: ServerError[] = [];
  for (const threadId of threadIds) {
    const failure = yield* tryThreadCommand(draft, threadId, command);
    if (failure !== null) {
      failures.push(failure);
      continue;
    }
    if (threadId !== openId || advance === null) continue;
    if (draft.Local.SelectedThreadId !== threadId) continue;
    const { Parked } = yield* select(sidebarStops, draft);
    const next = advance.Candidates.find(
      (id) => draft.Replica.Shell.Threads[id] !== undefined && !Parked.includes(id),
    );
    yield* moveOn(draft, next ?? (yield* freshDraft(draft, advance.ProjectId)));
  }
  return failures;
}

/** Replaces a thread that left the active list. A page over it stays, and only what it covers changes. */
export function* moveOn(draft: IEnvironment, threadId: string): ActionGenerator {
  if (draft.Local.View === null) {
    yield* selectThread(draft, threadId);
    return;
  }
  yield* placeThread(draft, threadId);
  yield* syncAddress(draft, false);
}

/** Fixed before the command; the move picks among them after it, as others may have parked some. */
function* candidatesAfterParking(
  draft: IEnvironment,
  threadId: string,
  parking: ReadonlySet<string>,
): ActionGenerator<{ Candidates: string[]; ProjectId: string } | null> {
  const thread = draft.Replica.Shell.Threads[threadId];
  if (thread === undefined) return null;
  const { Order, Parked } = yield* select(sidebarStops, draft);
  const index = Order.indexOf(threadId);
  const candidates =
    index === -1
      ? []
      : [...Order.slice(index + 1), ...Order.slice(0, index)].filter(
          (id) => !parking.has(id) && !Parked.includes(id),
        );
  return { Candidates: candidates, ProjectId: thread.projectId };
}

// Follows archiveThread in apps/web/src/hooks/useThreadActions.ts.
/** Archives a thread and offers to undo it; the open one gives way to a new thread in its project. */
export const archiveThread = action(function* archiveThread(
  draft: IEnvironment,
  threadId: string,
): OpenGenerator {
  const projectId = draft.Replica.Shell.Threads[threadId]?.projectId;
  const wasOpen = draft.Local.SelectedThreadId === threadId;
  if (!(yield* threadCommand(draft, threadId, { Kind: "archive" }))) return;
  let place: string | null = null;
  if (wasOpen && projectId !== undefined && draft.Local.SelectedThreadId === threadId) {
    place = yield* freshDraft(draft, projectId);
    yield* moveOn(draft, place);
  }
  yield* offerUndo(draft, { Action: "archive", ThreadId: threadId, Place: place, Steps: [] });
});

// Follows the regenerate-title actions in apps/web/src/components/Sidebar.tsx and
// useThreadActionMenu.ts, which skip a thread whose title is already regenerating.
export const regenerateTitles = action(function* regenerateTitles(
  draft: IEnvironment,
  threadIds: string[],
): OpenGenerator {
  const requests: ITitleRequest[] = [];
  for (const threadId of threadIds) {
    const row = draft.Replica.Shell.Threads[threadId];
    if (row === undefined || row.titleRegeneration != null) continue;
    const requestId = yield* generateGuid();
    const refusal = yield* tryThreadCommand(draft, threadId, {
      Kind: "regenerateTitle",
      RequestId: requestId,
    });
    requests.push(titleRequest(threadId, requestId, refusal?.message));
  }
  if (requests.length > 0) yield* handOff(trackTitleRegenerations(draft.Replica.Shell, requests));
});

/** The shortcut's toggle: un-settles the open thread when it's settled, else settles and moves on. */
export const toggleSettleOpenThread = action(function* toggleSettleOpenThread(
  draft: IEnvironment,
): OpenGenerator {
  const threadId = draft.Local.SelectedThreadId;
  const thread = threadId === null ? undefined : draft.Replica.Shell.Threads[threadId];
  if (thread === undefined) return;
  if (thread.settledOverride === "settled")
    yield* threadCommand(draft, thread.id, { Kind: "unsettle" });
  else yield* settleThread(draft, thread.id);
});

function* sendProjectCommand(
  environmentId: string,
  projectId: string,
  command: IProjectCommand,
): OpenGenerator {
  yield* open(
    withCommandId((commandId) =>
      projectCommandEffect({
        EnvironmentId: environmentId,
        ProjectId: projectId,
        CommandId: commandId,
        Command: command,
      }),
    ),
  );
}

// Follows the project failure toasts in apps/web/src/components/settings/ProjectSettingsPanel.tsx,
// apps/web/src/hooks/useProjectGroupUpdate.ts and useRemoveClonedProject.ts.
const PROJECT_FAILURES: Partial<Record<IProjectCommand["Kind"], string>> = {
  pin: "Failed to pin project",
  unpin: "Failed to unpin project",
  archive: "Failed to archive project",
  unarchive: "Failed to unarchive project",
  rename: "Failed to rename project",
  icon: "Failed to update project icon",
  trackFolder: "Failed to add folder",
  untrackFolder: "Failed to remove folder",
  delete: "Failed to remove project",
};

export const projectCommand = action(function* projectCommand(
  draft: IEnvironment,
  projectId: string,
  command: IProjectCommand,
): OpenGenerator<boolean> {
  const [failure] = yield* attempt(
    sendProjectCommand(draft.EnvironmentId, projectId, command),
    ServerError,
  );
  if (failure) {
    yield* toastFailure(PROJECT_FAILURES[command.Kind] ?? "That didn't work", failure);
    return false;
  }
  if (command.Kind !== "delete") return true;
  for (const threadId of draftsIn(draft, projectId)) yield* forgetSession(draft, threadId);
  yield* landElsewhere(draft, projectId);
  return true;
});

/** The unsent new threads of a project, opened since the page loaded or not. */
function draftsIn(draft: IEnvironment, projectId: string): string[] {
  const { Drafts: drafts, ThreadSessions: sessions } = draft.Local;
  const opened = Object.values(sessions).filter(
    (session) => session.NewThreadProjectId === projectId,
  );
  const unopened = drafts.Stored.filter(
    (held) => held.ProjectId === projectId && sessions[held.ThreadId] === undefined,
  );
  return [...opened, ...unopened].map((held) => held.ThreadId);
}

// Follows removeMembers in apps/web/src/components/settings/ProjectSettingsPanel.tsx.
export const removeProject = action(
  function* removeProject(
    draft: IEnvironment,
    projectId: string,
    confirmed: { ExpectedThreadIds?: string[]; SnapshotSequence?: number } = {},
  ): OpenGenerator<string | null> {
    // Read before the wait: the shell stream can remove the project's rows while it runs.
    const threadIds = new Set<string>(
      Object.values(draft.Replica.Shell.Threads)
        .filter((thread) => thread.projectId === projectId)
        .map((thread) => thread.id),
    );
    for (const threadId of draftsIn(draft, projectId)) threadIds.add(threadId);
    const [failure] = yield* attempt(
      sendProjectCommand(draft.EnvironmentId, projectId, {
        Kind: "delete",
        Force: true,
        ...confirmed,
      }),
      ServerError,
    );
    if (failure) return failure.message;
    for (const threadId of threadIds) yield* forgetSession(draft, threadId);
    yield* landElsewhere(draft, projectId);
    return null;
  },
  { whileRunning: "ignore" },
);

// Follows "Unable to reveal file" in apps/web/src/components/chat/MarkdownFileLink.tsx.
export const openInFileManager = action(function* openInFileManager(
  draft: IEnvironment,
  path: string,
  reveal = false,
  failureTitle = "Unable to reveal file",
): OpenGenerator {
  const [failure] = yield* attempt(
    open(
      openInFileManagerEffect({ EnvironmentId: draft.EnvironmentId, Path: path, Reveal: reveal }),
    ),
    ServerError,
  );
  if (failure) yield* toastFailure(failureTitle, failure);
});

// Follows "Unable to open file" in apps/web/src/components/chat/MarkdownFileLink.tsx.
export const openInEditor = action(function* openInEditor(
  draft: IEnvironment,
  path: string,
  projectRoot: string | null,
  failureTitle = "Unable to open file",
  exact = false,
): OpenGenerator {
  const stored = draft.Local.Editor;
  const [failure, opened] = yield* attempt(
    open(
      openInEditorEffect({
        EnvironmentId: draft.EnvironmentId,
        Path: path,
        ...(exact ? { Exact: true } : {}),
        ProjectRoot: projectRoot,
        Stored: stored,
      }),
    ),
    ServerError,
  );
  if (failure) {
    yield* toastFailure(failureTitle, failure);
    return;
  }
  if (opened !== stored && draft.Local.Editor === stored) yield* preferEditor(draft, opened);
});

export const preferEditor = action(function* preferEditor(
  draft: IEnvironment,
  editor: string,
): ActionGenerator {
  draft.Local.Editor = editor;
  yield* storeEditorEffect({ Editor: editor });
});

/** Whether editors and file managers open on this client's machine, as stock decides it. */
export function* openMode(draft: IEnvironment): SelectorGenerator<IRemoteOpenMode> {
  return remoteOpenMode(draft.Hostname, draft.Replica.Config?.remoteOpenTargets);
}

/** The editors that open files here: the server's own, or this machine's through a link. */
export function* editors(draft: IEnvironment): SelectorGenerator<IEditors> {
  const available =
    (yield* select(openMode, draft)) === "remote-links"
      ? remoteEditors()
      : (draft.Replica.Config?.availableEditors ?? []);
  return editorChoices(available, draft.Local.Editor);
}

// Follows handleAddProjectForEnvironment in apps/web/src/components/CommandPalette.tsx.
export const addFolder = action(
  function* addFolder(draft: IEnvironment, workspaceRoot: string): OpenGenerator<string | null> {
    const existing = findProjectByPath(Object.values(draft.Replica.Shell.Projects), workspaceRoot);
    const created = existing === undefined;
    const archived = existing?.archivedAt != null;
    const projectId = existing?.id ?? (yield* generateGuid());
    const shownBefore = yield* select(shownPlace, draft);
    const command: IProjectCommand | null = created
      ? {
          Kind: "create",
          Title: inferProjectTitleFromPath(workspaceRoot),
          WorkspaceRoot: workspaceRoot,
        }
      : archived
        ? { Kind: "unarchive" }
        : null;
    if (command !== null) {
      const [failure] = yield* attempt(
        sendProjectCommand(draft.EnvironmentId, projectId, command),
        ServerError,
      );
      if (failure) return failure.message;
    }
    const project = draft.Replica.Shell.Projects[projectId];
    if (!created && project === undefined) {
      return "This project was removed while it was being added.";
    }
    // Follows captureProjectOpen in apps/web/src/components/CommandPalette.tsx.
    if ((yield* select(shownPlace, draft)) !== shownBefore) return null;
    const latest =
      project === undefined || created
        ? null
        : getLatestThreadForProject(
            Object.values(draft.Replica.Shell.Threads).map(toSortableThread),
            project.id,
            "updated_at",
          );
    if (latest !== null && latest.settledOverride !== "settled")
      yield* selectThread(draft, latest.id);
    else yield* newThread(draft, projectId);
    return null;
  },
  { whileRunning: "ignore" },
);

// Follows submitAddProjectCloneFlow in apps/web/src/components/CommandPalette.tsx.
export const cloneProject = action(
  function* cloneProject(
    draft: IEnvironment,
    remoteUrl: string,
    destinationPath: string,
  ): OpenGenerator<string | null> {
    const environmentId = draft.EnvironmentId;
    const projectId = yield* generateGuid();
    const shownBefore = yield* select(shownPlace, draft);
    const refusal = yield* open(
      startCloneEffect({
        EnvironmentId: environmentId,
        ProjectId: projectId,
        Title: inferProjectTitleFromPath(destinationPath),
        RemoteUrl: remoteUrl,
        DestinationPath: destinationPath,
      }),
    );
    if (refusal !== null) return refusal;
    if ((yield* select(shownPlace, draft)) === shownBefore) yield* newThread(draft, projectId);
    return null;
  },
  { whileRunning: "ignore", redactArgs: true },
);

// Follows useNewProject in apps/web/src/hooks/useNewProject.ts.
export const newProject = action(
  function* newProject(
    draft: IEnvironment,
    name: string,
  ): OpenGenerator<{ Error: string } | INewProject> {
    const environmentId = draft.EnvironmentId;
    const shownBefore = yield* select(shownPlace, draft);
    const [failure, created] = yield* attempt(
      open(newProjectEffect({ EnvironmentId: environmentId, Name: name })),
      ServerError,
    );
    if (failure) return { Error: failure.message };
    if ((yield* select(shownPlace, draft)) === shownBefore)
      yield* newThread(draft, created.ProjectId);
    return created;
  },
  { whileRunning: "ignore" },
);

export const AddingProject = [addFolder, cloneProject, newProject];

export const cloneControl = action(function* cloneControl(
  draft: IEnvironment,
  projectId: string,
  kind: "cancel" | "retry",
): OpenGenerator {
  const environmentId = draft.EnvironmentId;
  const [failure] = yield* attempt(
    open(cloneControlEffect({ EnvironmentId: environmentId, ProjectId: projectId, Kind: kind })),
    ServerError,
  );
  if (failure)
    // Follows runCloneAction in apps/web/src/components/ProjectCloneToastCoordinator.tsx.
    yield* toastFailure(
      kind === "cancel" ? "Failed to cancel clone" : "Failed to retry clone",
      failure,
    );
});

export function* selectedOpenThread(draft: IEnvironment): SelectorGenerator<IOpenThread | null> {
  const id = draft.Local.SelectedThreadId;
  return id === null ? null : (draft.Replica.OpenThreads[id] ?? null);
}

export function* selectedDraftSession(
  draft: IEnvironment,
): SelectorGenerator<IThreadSession | null> {
  const id = draft.Local.SelectedThreadId;
  const session = id === null ? undefined : draft.Local.ThreadSessions[id];
  return session?.NewThreadProjectId == null ? null : session;
}

export interface IPanelShortcuts extends IPanels {
  SessionId: Id<IThreadSession>;
  /** The project's scripts, or none where this session can't run them. */
  Scripts: readonly ProjectScript[];
}

/** Null while no thread view is on screen. */
export function* panelShortcuts(draft: IEnvironment): SelectorGenerator<IPanelShortcuts | null> {
  const id = yield* visibleThreadId(draft);
  if (id === null) return null;
  const session = draft.Local.ThreadSessions[id];
  if (session === undefined) return null;
  if (session.NewThreadProjectId === null && draft.Replica.OpenThreads[id] === undefined)
    return null;
  const shown = yield* select(panels, session);
  const scripts = sessionGrantsScope(draft.Session, AuthTerminalOperateScope)
    ? yield* select(threadScripts, session)
    : [];
  return { SessionId: session.$Id, Scripts: scripts, ...shown };
}

export function* currentProjectId(draft: IEnvironment): SelectorGenerator<string | null> {
  const id = draft.Local.SelectedThreadId;
  if (id === null) return null;
  return threadProjectId(draft.Replica, id, draft.Local.ThreadSessions[id]?.NewThreadProjectId);
}

/** The thread the command palette and the thread shortcuts act on. As in stock, the Workflows, Issues and Pull requests pages have none. */
export function* commandThreadId(draft: IEnvironment): SelectorGenerator<string | null> {
  const kind = draft.Local.View?.Kind;
  return kind === "workflows" || kind === "issues" || kind === "pulls"
    ? null
    : draft.Local.SelectedThreadId;
}

/** The open thread's session when it has subagents for its panel to list. */
export function* subagentsHost(draft: IEnvironment): SelectorGenerator<Id<IThreadSession> | null> {
  const host = draft.Local.ThreadSessions[(yield* commandThreadId(draft)) ?? ""];
  if (host === undefined) return null;
  return (yield* select(subagentsTab, host)).Available ? host.$Id : null;
}

/** The user's keybindings, merged with the defaults by the server. */
export function* keybindings(draft: IEnvironment): SelectorGenerator<ResolvedKeybindingsConfig> {
  const held = draft.Replica.Config?.keybindings as unknown as
    | ResolvedKeybindingsConfig
    | undefined;
  return held ?? DEFAULT_RESOLVED_KEYBINDINGS;
}

export function* addProjectSettings(
  draft: IEnvironment,
): SelectorGenerator<IAddProjectSettings | null> {
  const config = draft.Replica.Config;
  return config === null ? null : addProjectSettingsOf(config);
}

export function* activeProjects(draft: IEnvironment): SelectorGenerator<IWireProject[]> {
  return Object.values(draft.Replica.Shell.Projects).filter(
    (project) => project.archivedAt == null,
  );
}

export function* currentProjectRoot(draft: IEnvironment): SelectorGenerator<string | null> {
  const projectId = yield* currentProjectId(draft);
  return projectId === null
    ? null
    : (draft.Replica.Shell.Projects[projectId]?.workspaceRoot ?? null);
}

function losePane(draft: IEnvironment, threadId: string) {
  const { WorkflowsPage } = draft.Local;
  if (WorkflowsPage !== null && workflowThreadId(draft) === threadId)
    WorkflowsPage.LostPane = threadId;
}

export const EnvironmentReceiver = receiver("EnvironmentReceiver", {
  *"Shell/Notify"(draft: IEnvironment, { Notes }) {
    const inApp = draft.Local.ClientSettings?.inAppNotificationsEnabled === true;
    const visible = yield* select(visibleThreadId, draft);
    for (const note of Notes) {
      const viewing = note.ThreadId === visible;
      yield* resource(draft, "Notify/Device").show({ ...note, InApp: inApp, Viewing: viewing });
    }
  },
  *"Shell/Visited"(draft, { ThreadIds }) {
    yield* resource(draft, "Notify/Device").visited(ThreadIds);
  },
  *"Thread/Deleted"(draft, { ThreadId }) {
    losePane(draft, ThreadId);
    delete draft.Replica.OpenThreads[ThreadId];
    yield* forgetSession(draft, ThreadId);
    yield* landAfterLoss(draft, ThreadId);
  },
  *"Workflows/Picked"(draft, picked) {
    const { View } = draft.Local;
    if (View?.Kind !== "workflows" || shownPane(View) === null) return;
    yield* showPane(draft, picked.RunId === null ? null : { ...picked });
  },
  *"PagePanel/Changed"(draft) {
    const { View, IssuesPage, PullRequestsPage } = draft.Local;
    if (View?.Kind === "issues" && IssuesPage !== null) View.Selected = selectedIssue(IssuesPage);
    else if (View?.Kind === "pulls" && PullRequestsPage !== null)
      View.Selected = selectedPull(PullRequestsPage);
    else return;
    yield* syncAddress(draft, false);
  },
  *"Guide/Follow"(draft, held) {
    yield* followGuide(draft, held);
  },
  *"Guide/Arrived"(draft, { Reference }) {
    yield* showTour(draft, Reference);
  },
  *"Guide/Settled"(draft, held) {
    yield* tellOfGuide(draft, held);
  },
  *"Issue/Written"(draft) {
    const { IssuesPage } = draft.Local;
    if (IssuesPage?.Shown === true) yield* handOff(readIssues(IssuesPage, false));
  },
  // Follows ThreadRouteView in apps/web/src/components/ThreadRouteView.tsx, which leaves a
  // missing thread for home, replacing its address.
  *"Thread/Missing"(draft, { ThreadId }) {
    const placed = placedThreads(draft).has(ThreadId);
    losePane(draft, ThreadId);
    yield* closeThread(draft, ThreadId);
    yield* dropFromPanels(draft, ThreadId);
    if (draft.Local.SelectedThreadId === ThreadId) {
      draft.Local.SelectedThreadId = null;
      yield* syncAddress(draft, false);
    }
    // A row the shell still holds as asking for approval would reopen the missing thread for ever.
    if (placed) yield* followLive(draft);
    yield* dropCopy(draft, ThreadId);
    yield* landAfterLoss(draft, ThreadId);
  },
  *"Thread/RequestsSettled"(draft, { ThreadId, PendingIds, UnansweredIds }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(settleQuestions(session, PendingIds, UnansweredIds));
    yield* rememberCompactionDismissal(draft, ThreadId);
  },
  *"Thread/TurnsChanged"(draft, { ThreadId }) {
    yield* followToolCalls(draft, ThreadId);
    // A thread's script, which names its workflow's parent, is only here once it's read.
    const thread = draft.Replica.OpenThreads[ThreadId];
    const placed = placedThreads(draft);
    const parentId =
      thread === undefined || !placed.has(ThreadId) ? null : workflowParentId(thread);
    if (parentId !== null && !placed.has(parentId)) yield* openStream(draft, parentId);
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session === undefined) return;
    if (Object.keys(session.QueuedEdits).length > 0) yield* handOff(settleQueuedEdits(session));
    if (session.UnansweredSend !== undefined) yield* handOff(settleSend(session));
    yield* handOff(followBackgroundWork(session));
    yield* handOff(checkWorkspace(session));
    yield* handOff(followToolDetails(session));
    yield* handOff(followPanels(draft));
  },
  *"Thread/ItemRevised"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(followToolDetails(session));
  },
  *"Thread/ErrorChanged"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(checkWorkspace(session));
  },
  *"Thread/Synchronized"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session === undefined) return;
    yield* handOff(loadPlace(session));
    yield* showSought(session);
  },
  *"Thread/WorkArrived"(draft) {
    yield* handOff(followPanels(draft));
  },
  *"Thread/CheckoutChanged"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session === undefined) return;
    yield* handOff(checkWorkspace(session));
    yield* handOff(followCheckout(session));
    yield* handOff(followServerTerminals(session.Terminal));
  },
  *"Thread/WorkspaceChanged"(draft, { ThreadId }) {
    yield* followToolCalls(draft, ThreadId);
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session === undefined) return;
    session.FilesRevision = (session.FilesRevision ?? 0) + 1;
    yield* handOff(followChanges(session));
    yield* handOff(followBackgroundWork(session));
    const { Right, Dialog } = session.Panels;
    if (Dialog.Open || Right.Surfaces.some((surface) => surface.Kind !== "thread"))
      yield* handOff(followWorkspace(session));
  },
  *"File/KindRead"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(followFileKind(session));
  },
  *"Diff/PatchesRead"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(followDiffNotes(session));
  },
  *"Shell/ProjectsChanged"(draft) {
    yield* closeFilteredNotifications(draft);
    yield* land(draft);
    const session = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
    if (session === undefined) return;
    yield* handOff(followCheckout(session));
    yield* handOff(followServerTerminals(session.Terminal));
  },
  *"Details/ChangesMoved"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(followChanges(session));
  },
  *"Details/HeadRead"(draft, { ThreadId, IsRepo, RefName }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined && session.Workspace !== null)
      yield* handOff(readHead(session, IsRepo, RefName));
    yield* handOff(followPanels(draft));
  },
  *"Draft/BranchMoved"(draft, { ThreadId, Branch, WorktreePath }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(moveDraftBranch(session, Branch, WorktreePath));
  },
  *"Details/Pinned"(draft, { Open }) {
    yield* setPreferences(draft, { DetailsOpen: Open });
  },
  *"Diff/DefaultScope"(draft, { Scope }) {
    yield* setPreferences(draft, { DiffScope: Scope });
  },
  *"Diff/IgnoreWhitespace"(draft, { Ignore }) {
    draft.Local.IgnoreWhitespace = Ignore;
    const session = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
    if (session !== undefined) yield* handOff(followWhitespace(session));
  },
  *"Script/Run"(draft, { ProjectId, ScriptId }) {
    const held = draft.Local.Preferences.LastScripts;
    if (held[ProjectId] !== ScriptId)
      yield* setPreferences(draft, { LastScripts: { ...held, [ProjectId]: ScriptId } });
  },
  *"File/Saved"(draft, { File, Contents }) {
    yield* fileSaved(draft, File, Contents);
  },
  *"File/SaveFailed"(draft, { File, Message }) {
    yield* fileSaveFailed(draft, File, Message);
  },
  *"Side/Placed"(draft) {
    yield* followLive(draft);
    yield* saveShownFile(draft);
  },
  *"Terminal/TabChanged"(draft, { ThreadId, ClosedHere }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(followTerminalTab(session, ClosedHere));
  },
  *"Terminal/ShellLeft"(draft, { ThreadId, TerminalId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(closeShell(session.Terminal, TerminalId));
  },
  *"Browser/TabsChanged"(draft, { ThreadId, Openers, Revealed }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(followBrowserTabs(session, Openers, Revealed));
  },
  *"Devices/Stopped"(draft, { HostId, DeviceId }) {
    const surfaceId = deviceSurfaceId({ HostId, DeviceId });
    for (const session of Object.values(draft.Local.ThreadSessions))
      yield* handOff(dropDevice(session, surfaceId));
  },
  *"Devices/Watched"(draft, { Opened }) {
    for (const opened of Opened) {
      const device = draft.Local.Devices.State?.devices.find(
        (one) => one.hostId === opened.hostId && one.id === opened.deviceId,
      );
      if (device === undefined) continue;
      const session = yield* sessionOf(draft, opened.threadId);
      yield* handOff(showOpenedDevice(session, { ...device }, opened.openedAs ?? device.id));
    }
    yield* followDeviceTabs(draft);
  },
  *"Browser/DeviceLanded"(draft) {
    yield* followDeviceTabs(draft);
  },
  *"Panel/TabsClosed"(draft, { Tabs }) {
    yield* rememberClosed(draft, Tabs);
  },
  *"Side/Closed"(draft, { ThreadId }) {
    if (yield* isDiscardable(draft, ThreadId)) yield* handOff(discardSideChat(draft, ThreadId));
  },
  *"Git/StatusFollowed"(draft) {
    yield* handOff(reportActivity(draft));
  },
  *"Thread/RewindProgress"(draft, { ThreadId }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(checkRewind(session));
  },
  *"Thread/Forked"(draft, { ThreadId }) {
    yield* selectThread(draft, ThreadId);
  },
  *"Thread/MergedBack"(draft, { ThreadId }) {
    yield* selectThread(draft, ThreadId);
  },
  *"Shell/ThreadsArrived"(draft) {
    yield* answerShellRowWaits(draft, false);
    for (const session of Object.values(draft.Local.ThreadSessions)) {
      if (!startedOnServer(draft, session.ThreadId)) continue;
      delete session.Launched;
      if (session.NewThreadProjectId !== null) yield* handOff(settleSend(session));
    }
  },
  *"Shell/ThreadsChanged"(draft) {
    yield* handOff(followPanels(draft));
  },
  *"Shell/ChildApprovalsChanged"(draft) {
    yield* followLive(draft);
  },
  *"Shell/Synchronized"(draft) {
    yield* readStoredDrafts(draft);
    yield* releaseLinks(draft);
    yield* land(draft);
    yield* handOff(loadShellRow(draft));
    yield* handOff(fillSettled(draft));
    for (const session of Object.values(draft.Local.ThreadSessions))
      yield* handOff(followFamily(session));
  },
  *"Shell/SettledChanged"(draft) {
    yield* handOff(fillSettled(draft));
  },
  *"Shell/OlderFound"(draft, { Rows }) {
    yield* holdOlderRows(draft.Replica.Shell, Rows);
  },
  *"Shell/ThreadsDropped"(draft) {
    yield* forgetDiscarded(draft);
    for (const thread of Object.values(draft.Replica.OpenThreads))
      yield* handOff(lookUpLineageTitles(thread));
  },
  *"Thread/Expired"(draft, { ThreadId }) {
    if (!(yield* isLive(draft, ThreadId))) yield* closeThread(draft, ThreadId);
  },
  *"Stream/Awaited"(draft, { ThreadId }) {
    yield* openStream(draft, ThreadId);
  },
  *"Stream/WaitEnded"(draft) {
    yield* followLive(draft);
  },
  *"Draft/RecordAdded"(draft, { ThreadId, Text, Cursor }) {
    const edited = { Text, Start: Cursor, End: Cursor };
    yield* handOff(editDictation(draft.Local.Dictation, ThreadId, edited));
  },
  *"SideChat/Requested"(draft, message) {
    yield* handOff(startSideChat(draft, { ...message }));
  },
  *"Dictation/Commit"(draft, { ThreadId, Field, Submit, Spoken, Mode, Approvals, Follow }) {
    if (Field !== null && isPanelField(Field)) {
      if (panelText(draft, Field) === null)
        yield* handOff(refuseTranscript(draft.Local.Dictation, ThreadId, Field));
      else yield* handOff(applyPanelTranscript(draft, Field, Spoken, Submit));
      return;
    }
    const session = draft.Local.ThreadSessions[ThreadId];
    const gone =
      session === undefined ||
      (Field !== null && (yield* select(fieldText(Field), session)) === null);
    if (gone) yield* handOff(refuseTranscript(draft.Local.Dictation, ThreadId, Field));
    else if (Field !== null) yield* handOff(applyFieldTranscript(session, Field, Spoken, Submit));
    else yield* handOff(applyTranscript(session, Spoken, Mode, Approvals, Follow));
  },
  *"Dictation/Attached"(draft, { ThreadId, Mode, Approvals, Follow }) {
    const session = draft.Local.ThreadSessions[ThreadId];
    if (session !== undefined) yield* handOff(sendMessage(session, Mode, Approvals, Follow));
  },
  *"Send/Left"(draft, message) {
    yield* leaveSent(draft, message);
  },
  *"Send/Settled"(draft, message) {
    yield* arriveSent(draft, message);
  },
  *"Thread/Started"(draft, { ThreadId }) {
    if (draft.Local.SelectedThreadId !== ThreadId) return;
    yield* followLive(draft);
    yield* syncAddress(draft, false);
  },
  *"Thread/ModelsSent"(draft, launch) {
    yield* handOff(startModels(draft, launch));
  },
});

const reportKeybindings = action(function* reportKeybindings(
  draft: IEnvironment,
  issues: readonly IConfigIssue[],
  source: "snapshot" | "update",
): ActionGenerator {
  const config = draft.Replica.Config;
  if (config === null) return;
  yield* resource(draft, "Keybindings/Warning").report(
    issues,
    source,
    config.keybindingsConfigPath,
    config.availableEditors.length > 0,
  );
});

export const Config = action(function* Config(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Server/Config">,
): OpenGenerator {
  if (!isEnded(message)) {
    const guides = () => draft.Replica.Config?.settings.reviewGuidesEnabled === true;
    const guided = guides();
    applyConfigEvent(draft, message.Item);
    if (!guided && guides()) yield* followGuides(draft);
    yield* followUsageScan(draft);
    yield* followDeviceTabs(draft);
    const item = message.Item;
    if (item.type === "snapshot" || item.type === "environmentThemesUpdated")
      yield* followPublishedThemes(draft);
    if (
      item.type === "snapshot" ||
      item.type === "settingsUpdated" ||
      item.type === "environmentThemesUpdated"
    )
      yield* handOff(followDefaultTheme(draft));
    yield* followWorkflows(draft);
    if (item.type === "snapshot" || item.type === "settingsUpdated") yield* followTools(draft);
    if (item.type === "snapshot") {
      yield* releaseLinks(draft);
      yield* land(draft);
      yield* followMaintenance(draft);
      yield* followDiagnostics(draft);
      yield* handOff(followPanels(draft));
      const { IssuesPage, PullRequestsPage } = draft.Local;
      if (IssuesPage?.Shown === true) yield* handOff(openIssues(IssuesPage, true));
      if (PullRequestsPage?.Shown === true && !(yield* inFlight(readList, PullRequestsPage)))
        yield* handOff(openPulls(PullRequestsPage));
    }
    // A file already invalid when the app connects arrives in the snapshot, not as a reload.
    const issues =
      item.type === "keybindingsUpdated"
        ? item.payload.issues
        : item.type === "snapshot"
          ? item.config.issues
          : null;
    if (issues !== null) {
      yield* handOff(
        reportKeybindings(draft, issues, item.type === "snapshot" ? "snapshot" : "update"),
      );
    }
  }
  // A batch this action failed on would fail again on every reopen.
  else if (message.$Ended.reason !== "action-failed") {
    yield* startTimer(ConfigReopen, draft, { everyMs: CONFIG_REOPEN_MS });
  }
});

export const ConfigReopen = action(function* runConfigReopen(draft: IEnvironment): ActionGenerator {
  yield* stopTimer(ConfigReopen, draft);
  yield* openConfigStream(draft);
});

export const TerminalList = action(function* TerminalList(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Terminal/List">,
): ActionGenerator {
  draft.Replica.Terminals = isEnded(message)
    ? null
    : yield* applyTerminalEvent(draft.Replica.Terminals, message.Item);
  const session = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (session !== undefined) yield* handOff(followServerTerminals(session.Terminal));
});

/** Takes a changed session: what follows a permission starts or stops, and the open page reads again. */
export const Grant = action(function* Grant(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Session/Grant">,
): ActionGenerator {
  if (isEnded(message)) return;
  if (JSON.stringify(message.Session) === JSON.stringify(draft.Session)) return;
  const listed = sessionGrantsScope(draft.Session, AuthTerminalReadScope);
  draft.Session = message.Session;
  draft.Local.ScriptEdits.MayBind = sessionGrantsScope(message.Session, AuthSettingsWriteScope);
  if (!listed) yield* openTerminalList(draft);
  else if (!sessionGrantsScope(message.Session, AuthTerminalReadScope)) {
    yield* closeResource(draft, "Terminal/List");
    draft.Replica.Terminals = null;
  }
  yield* handOff(loadPages(draft));
});

export const Device = action(function* Device(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Notify/Device">,
) {
  if (isEnded(message)) return;
  if ("OpenedGuide" in message) yield* handOff(openGuide(draft, message.OpenedGuide));
  else yield* handOff(selectThread(draft, message.Opened));
});

export const Warning = action(function* Warning(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Keybindings/Warning">,
) {
  if (isEnded(message)) return;
  yield* handOff(openInEditor(draft, message.Open, null, "Unable to open keybindings file"));
});

export const ShellWait = action(function* runShellWait(draft: IEnvironment): ActionGenerator {
  yield* stopTimer(ShellWait, draft);
  yield* answerShellRowWaits(draft, true);
});

export const History = action(function* History(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Device/History">,
) {
  if (!isEnded(message)) yield* handOff(followAddress(draft, message.Address));
});

named("Server", { Config, ConfigReopen });

named("Terminal", { List: TerminalList });

named("Session", { Grant });

named("Notify", { Device });

named("Keybindings", { Warning });

named("SideChat", { ShellWait });

named("Device", { History });

export const refreshFavicon = action(function* refreshFavicon(
  draft: IEnvironment,
  target: IProjectFaviconTarget,
  failedSrc: string,
): ActionGenerator {
  yield* resource(draft.Replica.Shell, "Project/Favicons").refresh(target, failedSrc);
});

export default createProvider<IEnvironment>("Environment");
