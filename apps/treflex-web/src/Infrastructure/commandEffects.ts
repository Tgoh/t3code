import type {
  AgentFeedbackAnswerInput,
  AssetResource,
  ModelCapabilities,
  PeerLinkRequestAnswerInput,
  ProjectIconOverride,
  ProjectTrackedFolder,
  SecretReference,
  SecretRequestAnswerInput,
  ServerProviderSkill,
  ServerProviderSlashCommand,
  ThreadHandoffOption,
} from "@t3tools/contracts";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import { defineEffect, generateGuid, type ActionGenerator, type Effect } from "treflex";

import type { INewWorktree } from "../draftWorkspace";
import type { IFileReadError, IPreviewText } from "../filePreview";
import type { IOlderCursor, IOlderRows } from "../olderSettled";
import type { IThreadGroup } from "../threadGroups";
import type { IIssueReference } from "./issues";
import type { IAnswer } from "./serverError";
import type { IWireProjection, IWireTurnItem } from "./wire";

export type IWireAttachment = Extract<
  IWireTurnItem,
  { type: "user_message" }
>["attachments"][number];
export type IWireMessageContext = NonNullable<IWireProjection["messages"][number]["context"]>;
export type IWireModelSelection = IWireProjection["thread"]["modelSelection"];
export type IWireRuntimeMode = IWireProjection["thread"]["runtimeMode"];
export type IWireInteractionMode = IWireProjection["thread"]["interactionMode"];
export type IApprovalDecision =
  | "accept"
  | "acceptForSession"
  | "acceptAlways"
  | "decline"
  | "cancel";

export type IDispatchMode = "auto" | "queue" | "steer" | "restart";

export interface IStartTurn {
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
  MessageId: string;
  Text: string;
  Context?: IWireMessageContext;
  Attachments: IWireAttachment[];
  ModelSelection: IWireModelSelection | null;
  RuntimeMode: IWireRuntimeMode;
  InteractionMode: IWireInteractionMode;
  DispatchMode: IDispatchMode | "start";
  /** The stopped run this turn continues, with no message of its own. */
  ContinuesRunId?: string;
  /** Starts a new provider session, which sees none of the thread's earlier messages. */
  FreshContext?: true;
  NewThread: {
    ProjectId: string;
    Title: string;
    Branch: string | null;
    WorktreePath: string | null;
    NewWorktree: INewWorktree | null;
    /** The thread group it joins. */
    Group?: IThreadGroup;
  } | null;
  /** Marks a `/compact` this client sent on its own before the user's message. */
  IdleCompaction?: "onReturn";
  /** Waits up to 15 seconds for a session rather than failing; only for a send that keeps its draft. */
  WaitForSession?: true;
}

export interface IStopThread {
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
}

export interface IForceStop {
  EnvironmentId: string;
  ThreadId: string;
  /** The run it's for, which the server refuses once a newer one starts, or null for whatever runs. */
  RunId: string | null;
}

export interface IForceStopped {
  Outcome: "killed" | "released" | "releasing" | "shared";
  /** How many other working threads the agent process serves. */
  SharedWith: number;
}

export interface IRespondRequest {
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
  RequestId: string;
  Decision: IApprovalDecision | null;
  Answers: Record<string, string | ReadonlyArray<string>> | null;
  /** Uploaded files sent with the answers, by question id. */
  Attachments?: Record<string, IWireAttachment[]>;
  Dismiss?: true;
  /** Why an approval is declined, for a provider that takes it. */
  Feedback?: string;
  /** The composer's pick, when a question answered by message goes to another instance. */
  ModelSelection?: IWireModelSelection;
}

export type IQueueOperation =
  | { Kind: "resume" }
  | { Kind: "cancel"; RunId: string }
  | { Kind: "start"; RunId: string }
  | { Kind: "steer"; RunId: string; TargetRunId: string }
  /** `BeforeRunId` is the message it moves in front of, or null for the end. */
  | { Kind: "reorder"; RunId: string; BeforeRunId: string | null }
  | { Kind: "edit"; RunId: string; Text: string; Attached?: IQueuedAttachments };

/** Everything attached to a queued message once its edit is saved. */
export interface IQueuedAttachments {
  MessageId: string;
  Files: IWireAttachment[];
  /** The message's context, without the records of attachments the edit took off. */
  Context?: IWireMessageContext;
}

export interface IQueueCommand {
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
  Operation: IQueueOperation;
}

export interface IRewind {
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
  TurnCount: number;
  RestoreFiles: boolean;
  Checkpoint: { Id: string; ScopeId: string } | null;
}

interface IRewindEffect extends Effect, IRewind {
  $Type: "rewind";
}

export const rewindEffect = defineEffect<IRewindEffect, void>("rewind");

export interface IForkThread {
  EnvironmentId: string;
  CommandId: string;
  SourceThreadId: string;
  TargetThreadId: string;
  /** Null forks the latest stable point into a side chat. */
  RunId: string | null;
  Title: string;
}

interface IForkThreadEffect extends Effect, IForkThread {
  $Type: "forkThread";
}

export const forkThreadEffect = defineEffect<IForkThreadEffect, void>("forkThread");

export interface IMergeBack {
  EnvironmentId: string;
  CommandId: string;
  SourceThreadId: string;
  TargetThreadId: string;
  RunId: string;
}

interface IMergeBackEffect extends Effect, IMergeBack {
  $Type: "mergeBack";
}

export const mergeBackEffect = defineEffect<IMergeBackEffect, void>("mergeBack");

interface IThreadTitlesEffect extends Effect {
  $Type: "threadTitles";
  EnvironmentId: string;
  ThreadIds: string[];
}

/** Deleted and unknown threads are absent from the titles. */
export const threadTitlesEffect = defineEffect<
  IThreadTitlesEffect,
  { Titles: Record<string, string> }
>("threadTitles");

interface IThreadLinksEffect extends Effect {
  $Type: "threadLinks";
  EnvironmentId: string;
  ThreadIds: string[];
}

/** Deleted and unknown threads are absent from the answer. */
export const threadLinksEffect = defineEffect<
  IThreadLinksEffect,
  { Threads: Record<string, { Title: string; ProjectId: string | null }> }
>("threadLinks");

export interface IProviderOption {
  InstanceId: string;
  Driver?: string;
  Name: string;
  SupportsRollback?: false;
  SupportedRuntimeModes?: IWireRuntimeMode[];
  SlashCommands?: ServerProviderSlashCommand[];
  Skills?: ServerProviderSkill[];
  /** Slugs the user hid; `Models` already leaves them out. */
  HiddenModels?: string[];
  Models: Array<{
    Slug: string;
    Name: string;
    ShortName?: string;
    SubProvider?: string;
    IsDefault: boolean;
    IsLegacy?: boolean;
    IsNew?: true;
    Capabilities?: ModelCapabilities;
  }>;
  /** The models the user hid, each with how many shown models precede it. */
  Hidden?: Array<IProviderOption["Models"][number] & { Position: number }>;
}

export interface IModelFavorite {
  Provider: string;
  Model: string;
}

interface IStartTurnEffect extends Effect, IStartTurn {
  $Type: "startTurn";
}
interface IStopThreadEffect extends Effect, IStopThread {
  $Type: "stopThread";
}
interface IForceStopEffect extends Effect, IForceStop {
  $Type: "forceStop";
}
interface IRespondRequestEffect extends Effect, IRespondRequest {
  $Type: "respondRequest";
}

export interface IThreadDiff {
  EnvironmentId: string;
  ThreadId: string;
  FromTurnCount: number;
  ToTurnCount: number;
  IgnoreWhitespace: boolean;
}

/** A tracked repository's patch for the range, with paths from the repository's own folder. */
export interface IRepositoryDiff {
  name: string;
  repositoryPath: string;
  /** The repository folder from the thread's folder, `/`-separated; may start with `../`. */
  relativePath: string;
  diff: string;
}

export interface ITurnDiff {
  /** The thread folder's own patch; empty when that folder isn't a Git repository. */
  Diff: string;
  Repositories: IRepositoryDiff[];
}

interface IThreadDiffEffect extends Effect, IThreadDiff {
  $Type: "threadDiff";
}

export interface ITurnItemRequest {
  EnvironmentId: string;
  ThreadId: string;
  ItemId: string;
}

interface ITurnItemEffect extends Effect, ITurnItemRequest {
  $Type: "turnItem";
}

export interface IPullRequestKey {
  Host: string;
  Repository: string;
  Number: number;
}

export type IThreadCommand =
  | { Kind: "settle" }
  /** An undo puts back the time of an earlier un-settle, or null for a thread that had none. */
  | { Kind: "unsettle"; RestoreUnsettledAt?: string | null }
  | { Kind: "snooze"; Until: string }
  | { Kind: "unsnooze" }
  | { Kind: "autoSettle"; Enabled: boolean }
  | { Kind: "pin"; OrderKey?: string }
  | { Kind: "reorderActive"; OrderKey: string }
  | { Kind: "unpin" }
  | { Kind: "reorderPin"; OrderKey: string }
  | { Kind: "rename"; Title: string }
  /** The server refuses it when the thread's group is no longer `Expected`. */
  | { Kind: "group"; Group: IThreadGroup | null; Expected: IThreadGroup | null }
  /** The server reports the outcome on the shell row under `RequestId`, which goes as the command id. */
  | { Kind: "regenerateTitle"; RequestId: string }
  | { Kind: "visit"; VisitedAt: string; Opened?: true; SearchQuery?: string }
  | { Kind: "markUnread" }
  | { Kind: "archive" }
  | { Kind: "unarchive" }
  | { Kind: "delete"; OnlyIfUnused?: true }
  | { Kind: "modelSelection"; Selection: IWireModelSelection }
  | { Kind: "runtimeMode"; Mode: IWireRuntimeMode }
  /** What to do once a usage limit resets; what's left out stays as it is. */
  | {
      Kind: "limitRecovery";
      RunId: string;
      ResetAt: string;
      AutoResume?: boolean;
      Snooze?: boolean;
    }
  /** With `WorktreePath`, the thread also moves to that folder, null being the project's own. */
  | { Kind: "branch"; Branch: string | null; WorktreePath?: string | null }
  | ({ Kind: "linkPullRequest"; Url: string } & IPullRequestKey)
  | ({ Kind: "unlinkPullRequest" } & IPullRequestKey)
  | ({ Kind: "watchPullRequest"; Watching: boolean } & IPullRequestKey)
  | {
      Kind: "linkIssue";
      Reference: IIssueReference;
      Url: string;
      DisplayKey: string;
      Title: string;
    }
  | { Kind: "unlinkIssue"; Reference: IIssueReference }
  /** Null stops the thread's own turn, for a subagent whose parent this client can't see. */
  | { Kind: "stopSubagent"; SubagentId: string | null }
  | { Kind: "stopWorkflow"; SubagentId: string }
  | { Kind: "stopGuestShare" }
  | { Kind: "sendGuestMessage" | "dismissGuestMessage"; MessageId: string }
  | { Kind: "disconnect" };
interface IThreadCommandEffect extends Effect {
  $Type: "threadCommand";
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
  Command: IThreadCommand;
}

export const threadCommandEffect = defineEffect<IThreadCommandEffect, void>("threadCommand");

/** Sends a thread command under a new command id; throws the server's refusal. */
export const sendThreadCommand = (
  environmentId: string,
  threadId: string,
  command: IThreadCommand,
) =>
  withCommandId((commandId) =>
    threadCommandEffect({
      EnvironmentId: environmentId,
      ThreadId: threadId,
      CommandId: commandId,
      Command: command,
    }),
  );

export type IProjectCommand =
  | { Kind: "create"; Title: string; WorkspaceRoot: string }
  | { Kind: "pin" }
  | { Kind: "unpin" }
  | { Kind: "archive" }
  | { Kind: "unarchive" }
  | { Kind: "rename"; Title: string }
  | { Kind: "icon"; FaviconPath: string | null; ProjectIcon: ProjectIconOverride | null }
  | { Kind: "trackFolder"; Folder: ProjectTrackedFolder }
  | { Kind: "untrackFolder"; Path: string }
  | { Kind: "delete"; Force?: boolean; ExpectedThreadIds?: string[]; SnapshotSequence?: number };

interface IProjectCommandEffect extends Effect {
  $Type: "projectCommand";
  EnvironmentId: string;
  ProjectId: string;
  CommandId: string;
  Command: IProjectCommand;
}

export const projectCommandEffect = defineEffect<IProjectCommandEffect, void>("projectCommand");

export interface IFolderListing {
  ParentPath: string;
  Entries: Array<{ name: string; fullPath: string }>;
}

interface IBrowseFoldersEffect extends Effect {
  $Type: "browseFolders";
  EnvironmentId: string;
  PartialPath: string;
  Cwd: string | null;
}

export interface IFileEntry {
  path: string;
  kind: "file" | "directory";
  /** Git ignores it. */
  ignored?: boolean;
}

export interface IProjectEntries {
  Entries: IFileEntry[];
  Truncated: boolean;
}

interface ISearchEntriesEffect extends Effect {
  $Type: "searchEntries";
  EnvironmentId: string;
  Cwd: string;
  Query: string;
  Limit: number;
  Kind?: "file";
  ImagesOnly?: boolean;
}

export const searchEntriesEffect = defineEffect<ISearchEntriesEffect, IProjectEntries>(
  "searchEntries",
);

export interface IContentMatch {
  path: string;
  lineNumber: number;
  lineContent: string;
  matchRanges: Array<{ start: number; end: number }>;
}

type IContentAnswer =
  | { Kind: "found"; Matches: IContentMatch[]; Truncated: boolean; InvalidRegex: boolean }
  /** The server hasn't finished its first pass over the folder. */
  | { Kind: "indexing"; Message: string };

interface ISearchContentsEffect extends Effect {
  $Type: "searchContents";
  EnvironmentId: string;
  Cwd: string;
  Query: string;
  Limit: number;
  CaseSensitive: boolean;
  WholeWord: boolean;
  UseRegex: boolean;
}

export const searchContentsEffect = defineEffect<ISearchContentsEffect, IContentAnswer>(
  "searchContents",
);

interface IListEntriesEffect extends Effect {
  $Type: "listEntries";
  EnvironmentId: string;
  Cwd: string;
  /** Relative to `Cwd`, which is "". */
  Folder: string;
}

/** What one folder holds, named from `Cwd`. Waits up to 30 seconds for a session. */
export const listEntriesEffect = defineEffect<IListEntriesEffect, IProjectEntries>("listEntries");

export const browseFoldersEffect = defineEffect<IBrowseFoldersEffect, IFolderListing>(
  "browseFolders",
);

interface IFileKindsEffect extends Effect {
  $Type: "fileKinds";
  EnvironmentId: string;
  /** Absolute host paths, or `~/` ones. */
  Paths: string[];
}

/** Each path's kind, in order: null when it's missing or unreadable. */
export const fileKindsEffect = defineEffect<
  IFileKindsEffect,
  Array<"file" | "directory" | "other" | null>
>("fileKinds");

interface IFileSizeEffect extends Effect {
  $Type: "fileSize";
  EnvironmentId: string;
  /** An absolute host path, or a `~/` one. */
  Path: string;
}

/** Null for a folder, or a file that's missing or unreadable. */
export const fileSizeEffect = defineEffect<IFileSizeEffect, number | null>("fileSize");

interface IAgentFileEffect extends Effect {
  $Type: "agentFile";
  EnvironmentId: string;
  /** As an agent's reply wrote it. */
  Path: string;
  /** Host folders the agent may have written it from, the likeliest first. */
  Folders: string[];
}

/** The host path of the file a reply names in one of the folders, or null. */
export const agentFileEffect = defineEffect<IAgentFileEffect, string | null>("agentFile");

interface ISearchThreadsEffect extends Effect {
  $Type: "searchThreads";
  EnvironmentId: string;
  Query: string;
  ProjectIds?: string[];
  /** Also finds threads settled before this, which the shell leaves out, and answers their rows. */
  OlderSettledBefore?: string;
  TitlesOnly?: boolean;
}

export const searchThreadsEffect = defineEffect<
  ISearchThreadsEffect,
  { Matches: EnvironmentThreadSearchMatch[]; Older: IOlderRows | null }
>("searchThreads");

export interface IFindMatch {
  /** A message's own id, or the id of any other item. */
  EntryId: string;
  /** Which of the entry's matches, counted from the first. */
  Occurrence: number;
}

export interface IFindStart extends IFindMatch {
  /** The text around the match, which picks it over `Occurrence` on a server that knows this. */
  Near?: { Before: string; After: string };
}

export interface IThreadMatches {
  Total: number;
  /** The place of `Match` among them all. */
  Index: number;
  Match: IFindMatch | null;
  /** The entries around `Match` that have any, with the place of each one's first. */
  Entries: { EntryId: string; First: number; Count: number }[];
}

interface ISearchThreadEffect extends Effect {
  $Type: "searchThread";
  EnvironmentId: string;
  ThreadId: string;
  Query: string;
  Theme: "light" | "dark";
  /** Null starts at the thread's first match. */
  Start: IFindStart | null;
  Offset: number;
}

/** Finds text in the whole of one thread, the history this client hasn't loaded included. */
export const searchThreadEffect = defineEffect<ISearchThreadEffect, IThreadMatches>("searchThread");

interface IOlderSettledEffect extends Effect {
  $Type: "olderSettled";
  EnvironmentId: string;
  Before: IOlderCursor;
  /** Null for every project. */
  ProjectIds: string[] | null;
  /** 0 reads only the counts. */
  Limit: number;
}

/** A page of the settled threads the shell leaves out, newest first. */
export const olderSettledEffect = defineEffect<
  IOlderSettledEffect,
  IOlderRows & { Counts: Record<string, number> }
>("olderSettled");

interface IThreadFamilyEffect extends Effect {
  $Type: "threadFamily";
  EnvironmentId: string;
  ThreadId: string;
}

/** The active threads that share a thread's root. An unknown thread has none. */
export const threadFamilyEffect = defineEffect<IThreadFamilyEffect, IOlderRows>("threadFamily");

export interface IStartClone {
  EnvironmentId: string;
  ProjectId: string;
  Title: string;
  RemoteUrl: string;
  DestinationPath: string;
}

interface IStartCloneEffect extends Effect, IStartClone {
  $Type: "startClone";
}

/** Answers with the server's refusal, or null: treflex keeps a `redact` effect's thrown message from its action. */
export const startCloneEffect = defineEffect<IStartCloneEffect, string | null>("startClone", {
  redact: true,
});

interface ICloneControlEffect extends Effect {
  $Type: "cloneControl";
  EnvironmentId: string;
  ProjectId: string;
  Kind: "cancel" | "retry";
}

export const cloneControlEffect = defineEffect<ICloneControlEffect, void>("cloneControl");

export interface INewProject {
  ProjectId: string;
  WorkspaceRoot: string;
  CommitError: string | null;
}

interface INewProjectEffect extends Effect {
  $Type: "newProject";
  EnvironmentId: string;
  Name: string;
}

export const newProjectEffect = defineEffect<INewProjectEffect, INewProject>("newProject");

interface IScratchProjectEffect extends Effect {
  $Type: "scratchProject";
  EnvironmentId: string;
}

/** Finds or makes the project of threads that have none, and answers its id. */
export const scratchProjectEffect = defineEffect<IScratchProjectEffect, string>("scratchProject");

interface IOpenInFileManagerEffect extends Effect {
  $Type: "openInFileManager";
  EnvironmentId: string;
  Path: string;
  /** Selects the file in its folder rather than opening the folder. */
  Reveal?: boolean;
}

export const openInFileManagerEffect = defineEffect<IOpenInFileManagerEffect, void>(
  "openInFileManager",
);

interface IOpenInEditorEffect extends Effect {
  $Type: "openInEditor";
  EnvironmentId: string;
  // An absolute path, with a `:line:column` suffix when it names a position, unless `Exact`.
  Path: string;
  Exact?: boolean;
  ProjectRoot: string | null;
  Stored: string | null;
}

/** Answers the editor it opened. */
export const openInEditorEffect = defineEffect<IOpenInEditorEffect, string>("openInEditor");

interface IOpenEditorLinkEffect extends Effect {
  $Type: "openEditorLink";
  Url: string;
}

/** Hands an editor's own link to this machine, which doesn't say whether an editor took it. */
export const openEditorLinkEffect = defineEffect<IOpenEditorLinkEffect, void>("openEditorLink");

export const threadDiffEffect = defineEffect<IThreadDiffEffect, ITurnDiff>("threadDiff");

interface ITaskFolderEffect extends Effect {
  $Type: "taskFolder";
  EnvironmentId: string;
  WorktreePath: string;
}

/** Whether the task folder's project folder is itself a worktree; null with no task folder. */
export const taskFolderEffect = defineEffect<ITaskFolderEffect, boolean | null>("taskFolder");

/** What an MCP app asks of the server, on behalf of the tool call that opened it. */
export type IMcpAppRequest =
  | { Kind: "toolInfo"; Name: string }
  | { Kind: "callTool"; Name: string; Arguments: Record<string, unknown> }
  | { Kind: "readResource"; Uri: string }
  | {
      Kind: "updateModelContext";
      ConversationThreadId: string;
      Content?: unknown[];
      StructuredContent?: Record<string, unknown>;
    };

interface IMcpAppEffect extends Effect {
  $Type: "mcpApp";
  EnvironmentId: string;
  ThreadId: string;
  ItemId: string;
  Request: IMcpAppRequest;
}

/** The server's answer: a tool's info or result, a resource's contents, or null. */
export const mcpAppEffect = defineEffect<IMcpAppEffect, unknown>("mcpApp");

/** The whole item, with the output and input the wire leaves out, or null once it's gone. */
export const turnItemEffect = defineEffect<ITurnItemEffect, IWireTurnItem | null>("turnItem");

interface IAssetUrlEffect extends Effect {
  $Type: "assetUrl";
  EnvironmentId: string;
  Resource: AssetResource;
  /** Waits up to 30 seconds for a session rather than failing. */
  WaitForSession?: true;
}

export interface IAssetUrl {
  Url: string;
  /** When the server stops accepting `Url`, in epoch milliseconds. */
  ExpiresAt: number;
  Size?: { Width: number; Height: number };
  /** The file's content revision, from servers that report one. */
  FileRevision?: string;
  /** Signed for an MCP app resource that names its document. */
  McpAppDocumentProof?: string;
}

export const assetUrlEffect = defineEffect<IAssetUrlEffect, IAssetUrl>("assetUrl");

interface IReadProjectFileEffect extends Effect {
  $Type: "readProjectFile";
  EnvironmentId: string;
  Cwd: string;
  /** Workspace-relative, or an absolute host path. */
  Path: string;
  /** Waits up to 30 seconds for a session rather than failing. */
  WaitForSession?: true;
}

export type IProjectFileRead =
  | {
      Kind: "text";
      Contents: string;
      ByteLength: number;
      Truncated: boolean;
      /** A link takes the path outside the workspace, where the server refuses writes. */
      ReadOnly?: true;
    }
  | ({ Kind: "error" } & IFileReadError);

/** The server's refusal to read the file is its answer, not a failure. */
export const readProjectFileEffect = defineEffect<IReadProjectFileEffect, IProjectFileRead>(
  "readProjectFile",
);

interface IWriteProjectFileEffect extends Effect {
  $Type: "writeProjectFile";
  EnvironmentId: string;
  Cwd: string;
  Path: string;
  Contents: string;
  /** The `fileContentRevision` of each text the write may replace, or null to replace any. */
  Replaces: string[] | null;
}

export type IProjectFileWrite =
  | { Kind: "saved" }
  /** The file holds some other text, or is gone, and was left as it is. */
  | { Kind: "changed" }
  /** `Unanswered` when the server may have written it all the same. */
  | { Kind: "failed"; Message: string; Unanswered: boolean };

/** Never rejects: whoever holds the unsaved text has to hear of every failure. */
export const writeProjectFileEffect = defineEffect<IWriteProjectFileEffect, IProjectFileWrite>(
  "writeProjectFile",
);

interface IAssetTextEffect extends Effect {
  $Type: "assetText";
  EnvironmentId: string;
  Resource: AssetResource;
  SizeBytes: number;
}

/** The first megabyte of a signed asset, as text. */
export const assetTextEffect = defineEffect<IAssetTextEffect, IPreviewText>("assetText");

interface IQueueCommandEffect extends Effect, IQueueCommand {
  $Type: "queueCommand";
}

interface ICloseTerminalEffect extends Effect {
  $Type: "closeTerminal";
  EnvironmentId: string;
  ThreadId: string;
  TerminalId: string;
}

export const closeTerminalEffect = defineEffect<ICloseTerminalEffect, void>("closeTerminal");

interface IStopLocalServerEffect extends Effect {
  $Type: "stopLocalServer";
  EnvironmentId: string;
  Pid: number;
  Port: number;
}

export const stopLocalServerEffect = defineEffect<IStopLocalServerEffect, void>("stopLocalServer");
export const queueCommandEffect = defineEffect<IQueueCommandEffect, void>("queueCommand");
export const startTurnEffect = defineEffect<IStartTurnEffect, void>("startTurn");
export const stopThreadEffect = defineEffect<IStopThreadEffect, void>("stopThread");
export const forceStopEffect = defineEffect<IForceStopEffect, IForceStopped>("forceStop");
export const respondRequestEffect = defineEffect<IRespondRequestEffect, void>("respondRequest");

export interface ISecretAnswer {
  EnvironmentId: string;
  Input: SecretRequestAnswerInput;
}

interface ISecretAnswerEffect extends Effect, ISecretAnswer {
  $Type: "answerSecret";
}

/** Answers with the server's refusal, or null, as `startCloneEffect` does. */
export const answerSecretEffect = defineEffect<ISecretAnswerEffect, string | null>("answerSecret", {
  redact: true,
});

interface IStoreSecretEffect extends Effect {
  $Type: "storeSecret";
  EnvironmentId: string;
  ThreadId: string;
  Value: string;
}

/** Keeps a key out of chat: answers with the file the server saved it in, or null if it couldn't. */
export const storeSecretEffect = defineEffect<IStoreSecretEffect, string | null>("storeSecret", {
  redact: true,
});

interface ICreateGuestLinkEffect extends Effect {
  $Type: "createGuestLink";
  EnvironmentId: string;
  ThreadId: string;
}

/** Makes a link that lets one guest watch the thread, and ends any earlier one. */
export const createGuestLinkEffect = defineEffect<ICreateGuestLinkEffect, IAnswer<string>>(
  "createGuestLink",
  { redact: true },
);

interface ICheckSecretEffect extends Effect {
  $Type: "checkSecret";
  EnvironmentId: string;
  Source: SecretReference;
}

/** Answers with why the server couldn't read a secret from its provider, or null if it could. */
export const checkSecretEffect = defineEffect<ICheckSecretEffect, string | null>("checkSecret");

export interface ILinkAnswer {
  EnvironmentId: string;
  Input: PeerLinkRequestAnswerInput;
}

interface ILinkAnswerEffect extends Effect, ILinkAnswer {
  $Type: "answerLink";
}

/** Answers with the server's refusal, or null, as `startCloneEffect` does. */
export const answerLinkEffect = defineEffect<ILinkAnswerEffect, string | null>("answerLink", {
  redact: true,
});

export interface IFeedbackAnswer {
  EnvironmentId: string;
  Input: AgentFeedbackAnswerInput;
}

interface IFeedbackAnswerEffect extends Effect, IFeedbackAnswer {
  $Type: "answerFeedback";
}

/** Answers with the server's refusal, or null. */
export const answerFeedbackEffect = defineEffect<IFeedbackAnswerEffect, string | null>(
  "answerFeedback",
);

interface IHandoffOptionsEffect extends Effect {
  $Type: "handoffOptions";
  EnvironmentId: string;
  ThreadId: string;
}

export interface IHandoffOptions {
  Options: ThreadHandoffOption[];
  /** The thread has no project, so a machine to link needs none either. */
  Scratch: boolean;
}

export const handoffOptionsEffect = defineEffect<IHandoffOptionsEffect, IHandoffOptions>(
  "handoffOptions",
);

export type IHandoffAnswer =
  | { Kind: "move"; EnvironmentId: string; ProjectId: string | null }
  | { Kind: "decline" };

interface IHandoffAnswerEffect extends Effect {
  $Type: "answerHandoff";
  EnvironmentId: string;
  ThreadId: string;
  ItemId: string;
  Answer: IHandoffAnswer;
}

export const answerHandoffEffect = defineEffect<IHandoffAnswerEffect, void>("answerHandoff");

export function* withCommandId<R>(
  run: (commandId: string) => ActionGenerator<R>,
): ActionGenerator<R> {
  return yield* run(yield* generateGuid());
}
