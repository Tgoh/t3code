import type {
  AgentFeedbackAnswerInput,
  AssetResource,
  ModelCapabilities,
  PeerLinkRequestAnswerInput,
  ProjectScript,
  SecretRequestAnswerInput,
  ServerProviderSkill,
  ServerProviderSlashCommand,
  ThreadHandoffOption,
} from "@t3tools/contracts";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import { defineEffect, generateGuid, type IActionGenerator, type IEffect } from "treflex";

import type { IFileReadError, IPreviewText } from "../filePreview";
import type { IWireProjection, IWireTurnItem } from "./wire";

export type IWireAttachment = Extract<
  IWireTurnItem,
  { type: "user_message" }
>["attachments"][number];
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
  Attachments: IWireAttachment[];
  ModelSelection: IWireModelSelection | null;
  RuntimeMode: IWireRuntimeMode;
  InteractionMode: IWireInteractionMode;
  DispatchMode: IDispatchMode;
  NewThread: { ProjectId: string; Title: string } | null;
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

export interface IRespondRequest {
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
  RequestId: string;
  Decision: IApprovalDecision | null;
  Answers: Record<string, string | ReadonlyArray<string>> | null;
  Dismiss?: true;
  /** The composer's pick, when a question answered by message goes to another instance. */
  ModelSelection?: IWireModelSelection;
}

export type IQueueOperation =
  | { Kind: "resume" }
  | { Kind: "cancel"; RunId: string }
  | { Kind: "start"; RunId: string }
  | { Kind: "steer"; RunId: string; TargetRunId: string }
  | { Kind: "edit"; RunId: string; Text: string };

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

interface IRewindEffect extends IEffect, IRewind {
  Type: "rewind";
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

interface IForkThreadEffect extends IEffect, IForkThread {
  Type: "forkThread";
}

export const forkThreadEffect = defineEffect<IForkThreadEffect, void>("forkThread");

export interface IMergeBack {
  EnvironmentId: string;
  CommandId: string;
  SourceThreadId: string;
  TargetThreadId: string;
  RunId: string;
}

interface IMergeBackEffect extends IEffect, IMergeBack {
  Type: "mergeBack";
}

export const mergeBackEffect = defineEffect<IMergeBackEffect, void>("mergeBack");

interface IThreadTitlesEffect extends IEffect {
  Type: "threadTitles";
  EnvironmentId: string;
  ThreadIds: string[];
}

/** Deleted and unknown threads are absent from the titles. */
export const threadTitlesEffect = defineEffect<
  IThreadTitlesEffect,
  { Titles: Record<string, string> }
>("threadTitles");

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
    Capabilities?: ModelCapabilities;
  }>;
  /** The models the user hid, each with how many shown models precede it. */
  Hidden?: Array<IProviderOption["Models"][number] & { Position: number }>;
}

export interface IModelFavorite {
  Provider: string;
  Model: string;
}

interface IStartTurnEffect extends IEffect, IStartTurn {
  Type: "startTurn";
}
interface IStopThreadEffect extends IEffect, IStopThread {
  Type: "stopThread";
}
interface IRespondRequestEffect extends IEffect, IRespondRequest {
  Type: "respondRequest";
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

interface IThreadDiffEffect extends IEffect, IThreadDiff {
  Type: "threadDiff";
}

export interface ITurnItemRequest {
  EnvironmentId: string;
  ThreadId: string;
  ItemId: string;
}

interface ITurnItemEffect extends IEffect, ITurnItemRequest {
  Type: "turnItem";
}

export type IThreadCommand =
  | { Kind: "settle" }
  | { Kind: "unsettle" }
  | { Kind: "snooze"; Until: string }
  | { Kind: "unsnooze" }
  | { Kind: "pin" }
  | { Kind: "unpin" }
  | { Kind: "reorderPin"; OrderKey: string }
  | { Kind: "rename"; Title: string }
  /** The server reports the outcome on the shell row under `RequestId`, which goes as the command id. */
  | { Kind: "regenerateTitle"; RequestId: string }
  | { Kind: "visit"; VisitedAt: string; Opened?: true; SearchQuery?: string }
  | { Kind: "markUnread" }
  | { Kind: "archive" }
  | { Kind: "unarchive" }
  | { Kind: "delete"; OnlyIfUnused?: true }
  | { Kind: "modelSelection"; Selection: IWireModelSelection }
  | { Kind: "runtimeMode"; Mode: IWireRuntimeMode }
  | { Kind: "branch"; Branch: string | null };

interface IThreadCommandEffect extends IEffect {
  Type: "threadCommand";
  EnvironmentId: string;
  ThreadId: string;
  CommandId: string;
  Command: IThreadCommand;
}

export const threadCommandEffect = defineEffect<IThreadCommandEffect, void>("threadCommand");

export type IProjectCommand =
  | { Kind: "create"; Title: string; WorkspaceRoot: string }
  | { Kind: "pin" }
  | { Kind: "unpin" }
  | { Kind: "archive" }
  | { Kind: "unarchive" }
  | { Kind: "rename"; Title: string }
  | { Kind: "delete"; Force?: boolean; ExpectedThreadIds?: string[]; SnapshotSequence?: number }
  | { Kind: "scripts"; Scripts: ProjectScript[] };

interface IProjectCommandEffect extends IEffect {
  Type: "projectCommand";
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

interface IBrowseFoldersEffect extends IEffect {
  Type: "browseFolders";
  EnvironmentId: string;
  PartialPath: string;
  Cwd: string | null;
}

export interface IProjectEntries {
  Entries: Array<{ path: string; kind: "file" | "directory" }>;
}

interface ISearchEntriesEffect extends IEffect {
  Type: "searchEntries";
  EnvironmentId: string;
  Cwd: string;
  Query: string;
  Limit: number;
}

export const searchEntriesEffect = defineEffect<ISearchEntriesEffect, IProjectEntries>(
  "searchEntries",
);

export const browseFoldersEffect = defineEffect<IBrowseFoldersEffect, IFolderListing>(
  "browseFolders",
);

interface IFileKindsEffect extends IEffect {
  Type: "fileKinds";
  EnvironmentId: string;
  /** Absolute host paths, or `~/` ones. */
  Paths: string[];
}

/** Each path's kind, in order: null when it's missing or unreadable. */
export const fileKindsEffect = defineEffect<
  IFileKindsEffect,
  Array<"file" | "directory" | "other" | null>
>("fileKinds");

interface ISearchThreadsEffect extends IEffect {
  Type: "searchThreads";
  EnvironmentId: string;
  Query: string;
  ProjectIds?: string[];
}

export const searchThreadsEffect = defineEffect<
  ISearchThreadsEffect,
  { Matches: EnvironmentThreadSearchMatch[] }
>("searchThreads");

export interface IStartClone {
  EnvironmentId: string;
  ProjectId: string;
  Title: string;
  RemoteUrl: string;
  DestinationPath: string;
}

interface IStartCloneEffect extends IEffect, IStartClone {
  Type: "startClone";
}

export const startCloneEffect = defineEffect<IStartCloneEffect, void>("startClone", {
  redact: true,
});

interface ICloneControlEffect extends IEffect {
  Type: "cloneControl";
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

interface INewProjectEffect extends IEffect {
  Type: "newProject";
  EnvironmentId: string;
  Name: string;
}

export const newProjectEffect = defineEffect<INewProjectEffect, INewProject>("newProject");

interface IOpenInFileManagerEffect extends IEffect {
  Type: "openInFileManager";
  EnvironmentId: string;
  Path: string;
  /** Selects the file in its folder rather than opening the folder. */
  Reveal?: boolean;
}

export const openInFileManagerEffect = defineEffect<IOpenInFileManagerEffect, void>(
  "openInFileManager",
);

interface IOpenInEditorEffect extends IEffect {
  Type: "openInEditor";
  EnvironmentId: string;
  // An absolute path, with a `:line:column` suffix when it names a position, unless `Exact`.
  Path: string;
  Exact?: boolean;
  ProjectRoot: string | null;
  Stored: string | null;
}

/** Answers the editor it opened. */
export const openInEditorEffect = defineEffect<IOpenInEditorEffect, string>("openInEditor");

export const threadDiffEffect = defineEffect<IThreadDiffEffect, ITurnDiff>("threadDiff");

interface ITaskFolderEffect extends IEffect {
  Type: "taskFolder";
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

interface IMcpAppEffect extends IEffect {
  Type: "mcpApp";
  EnvironmentId: string;
  ThreadId: string;
  ItemId: string;
  Request: IMcpAppRequest;
}

/** The server's answer: a tool's info or result, a resource's contents, or null. */
export const mcpAppEffect = defineEffect<IMcpAppEffect, unknown>("mcpApp");

/** The whole item, with the output and input the wire leaves out, or null once it's gone. */
export const turnItemEffect = defineEffect<ITurnItemEffect, IWireTurnItem | null>("turnItem");

interface IAssetUrlEffect extends IEffect {
  Type: "assetUrl";
  EnvironmentId: string;
  Resource: AssetResource;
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

interface IReadProjectFileEffect extends IEffect {
  Type: "readProjectFile";
  EnvironmentId: string;
  Cwd: string;
  /** Workspace-relative, or an absolute host path. */
  Path: string;
}

export type IProjectFileRead =
  | { Kind: "text"; Contents: string; ByteLength: number; Truncated: boolean }
  | ({ Kind: "error" } & IFileReadError);

/** The server's refusal to read the file is its answer, not a failure. */
export const readProjectFileEffect = defineEffect<IReadProjectFileEffect, IProjectFileRead>(
  "readProjectFile",
);

interface IAssetTextEffect extends IEffect {
  Type: "assetText";
  EnvironmentId: string;
  Resource: AssetResource;
  SizeBytes: number;
}

/** The first megabyte of a signed asset, as text. */
export const assetTextEffect = defineEffect<IAssetTextEffect, IPreviewText>("assetText");

interface IQueueCommandEffect extends IEffect, IQueueCommand {
  Type: "queueCommand";
}

interface ICloseTerminalEffect extends IEffect {
  Type: "closeTerminal";
  EnvironmentId: string;
  ThreadId: string;
  TerminalId: string;
}

export const closeTerminalEffect = defineEffect<ICloseTerminalEffect, void>("closeTerminal");
export const queueCommandEffect = defineEffect<IQueueCommandEffect, void>("queueCommand");
export const startTurnEffect = defineEffect<IStartTurnEffect, void>("startTurn");
export const stopThreadEffect = defineEffect<IStopThreadEffect, void>("stopThread");
export const respondRequestEffect = defineEffect<IRespondRequestEffect, void>("respondRequest");

export interface ISecretAnswer {
  EnvironmentId: string;
  Input: SecretRequestAnswerInput;
}

interface ISecretAnswerEffect extends IEffect, ISecretAnswer {
  Type: "answerSecret";
}

export const answerSecretEffect = defineEffect<ISecretAnswerEffect, void>("answerSecret", {
  redact: true,
});

export interface ILinkAnswer {
  EnvironmentId: string;
  Input: PeerLinkRequestAnswerInput;
}

interface ILinkAnswerEffect extends IEffect, ILinkAnswer {
  Type: "answerLink";
}

export const answerLinkEffect = defineEffect<ILinkAnswerEffect, void>("answerLink", {
  redact: true,
});

export interface IFeedbackAnswer {
  EnvironmentId: string;
  Input: AgentFeedbackAnswerInput;
}

interface IFeedbackAnswerEffect extends IEffect, IFeedbackAnswer {
  Type: "answerFeedback";
}

export const answerFeedbackEffect = defineEffect<IFeedbackAnswerEffect, void>("answerFeedback");

interface IHandoffOptionsEffect extends IEffect {
  Type: "handoffOptions";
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

interface IHandoffAnswerEffect extends IEffect {
  Type: "answerHandoff";
  EnvironmentId: string;
  ThreadId: string;
  ItemId: string;
  Answer: IHandoffAnswer;
}

export const answerHandoffEffect = defineEffect<IHandoffAnswerEffect, void>("answerHandoff");

export function* withCommandId<R>(
  run: (commandId: string) => IActionGenerator<R>,
): IActionGenerator<R> {
  return yield* run(yield* generateGuid());
}
