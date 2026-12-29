import {
  EnvironmentRegistry,
  type EnvironmentSupervisor,
} from "@t3tools/client-runtime/connection";
import {
  archiveThread,
  cancelQueuedRun,
  closeGuestShare,
  createProject,
  deleteProject,
  deleteThread,
  dismissThreadUserInput,
  editQueuedRun,
  forkSideChat,
  forkThreadFromRun,
  interruptThreadTurn,
  linkThreadIssue,
  linkThreadPullRequest,
  markThreadUnread,
  mergeThreadBack,
  pinThread,
  promoteQueuedRun,
  reorderActiveThread,
  reorderPinnedThread,
  reorderQueuedRun,
  resolveGuestMessage,
  respondToThreadApproval,
  respondToThreadUserInput,
  resumeThreadQueue,
  revertThreadCheckpoint,
  settleThread,
  setThreadAutoSettle,
  setThreadGroup,
  setThreadRuntimeMode,
  snoozeThread,
  startThreadTurn,
  stopThreadSession,
  unarchiveThread,
  unlinkThreadIssue,
  unlinkThreadPullRequest,
  unpinThread,
  unsettleThread,
  unsnoozeThread,
  updateProject,
  updateThreadMetadata,
  visitThread,
  watchThreadPullRequest,
} from "@t3tools/client-runtime/operations";
import { feedbackRequestFailureMessage } from "@t3tools/client-runtime/feedback-request";
import { linkRequestFailureMessage } from "@t3tools/client-runtime/link-request";
import { isAtomCommandOutcomeUnknown } from "@t3tools/client-runtime/state/runtime";
// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes a link answer
import { request, requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import { EnvironmentRpcUnavailableError } from "@t3tools/client-runtime/rpc";
import { secretRequestFailureMessage } from "@t3tools/client-runtime/secret-request";
import {
  findAgentReplyFile,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { FILE_TEXT_PREVIEW_MAX_BYTES } from "@t3tools/shared/filePreview";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import {
  CommandId,
  EnvironmentId,
  GuestMessageId,
  IssueTrackerKind,
  MessageId,
  NodeId,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
  type ProjectEntry,
  ProjectId,
  ProjectReadFileError,
  ProjectSearchContentsError,
  ProjectWriteFileError,
  RunId,
  RuntimeRequestId,
  THREAD_SEARCH_QUERY_MAX_LENGTH,
  ThreadId,
  TurnItemId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AsyncResult } from "effect/reactivity";
import { implementation } from "treflex";

import {
  agentFileEffect,
  answerFeedbackEffect,
  answerHandoffEffect,
  answerLinkEffect,
  answerSecretEffect,
  checkSecretEffect,
  createGuestLinkEffect,
  storeSecretEffect,
  handoffOptionsEffect,
  assetTextEffect,
  assetUrlEffect,
  browseFoldersEffect,
  fileKindsEffect,
  fileSizeEffect,
  type IFileEntry,
  listEntriesEffect,
  olderSettledEffect,
  threadFamilyEffect,
  searchContentsEffect,
  searchEntriesEffect,
  type IFindStart,
  searchThreadEffect,
  searchThreadsEffect,
  cloneControlEffect,
  closeTerminalEffect,
  newProjectEffect,
  openEditorLinkEffect,
  openInEditorEffect,
  openInFileManagerEffect,
  projectCommandEffect,
  queueCommandEffect,
  readProjectFileEffect,
  forceStopEffect,
  forkThreadEffect,
  mergeBackEffect,
  respondRequestEffect,
  rewindEffect,
  scratchProjectEffect,
  startCloneEffect,
  startTurnEffect,
  stopLocalServerEffect,
  stopThreadEffect,
  threadCommandEffect,
  taskFolderEffect,
  threadDiffEffect,
  threadLinksEffect,
  threadTitlesEffect,
  turnItemEffect,
  mcpAppEffect,
  writeProjectFileEffect,
} from "./commandEffects";
import { errorText } from "../errorText";
import { preferredEditor } from "../editors";
import { connectionRuntime } from "./connection";
import { type IWireThreadShell, type IWireTurnItem, wireCodec } from "./wire";
import { countsOf, type IOlderRows } from "../olderSettled";
import { exactLinkPath } from "../fileLinks";
import { previewText } from "../filePreview";
import {
  answerOf,
  isServerError,
  refusalOf,
  serverDownload,
  serverFailure,
  settle,
  thrownOf,
  unansweredFailure,
} from "./serverError";
import { runCommand, sourceControl } from "./sourceControl";

const runInEnvironment = <A, E>(
  environmentId: string,
  effect: Effect.Effect<
    A,
    E,
    EnvironmentSupervisor.EnvironmentSupervisor | SecureRandom.SecureRandom
  >,
  signal?: AbortSignal,
) =>
  connectionRuntime.runPromiseExit(
    EnvironmentRegistry.EnvironmentRegistry.pipe(
      Effect.flatMap((registry) =>
        registry.run(
          EnvironmentId.make(environmentId),
          effect.pipe(Effect.provide(SecureRandom.layerWebCrypto)),
        ),
      ),
    ),
    { signal },
  );

export const inEnvironment = <A, E>(
  ...args: Parameters<typeof runInEnvironment<A, E>>
): Promise<A> => settle(runInEnvironment(...args));

// A failure can carry the request, and with it the secret or pairing code, so only a server's own
// message leaves here.
async function answerPrivately<E>(
  environmentId: string,
  effect: Effect.Effect<void, E, EnvironmentSupervisor.EnvironmentSupervisor>,
  message: (failure: unknown) => string,
): Promise<string | null> {
  const exit = await runInEnvironment(environmentId, effect);
  return Exit.isFailure(exit) ? message(Cause.squash(exit.cause)) : null;
}

export const answerSecretImpl = implementation(answerSecretEffect, (input) =>
  answerPrivately(
    input.EnvironmentId,
    request(WS_METHODS.secretsAnswerRequest, input.Input),
    secretRequestFailureMessage,
  ),
);

export const storeSecretImpl = implementation(storeSecretEffect, async (input) => {
  const exit = await runInEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.secretsStorePasted, {
      threadId: ThreadId.make(input.ThreadId),
      value: input.Value,
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  );
  return Exit.isSuccess(exit) ? exit.value.file : null;
});

export const createGuestLinkImpl = implementation(createGuestLinkEffect, (input) =>
  answerOf(
    inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.guestShareCreate, { threadId: ThreadId.make(input.ThreadId) }).pipe(
        Effect.map(({ url }) => url),
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    ),
  ),
);

export const checkSecretImpl = implementation(checkSecretEffect, async (input) => {
  const result = await inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.serverCheckSecretSource, { source: input.Source }).pipe(
      Effect.provideService(RpcPermissionGuard, allowAll),
    ),
  );
  return result._tag === "Resolved" ? null : result.detail;
});

export const answerLinkImpl = implementation(answerLinkEffect, (input) =>
  answerPrivately(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.peerLinksAnswerRequest, input.Input).pipe(
      Effect.provideService(RpcPermissionGuard, { authorize: () => Effect.void }),
    ),
    linkRequestFailureMessage,
  ),
);

const allowAll = { authorize: () => Effect.void };

export const answerFeedbackImpl = implementation(answerFeedbackEffect, (input) =>
  answerPrivately(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.agentFeedbackAnswerRequest, input.Input).pipe(
      Effect.provideService(RpcPermissionGuard, allowAll),
    ),
    feedbackRequestFailureMessage,
  ),
);

export const handoffOptionsImpl = implementation(handoffOptionsEffect, async (input, action) => {
  const result = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.threadHandoffOptions, { threadId: ThreadId.make(input.ThreadId) }),
    action?.signal,
  );
  return { Options: [...result.options], Scratch: result.scratch === true };
});

export const answerHandoffImpl = implementation(answerHandoffEffect, async (input) => {
  const target = {
    threadId: ThreadId.make(input.ThreadId),
    turnItemId: TurnItemId.make(input.ItemId),
  };
  const answer = input.Answer;
  await inEnvironment(
    input.EnvironmentId,
    (answer.Kind === "move"
      ? requestGuarded(WS_METHODS.threadHandoffStart, {
          ...target,
          environmentId: EnvironmentId.make(answer.EnvironmentId),
          ...(answer.ProjectId === null ? {} : { projectId: ProjectId.make(answer.ProjectId) }),
        }).pipe(Effect.asVoid)
      : requestGuarded(WS_METHODS.threadHandoffCancel, target).pipe(Effect.asVoid)
    ).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  );
});

export const startTurnImpl = implementation(startTurnEffect, async (input) => {
  const modelSelection = input.ModelSelection as never;
  const worktree = input.NewThread?.NewWorktree ?? null;
  const turn = {
    commandId: CommandId.make(input.CommandId),
    threadId: ThreadId.make(input.ThreadId),
    message: {
      messageId: MessageId.make(input.MessageId),
      role: "user" as const,
      text: input.Text,
      attachments: input.Attachments as never,
      ...(input.Context === undefined ? {} : { context: input.Context as never }),
      ...(input.IdleCompaction === undefined ? {} : { idleCompaction: input.IdleCompaction }),
    },
    ...(input.ModelSelection === null ? {} : { modelSelection }),
    runtimeMode: input.RuntimeMode,
    interactionMode: input.InteractionMode,
    dispatchMode: input.DispatchMode,
    ...(input.ContinuesRunId === undefined
      ? {}
      : { manualContinuationOfRunId: RunId.make(input.ContinuesRunId) }),
    ...(input.FreshContext === undefined ? {} : { freshContext: true }),
    ...(input.WaitForSession === undefined ? {} : { waitForSession: true }),
    ...(input.NewThread === null
      ? {}
      : {
          titleSeed: input.NewThread.Title,
          bootstrap: {
            // startThreadTurn reads no createdAt: the server stamps the thread.
            createThread: {
              projectId: ProjectId.make(input.NewThread.ProjectId),
              title: input.NewThread.Title,
              modelSelection,
              runtimeMode: input.RuntimeMode,
              interactionMode: input.InteractionMode,
              branch: input.NewThread.Branch,
              worktreePath: input.NewThread.WorktreePath,
              ...(input.NewThread.Group === undefined ? {} : { group: input.NewThread.Group }),
            },
            ...(worktree === null
              ? {}
              : {
                  prepareWorktree: {
                    projectCwd: worktree.ProjectCwd,
                    ...(worktree.BaseBranch === null ? {} : { baseBranch: worktree.BaseBranch }),
                    ...(worktree.FromOrigin ? { startFromOrigin: true } : {}),
                  },
                  runSetupScript: true,
                }),
          },
        }),
  };
  const exit = await runInEnvironment(input.EnvironmentId, startThreadTurn(turn as never));
  if (Exit.isSuccess(exit)) return;
  // A send that never reached the server is unanswered too: an earlier one under its ids may have.
  if (
    isAtomCommandOutcomeUnknown(AsyncResult.failure(exit.cause)) ||
    isRpcUnavailable(Cause.squash(exit.cause))
  ) {
    throw unansweredFailure();
  }
  throw thrownOf(exit.cause);
});

const isRpcUnavailable = Schema.is(EnvironmentRpcUnavailableError);

export const stopThreadImpl = implementation(stopThreadEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    interruptThreadTurn({
      commandId: CommandId.make(input.CommandId),
      threadId: ThreadId.make(input.ThreadId),
    }),
  );
});

export const forceStopImpl = implementation(forceStopEffect, async (input) => {
  const { outcome, sharedWithThreadIds } = await inEnvironment(
    input.EnvironmentId,
    requestGuarded(ORCHESTRATION_V2_WS_METHODS.forceStopThread, {
      threadId: ThreadId.make(input.ThreadId),
      ...(input.RunId === null ? {} : { runId: RunId.make(input.RunId) }),
    }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
  );
  return { Outcome: outcome, SharedWith: sharedWithThreadIds.length };
});

export const rewindImpl = implementation(rewindEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    revertThreadCheckpoint({
      commandId: CommandId.make(input.CommandId),
      threadId: ThreadId.make(input.ThreadId),
      turnCount: input.TurnCount,
      restoreFiles: input.RestoreFiles,
      ...(input.Checkpoint === null
        ? {}
        : { checkpointId: input.Checkpoint.Id, scopeId: input.Checkpoint.ScopeId }),
    }),
  );
});

export const forkThreadImpl = implementation(forkThreadEffect, async (input) => {
  const common = {
    commandId: CommandId.make(input.CommandId),
    sourceThreadId: ThreadId.make(input.SourceThreadId),
    targetThreadId: ThreadId.make(input.TargetThreadId),
    title: input.Title,
  };
  const exit = await runInEnvironment(
    input.EnvironmentId,
    input.RunId === null
      ? forkSideChat(common)
      : forkThreadFromRun({ ...common, runId: RunId.make(input.RunId) }),
  );
  if (Exit.isSuccess(exit)) return;
  if (isAtomCommandOutcomeUnknown(AsyncResult.failure(exit.cause))) throw unansweredFailure();
  throw thrownOf(exit.cause);
});

export const mergeBackImpl = implementation(mergeBackEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    mergeThreadBack({
      commandId: CommandId.make(input.CommandId),
      sourceThreadId: ThreadId.make(input.SourceThreadId),
      targetThreadId: ThreadId.make(input.TargetThreadId),
      runId: RunId.make(input.RunId),
    }),
  );
});

export const threadTitlesImpl = implementation(threadTitlesEffect, async (input, action) => ({
  Titles: await inEnvironment(
    input.EnvironmentId,
    request(ORCHESTRATION_V2_WS_METHODS.getThreadTitles, {
      threadIds: input.ThreadIds.map((id) => ThreadId.make(id)),
    }),
    action?.signal,
  ),
}));

export const threadLinksImpl = implementation(threadLinksEffect, async (input, action) => {
  const threads = await inEnvironment(
    input.EnvironmentId,
    request(ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata, {
      threadIds: input.ThreadIds.map((id) => ThreadId.make(id)),
    }),
    action?.signal,
  );
  return {
    Threads: Object.fromEntries(
      Object.entries(threads).map(([id, { title, projectId }]) => [
        id,
        { Title: title, ProjectId: projectId },
      ]),
    ),
  };
});

export const respondRequestImpl = implementation(respondRequestEffect, async (input) => {
  const common = {
    commandId: CommandId.make(input.CommandId),
    threadId: ThreadId.make(input.ThreadId),
    requestId: RuntimeRequestId.make(input.RequestId),
  };
  await inEnvironment(
    input.EnvironmentId,
    input.Dismiss
      ? dismissThreadUserInput(common)
      : input.Decision !== null
        ? respondToThreadApproval({
            ...common,
            decision: input.Decision,
            ...(input.Feedback === undefined ? {} : { feedback: input.Feedback }),
          })
        : respondToThreadUserInput({
            ...common,
            answers: input.Answers ?? {},
            ...(input.Attachments === undefined
              ? {}
              : { attachmentsByQuestionId: input.Attachments as never }),
            ...(input.ModelSelection === undefined
              ? {}
              : { modelSelection: input.ModelSelection as never }),
          }),
  );
});

export const queueCommandImpl = implementation(queueCommandEffect, async (input) => {
  const common = {
    commandId: CommandId.make(input.CommandId),
    threadId: ThreadId.make(input.ThreadId),
  };
  const operation = input.Operation;
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      EnvironmentSupervisor.EnvironmentSupervisor | SecureRandom.SecureRandom
    >,
  ) => inEnvironment(input.EnvironmentId, effect);
  switch (operation.Kind) {
    case "resume":
      return void (await run(resumeThreadQueue(common)));
    case "start":
      return void (await run(resumeThreadQueue({ ...common, runId: RunId.make(operation.RunId) })));
    case "steer":
      return void (await run(
        promoteQueuedRun({
          ...common,
          queuedRunId: RunId.make(operation.RunId),
          targetRunId: RunId.make(operation.TargetRunId),
        }),
      ));
    case "cancel":
      return void (await run(cancelQueuedRun({ ...common, runId: RunId.make(operation.RunId) })));
    case "reorder":
      return void (await run(
        reorderQueuedRun({
          ...common,
          runId: RunId.make(operation.RunId),
          beforeRunId: operation.BeforeRunId === null ? null : RunId.make(operation.BeforeRunId),
        }),
      ));
    case "edit":
      return void (await run(
        editQueuedRun({
          ...common,
          runId: RunId.make(operation.RunId),
          text: operation.Text,
          ...(operation.Attached === undefined
            ? {}
            : {
                edit: {
                  messageId: MessageId.make(operation.Attached.MessageId),
                  attachments: operation.Attached.Files as never,
                  ...(operation.Attached.Context === undefined
                    ? {}
                    : { context: operation.Attached.Context }),
                },
              }),
        }),
      ));
    default:
      operation satisfies never;
  }
});

export const threadCommandImpl = implementation(threadCommandEffect, async (input) => {
  const common = {
    commandId: CommandId.make(input.CommandId),
    threadId: ThreadId.make(input.ThreadId),
  };
  const command = input.Command;
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      EnvironmentSupervisor.EnvironmentSupervisor | SecureRandom.SecureRandom
    >,
  ) => inEnvironment(input.EnvironmentId, effect);
  switch (command.Kind) {
    case "settle":
      return void (await run(settleThread(common)));
    case "unsettle":
      return void (await run(
        unsettleThread({
          ...common,
          reason: "user",
          ...(command.RestoreUnsettledAt !== undefined && {
            restoreUnsettledAt: command.RestoreUnsettledAt,
          }),
        }),
      ));
    case "snooze":
      return void (await run(snoozeThread({ ...common, snoozedUntil: command.Until })));
    case "unsnooze":
      return void (await run(unsnoozeThread({ ...common, reason: "user" })));
    case "autoSettle":
      return void (await run(setThreadAutoSettle({ ...common, enabled: command.Enabled })));
    case "pin":
      return void (await run(
        pinThread({
          ...common,
          ...(command.OrderKey !== undefined && { orderKey: command.OrderKey }),
        }),
      ));
    case "reorderActive":
      return void (await run(reorderActiveThread({ ...common, orderKey: command.OrderKey })));
    case "unpin":
      return void (await run(unpinThread(common)));
    case "reorderPin":
      return void (await run(reorderPinnedThread({ ...common, orderKey: command.OrderKey })));
    case "rename":
      return void (await run(updateThreadMetadata({ ...common, title: command.Title })));
    case "group":
      return void (await run(
        setThreadGroup({ ...common, group: command.Group, expectedGroup: command.Expected }),
      ));
    case "visit":
      return void (await run(
        visitThread({
          ...common,
          visitedAt: command.VisitedAt,
          ...(command.Opened ? { opened: true } : {}),
          ...(command.SearchQuery ? { searchQuery: command.SearchQuery } : {}),
        }),
      ));
    case "regenerateTitle":
      return void (await run(
        updateThreadMetadata({
          commandId: CommandId.make(command.RequestId),
          threadId: common.threadId,
          regenerateTitle: true,
        }),
      ));
    case "markUnread":
      return void (await run(markThreadUnread(common)));
    case "archive":
      return void (await run(archiveThread(common)));
    case "unarchive":
      return void (await run(unarchiveThread(common)));
    case "delete":
      return void (await run(
        deleteThread(command.OnlyIfUnused ? { ...common, onlyIfUnused: true } : common),
      ));
    case "modelSelection":
      return void (await run(
        updateThreadMetadata({ ...common, modelSelection: command.Selection as never }),
      ));
    case "limitRecovery":
      return void (await run(
        updateThreadMetadata({
          ...common,
          limitRecovery: {
            runId: RunId.make(command.RunId),
            resetAt: command.ResetAt,
            ...(command.AutoResume === undefined ? {} : { autoResume: command.AutoResume }),
            ...(command.Snooze === undefined ? {} : { snooze: command.Snooze }),
          },
        }),
      ));
    case "runtimeMode":
      return void (await run(setThreadRuntimeMode({ ...common, runtimeMode: command.Mode })));
    case "branch":
      if (command.WorktreePath === undefined) {
        return void (await run(updateThreadMetadata({ ...common, branch: command.Branch })));
      }
      // The provider's session runs in the old folder until it is stopped.
      await run(stopThreadSession({ threadId: common.threadId }));
      return void (await run(
        updateThreadMetadata({
          ...common,
          branch: command.Branch,
          worktreePath: command.WorktreePath,
        }),
      ));
    case "linkPullRequest":
      return void (await run(
        linkThreadPullRequest({
          ...common,
          host: command.Host,
          repository: command.Repository,
          number: command.Number,
          url: command.Url,
          source: "manual",
        }),
      ));
    case "unlinkPullRequest":
      return void (await run(
        unlinkThreadPullRequest({
          ...common,
          host: command.Host,
          repository: command.Repository,
          number: command.Number,
        }),
      ));
    case "linkIssue": {
      const { Reference, Url, DisplayKey, Title } = command;
      return void (await run(
        linkThreadIssue({
          ...common,
          projectId: ProjectId.make(Reference.ProjectId),
          tracker: IssueTrackerKind.make(Reference.Tracker),
          host: Reference.Host,
          scope: Reference.Scope,
          key: Reference.Key,
          url: Url,
          displayKey: DisplayKey,
          title: Title,
          source: "manual",
        }),
      ));
    }
    case "unlinkIssue":
      return void (await run(
        unlinkThreadIssue({
          ...common,
          tracker: IssueTrackerKind.make(command.Reference.Tracker),
          host: command.Reference.Host,
          scope: command.Reference.Scope,
          key: command.Reference.Key,
        }),
      ));
    case "watchPullRequest":
      return void (await run(
        watchThreadPullRequest({
          ...common,
          host: command.Host,
          repository: command.Repository,
          number: command.Number,
          watching: command.Watching,
        }),
      ));
    case "stopSubagent":
      return void (await run(
        interruptThreadTurn({
          ...common,
          ...(command.SubagentId === null ? {} : { subagentId: NodeId.make(command.SubagentId) }),
        }),
      ));
    case "stopWorkflow":
      return await inEnvironment(
        input.EnvironmentId,
        requestGuarded(ORCHESTRATION_V2_WS_METHODS.stopWorkflow, {
          threadId: common.threadId,
          subagentId: NodeId.make(command.SubagentId),
        }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
      );
    case "stopGuestShare":
      return void (await run(closeGuestShare(common)));
    case "sendGuestMessage":
    case "dismissGuestMessage":
      return void (await run(
        resolveGuestMessage({
          ...common,
          guestMessageId: GuestMessageId.make(command.MessageId),
          decision: command.Kind === "sendGuestMessage" ? "send" : "dismiss",
        }),
      ));
    case "disconnect":
      return void (await run(stopThreadSession(common)));
    default:
      command satisfies never;
  }
});

export const projectCommandImpl = implementation(projectCommandEffect, async (input) => {
  const common = {
    commandId: CommandId.make(input.CommandId),
    projectId: ProjectId.make(input.ProjectId),
  };
  const command = input.Command;
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      EnvironmentSupervisor.EnvironmentSupervisor | SecureRandom.SecureRandom
    >,
  ) => inEnvironment(input.EnvironmentId, effect);
  switch (command.Kind) {
    case "create":
      return void (await run(
        createProject({
          ...common,
          title: command.Title,
          workspaceRoot: command.WorkspaceRoot,
          createWorkspaceRootIfMissing: true,
          defaultModelSelection: null,
        }),
      ));
    case "pin":
      return void (await run(updateProject({ ...common, pinned: true })));
    case "unpin":
      return void (await run(updateProject({ ...common, pinned: false })));
    case "archive":
      return void (await run(updateProject({ ...common, archived: true })));
    case "unarchive":
      return void (await run(updateProject({ ...common, archived: false })));
    case "rename":
      return void (await run(updateProject({ ...common, title: command.Title })));
    case "trackFolder":
      return void (await run(updateProject({ ...common, trackFolders: [command.Folder] })));
    case "untrackFolder":
      return void (await run(updateProject({ ...common, untrackFolders: [command.Path] })));
    case "icon":
      return void (await run(
        updateProject({
          ...common,
          faviconPath: command.FaviconPath,
          projectIcon: command.ProjectIcon,
        }),
      ));
    case "delete":
      return void (await run(
        deleteProject({
          ...common,
          ...(command.Force === true ? { force: true } : {}),
          ...(command.ExpectedThreadIds === undefined
            ? {}
            : { expectedThreadIds: command.ExpectedThreadIds.map((id) => ThreadId.make(id)) }),
          ...(command.SnapshotSequence === undefined
            ? {}
            : { snapshotSequence: command.SnapshotSequence }),
        }),
      ));
    default:
      command satisfies never;
  }
});

export const searchEntriesImpl = implementation(searchEntriesEffect, async (input, action) => {
  const result = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.projectsSearchEntries, {
      cwd: input.Cwd,
      query: input.Query.trim()
        .slice(0, 256)
        .replace(/[\uD800-\uDBFF]$/, ""),
      limit: input.Limit,
      ...(input.Kind === undefined ? {} : { kind: input.Kind }),
      ...(input.ImagesOnly === true ? { imageOnly: true } : {}),
    }),
    action?.signal,
  );
  return { Entries: result.entries.map(fileEntry), Truncated: result.truncated };
});

const isContentSearchError = Schema.is(ProjectSearchContentsError);

export const searchContentsImpl = implementation(searchContentsEffect, async (input, action) => {
  try {
    const result = await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.projectsSearchContents, {
        cwd: input.Cwd,
        query: input.Query,
        limit: input.Limit,
        caseSensitive: input.CaseSensitive,
        wholeWord: input.WholeWord,
        useRegex: input.UseRegex,
      }),
      action?.signal,
    );
    return {
      Kind: "found",
      Matches: result.matches.map((match) => ({ ...match, matchRanges: [...match.matchRanges] })),
      Truncated: result.truncated,
      InvalidRegex: input.UseRegex && result.regexFallbackError !== undefined,
    };
  } catch (error) {
    if (
      isServerError(error) &&
      isContentSearchError(error.cause) &&
      error.cause.failure === "search_index_scan_timed_out"
    )
      return { Kind: "indexing", Message: error.message };
    throw error;
  }
});

const fileEntry = ({ path, kind, ignored }: ProjectEntry): IFileEntry => ({
  path,
  kind,
  ...(ignored === true ? { ignored } : {}),
});

const MAX_LISTINGS = 4;
let listing = 0;
const waitingListings: Array<() => void> = [];

// Follows the request cap in apps/web/src/components/files/useDirectoryEntries.ts.
export const listEntriesImpl = implementation(listEntriesEffect, async (input, action) => {
  if (listing < MAX_LISTINGS) listing += 1;
  else await new Promise<void>((resolve) => waitingListings.push(resolve));
  try {
    action?.signal.throwIfAborted();
    const result = await onceConnected(
      input.EnvironmentId,
      request(WS_METHODS.projectsListEntries, {
        cwd: input.Cwd,
        directoryPath: input.Folder,
      }),
      action?.signal,
    );
    return { Entries: result.entries.map(fileEntry), Truncated: result.truncated };
  } finally {
    const next = waitingListings.shift();
    if (next === undefined) listing -= 1;
    else next();
  }
});

export const searchThreadsImpl = implementation(searchThreadsEffect, async (input, action) => {
  const result = await inEnvironment(
    input.EnvironmentId,
    request(ORCHESTRATION_V2_WS_METHODS.searchThreads, {
      query: input.Query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_LENGTH).trim(),
      ...(input.ProjectIds === undefined
        ? {}
        : { projectIds: input.ProjectIds.map((id) => ProjectId.make(id)) }),
      ...(input.OlderSettledBefore === undefined
        ? {}
        : {
            olderSettledBefore: input.OlderSettledBefore,
            ...(input.TitlesOnly === true ? { titlesOnly: true } : {}),
          }),
    }),
    action?.signal,
  );
  const environmentId = EnvironmentId.make(input.EnvironmentId);
  return {
    Matches: result.matches.map((match) => ({ ...match, environmentId })),
    Older:
      result.threads === undefined || result.snapshotSequence === undefined
        ? null
        : olderRows({ snapshotSequence: result.snapshotSequence, threads: result.threads }),
  };
});

const findStartOf = ({ EntryId, Occurrence, Near }: IFindStart) => ({
  entryId: EntryId,
  occurrence: Occurrence,
  ...(Near === undefined ? {} : { near: { before: Near.Before, after: Near.After } }),
});

export const searchThreadImpl = implementation(searchThreadEffect, async (input, action) => {
  const result = await inEnvironment(
    input.EnvironmentId,
    request(ORCHESTRATION_V2_WS_METHODS.searchThread, {
      threadId: ThreadId.make(input.ThreadId),
      query: input.Query,
      theme: input.Theme,
      ...(input.Start === null ? {} : { start: findStartOf(input.Start) }),
      ...(input.Offset === 0 ? {} : { offset: input.Offset }),
    }),
    action?.signal,
  );
  return {
    Total: result.totalMatches,
    Index: result.activeIndex,
    Match:
      result.match === null
        ? null
        : { EntryId: result.match.entryId, Occurrence: result.match.occurrence },
    Entries: (result.navigation ?? []).map((entry) => ({
      EntryId: entry.entryId,
      First: entry.startIndex,
      Count: entry.count,
    })),
  };
});

const encodeThreads = Schema.encodeSync(wireCodec(Schema.Array(OrchestrationV2ThreadShell)));

const olderRows = (read: {
  readonly snapshotSequence: number;
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
}): IOlderRows => ({
  SnapshotSequence: read.snapshotSequence,
  Threads: encodeThreads(read.threads) as unknown as IWireThreadShell[],
});

export const olderSettledImpl = implementation(olderSettledEffect, async (input, action) => {
  const page = await inEnvironment(
    input.EnvironmentId,
    request(ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads, {
      before: {
        settledAt: input.Before.settledAt,
        ...(input.Before.threadId === undefined
          ? {}
          : { threadId: ThreadId.make(input.Before.threadId) }),
      },
      ...(input.ProjectIds === null
        ? {}
        : { projectIds: input.ProjectIds.map((id) => ProjectId.make(id)) }),
      limit: input.Limit,
      compactShell: true,
      compactIds: true,
    }),
    action?.signal,
  );
  return { ...olderRows(page), Counts: countsOf(page.counts) };
});

export const threadFamilyImpl = implementation(threadFamilyEffect, async (input, action) =>
  olderRows(
    await inEnvironment(
      input.EnvironmentId,
      request(ORCHESTRATION_V2_WS_METHODS.getThreadFamily, {
        threadId: ThreadId.make(input.ThreadId),
        compactShell: true,
        compactIds: true,
      }),
      action?.signal,
    ),
  ),
);

export const browseFoldersImpl = implementation(browseFoldersEffect, async (input, action) => {
  const listing = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.filesystemBrowse, {
      partialPath: input.PartialPath,
      ...(input.Cwd === null ? {} : { cwd: input.Cwd }),
    }),
    action?.signal,
  );
  return {
    ParentPath: listing.parentPath,
    Entries: listing.entries.map((entry) => ({ name: entry.name, fullPath: entry.fullPath })),
  };
});

export const fileKindsImpl = implementation(fileKindsEffect, async (input, action) => {
  const result = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.filesystemGetMetadata, { paths: input.Paths }),
    action?.signal,
  );
  return result.entries.map((entry) => entry?.kind ?? null);
});

export const fileSizeImpl = implementation(fileSizeEffect, async (input, action) => {
  const result = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.filesystemGetMetadata, { paths: [input.Path] }),
    action?.signal,
  );
  return result.entries[0]?.byteLength ?? null;
});

// Follows searchRoot and literalFile in apps/web/src/components/ChatMarkdown.tsx.
export const agentFileImpl = implementation(agentFileEffect, (input, action) => {
  const exactPath = exactLinkPath(input.Path);
  const searchFolder = async (root: string) => {
    const query = workspaceLinkLookupQuery(input.Path, root);
    if (query === null) return { root, entries: [] };
    const found = await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.projectsSearchEntries, {
        cwd: root,
        query,
        limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
        kind: "file",
      }),
      action?.signal,
    ).catch(() => null);
    return { root, entries: found?.entries ?? [] };
  };
  const literalFile = async (roots: readonly string[]) => {
    const paths = roots.map((root) => resolveWorkspaceFilePath(exactPath, root));
    const { entries } = await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.filesystemGetMetadata, { paths }),
      action?.signal,
    );
    return paths.find((_, index) => entries[index]?.kind === "file") ?? null;
  };
  return findAgentReplyFile(input.Path, [() => input.Folders], literalFile, searchFolder);
});

export const startCloneImpl = implementation(startCloneEffect, (input) =>
  refusalOf(
    runCommand(sourceControl.startProjectClone, {
      environmentId: EnvironmentId.make(input.EnvironmentId),
      input: {
        projectId: ProjectId.make(input.ProjectId),
        title: input.Title,
        createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
        remoteUrl: input.RemoteUrl,
        destinationPath: input.DestinationPath,
      },
    }),
  ),
);

export const cloneControlImpl = implementation(cloneControlEffect, async (input) => {
  await runCommand(
    input.Kind === "cancel" ? sourceControl.cancelProjectClone : sourceControl.retryProjectClone,
    {
      environmentId: EnvironmentId.make(input.EnvironmentId),
      input: { projectId: ProjectId.make(input.ProjectId) },
    },
  );
});

export const newProjectImpl = implementation(newProjectEffect, async (input) => {
  const created = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.projectsCreateNew, { name: input.Name }),
  );
  return {
    ProjectId: created.projectId,
    WorkspaceRoot: created.workspaceRoot,
    CommitError: created.commitError ?? null,
  };
});

export const scratchProjectImpl = implementation(scratchProjectEffect, async (input) => {
  const { projectId } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.projectsEnsureScratch, {}),
  );
  return projectId;
});

export const openInFileManagerImpl = implementation(openInFileManagerEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.shellOpenInEditor, {
      cwd: input.Path,
      editor: "file-manager",
      position: {},
      ...(input.Reveal === true ? { reveal: true } : {}),
    }),
  );
});

export const openInEditorImpl = implementation(openInEditorEffect, async (input) => {
  const config = await inEnvironment(input.EnvironmentId, request(WS_METHODS.serverGetConfig, {}));
  const editor = preferredEditor(config.availableEditors, input.Stored);
  if (editor === null) throw serverFailure(`No editor on this machine can open ${input.Path}.`);
  await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.shellOpenInEditor, {
      cwd: input.Path,
      editor,
      ...(input.Exact === true ? { position: {} } : {}),
      ...(input.ProjectRoot === null ? {} : { projectRoot: input.ProjectRoot }),
    }),
  );
  return editor;
});

export const openEditorLinkImpl = implementation(openEditorLinkEffect, (input) => {
  window.location.assign(input.Url);
});

/** Falls back to typing `exit` when the server won't close the shell. */
export const closeTerminalImpl = implementation(closeTerminalEffect, async (input) => {
  const ids = { threadId: input.ThreadId, terminalId: input.TerminalId };
  await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.terminalClose, { ...ids, deleteHistory: true }).pipe(
      Effect.asVoid,
      Effect.catch((refusal) =>
        request(WS_METHODS.terminalWrite, { ...ids, data: "exit\n" }).pipe(
          Effect.asVoid,
          Effect.mapError(() => refusal),
        ),
      ),
    ),
  );
});

export const stopLocalServerImpl = implementation(stopLocalServerEffect, async (input) => {
  await inEnvironment(
    input.EnvironmentId,
    requestGuarded(WS_METHODS.previewStopLocalServer, { pid: input.Pid, port: input.Port }).pipe(
      Effect.provideService(RpcPermissionGuard, allowAll),
    ),
  );
});

export const threadDiffImpl = implementation(threadDiffEffect, async (input, action) => {
  const threadId = ThreadId.make(input.ThreadId);
  // Follows useCheckpointDiff in apps/web/src/state/queries.ts, which reads a range from the
  // thread's start as the whole thread's diff.
  const result =
    input.FromTurnCount === 0
      ? await inEnvironment(
          input.EnvironmentId,
          request(ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff, {
            threadId,
            toTurnCount: input.ToTurnCount,
            ignoreWhitespace: input.IgnoreWhitespace,
          }),
          action?.signal,
        )
      : await inEnvironment(
          input.EnvironmentId,
          request(ORCHESTRATION_V2_WS_METHODS.getTurnDiff, {
            threadId,
            fromTurnCount: input.FromTurnCount,
            toTurnCount: input.ToTurnCount,
            ignoreWhitespace: input.IgnoreWhitespace,
          }),
          action?.signal,
        );
  return {
    Diff: result.diff,
    Repositories: (result.repositories ?? []).map((repository) => ({ ...repository })),
  };
});

export const taskFolderImpl = implementation(taskFolderEffect, async (input, action) => {
  const { taskFolder } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.workspaceTaskFolder, { worktreePath: input.WorktreePath }),
    action?.signal,
  );
  return taskFolder === null ? null : taskFolder.projectIsWorktree;
});

const encodeTurnItem = Schema.encodeSync(wireCodec(OrchestrationV2TurnItem));

export const turnItemImpl = implementation(turnItemEffect, async (input, action) => {
  const { item } = await inEnvironment(
    input.EnvironmentId,
    request(ORCHESTRATION_V2_WS_METHODS.getTurnItem, {
      threadId: ThreadId.make(input.ThreadId),
      itemId: TurnItemId.make(input.ItemId),
    }),
    action?.signal,
  );
  return item === null ? null : (encodeTurnItem(item) as IWireTurnItem);
});

export const mcpAppImpl = implementation(mcpAppEffect, async (input, action) => {
  const target = { threadId: ThreadId.make(input.ThreadId), itemId: TurnItemId.make(input.ItemId) };
  const ask = input.Request;
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      EnvironmentSupervisor.EnvironmentSupervisor | SecureRandom.SecureRandom
    >,
  ) => inEnvironment(input.EnvironmentId, effect, action?.signal);
  switch (ask.Kind) {
    case "toolInfo":
      return run(request(WS_METHODS.mcpAppsToolInfo, { ...target, name: ask.Name }));
    case "callTool":
      return run(
        request(WS_METHODS.mcpAppsCallTool, {
          ...target,
          name: ask.Name,
          arguments: ask.Arguments,
        }),
      );
    case "readResource":
      return run(request(WS_METHODS.mcpAppsReadResource, { ...target, uri: ask.Uri }));
    case "updateModelContext":
      await run(
        request(WS_METHODS.mcpAppsUpdateModelContext, {
          ...target,
          conversationThreadId: ThreadId.make(ask.ConversationThreadId),
          ...(ask.Content === undefined ? {} : { content: ask.Content }),
          ...(ask.StructuredContent === undefined
            ? {}
            : { structuredContent: ask.StructuredContent }),
        }),
      );
      return null;
  }
});

export const assetUrlImpl = implementation(assetUrlEffect, async (input, action) => {
  const run = input.WaitForSession ? onceConnected : inEnvironment;
  const { relativeUrl, expiresAt, imageDimensions, fileRevision, mcpAppDocumentProof } = await run(
    input.EnvironmentId,
    request(WS_METHODS.assetsCreateUrl, { resource: input.Resource }),
    action?.signal,
  );
  return {
    Url: relativeUrl,
    ExpiresAt: expiresAt,
    ...(imageDimensions === undefined
      ? {}
      : { Size: { Width: imageDimensions.width, Height: imageDimensions.height } }),
    ...(fileRevision === undefined ? {} : { FileRevision: fileRevision }),
    ...(mcpAppDocumentProof === undefined ? {} : { McpAppDocumentProof: mcpAppDocumentProof }),
  };
});

const isProjectReadFileError = Schema.is(ProjectReadFileError);

// Follows useProjectFileQuery in apps/web/src/components/files/projectFilesQueryState.ts.
export const readProjectFileImpl = implementation(readProjectFileEffect, (input, action) =>
  (input.WaitForSession ? onceConnected : inEnvironment)(
    input.EnvironmentId,
    request(WS_METHODS.projectsReadFile, { cwd: input.Cwd, relativePath: input.Path }).pipe(
      Effect.map((read) => ({
        Kind: "text" as const,
        Contents: read.contents,
        ByteLength: read.byteLength,
        Truncated: read.truncated,
        ...(read.readOnly === true && { ReadOnly: true as const }),
      })),
      Effect.catchIf(isProjectReadFileError, (failure) =>
        Effect.succeed({
          Kind: "error" as const,
          Message: failure.message,
          Failure: failure.failure ?? null,
          Operation: failure.operation ?? null,
          AttemptedPath: failure.resolvedPath ?? failure.operationPath ?? null,
          Cwd: failure.cwd ?? null,
        }),
      ),
    ),
    action?.signal,
  ),
);

const isProjectWriteFileError = Schema.is(ProjectWriteFileError);

export const writeProjectFileImpl = implementation(writeProjectFileEffect, async (input) => {
  const exit = await runInEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.projectsWriteFile, {
      cwd: input.Cwd,
      relativePath: input.Path,
      contents: input.Contents,
      ...(input.Replaces === null ? {} : { ifRevisions: input.Replaces }),
    }),
  );
  if (Exit.isSuccess(exit)) return { Kind: "saved" as const };
  const failure = Cause.squash(exit.cause);
  const answered = !Cause.hasDies(exit.cause) && isProjectWriteFileError(failure);
  if (answered && failure.failure === "changed_on_disk") return { Kind: "changed" as const };
  const thrown = thrownOf(exit.cause);
  return {
    Kind: "failed" as const,
    Message: isServerError(thrown) ? thrown.message : errorText(thrown),
    Unanswered: !answered,
  };
});

// Follows the text fetch in apps/web/src/components/files/AttachmentFilePreview.tsx.
export const assetTextImpl = implementation(assetTextEffect, async (input, action) => {
  const { relativeUrl } = await inEnvironment(
    input.EnvironmentId,
    request(WS_METHODS.assetsCreateUrl, { resource: input.Resource }),
    action?.signal,
  );
  const signal = action?.signal ?? new AbortController().signal;
  return previewText(
    (isRetry) =>
      serverDownload(relativeUrl, {
        signal,
        ...(input.SizeBytes > 0
          ? { headers: { Range: `bytes=0-${FILE_TEXT_PREVIEW_MAX_BYTES}` } }
          : {}),
        cache: isRetry ? "reload" : "default",
      }),
    signal,
  );
});

const followOnce = <A, E>(
  environmentId: string,
  effect: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
  signal?: AbortSignal,
) =>
  settle(
    connectionRuntime.runPromiseExit(
      EnvironmentRegistry.EnvironmentRegistry.pipe(
        Effect.flatMap((registry) =>
          registry
            .followStream(EnvironmentId.make(environmentId), Stream.fromEffect(effect))
            .pipe(Stream.runHead),
        ),
        Effect.map(Option.getOrThrow),
      ),
      { signal },
    ),
  );

/** `onceRegistered` for a read whose refusal should show at once: it retries only the connection. */
export const onceConnected = <A, E>(
  environmentId: string,
  effect: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
  signal?: AbortSignal,
) =>
  followOnce(
    environmentId,
    effect.pipe(
      Effect.retry({
        times: 120,
        schedule: Schedule.spaced("250 millis"),
        while: isRpcUnavailable,
      }),
    ),
    signal,
  );

/** A read that can run at startup: it waits for the environment to register and connect. */
export const onceRegistered = <A, E>(
  environmentId: string,
  effect: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
  signal?: AbortSignal,
) =>
  followOnce(
    environmentId,
    effect.pipe(Effect.retry({ times: 30, schedule: Schedule.spaced("1 second") })),
    signal,
  );
