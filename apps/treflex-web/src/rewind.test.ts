import { fireResource, fireTimer, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { selectThread } from "./Environment";
import type { IForkThread, IMergeBack, IRewind } from "./Infrastructure/commandEffects";
import type { IStoredAttachment } from "./Infrastructure/draftMemory";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireProjection, IWireThreadEvent, IWireTurnItem } from "./Infrastructure/wire";
import { getDefaultOpenThread, type IOpenThread } from "./OpenThread";
import {
  availableRevertTurnCounts,
  canForkItem,
  findRevertCheckpoint,
  type IRewindWatch,
  revertTurnCounts,
  rewindOutcome,
  rewindWatch,
  rewoundPrompt,
  threadStartAvailable,
  unsettledRunId,
} from "./rewind";
import { openView } from "./Settings";
import {
  chooseRewind,
  editFromHere,
  forkFromRun,
  type IRewindChoice,
  mergeBack,
  revertTargets,
  rewindConfirm,
  RewindTimeout,
  setDraft,
  threadWorking,
} from "./ThreadSession";
import { chipOf, commentOn } from "./testing/comments";
import {
  configSnapshot,
  connect,
  copy,
  ENV,
  type IEffectStubs,
  inFlightOf,
  type ITestServer,
  replayProvider,
} from "./testing/server";
import {
  assistantItem,
  commandItem,
  emptyProjection,
  event,
  localRow,
  run,
  snapshotOf,
  THREAD_ID,
  thread,
} from "./testing/threadFixture";

type ICheckpoint = IOpenThread["Checkpoints"][string];

const runId = (ordinal: number) => `run-${ordinal}`;

function userItem(ordinal: number, inputIntent = "turn_start", id = `user-${ordinal}`) {
  return {
    ...commandItem(id, runId(ordinal), ordinal * 2),
    type: "user_message",
    messageId: `message-${id}`,
    text: "user",
    inputIntent,
    attachments: [],
  } as unknown as IWireTurnItem;
}

const turn = (ordinal: number): IWireTurnItem[] => [
  userItem(ordinal),
  assistantItem(`assistant-${ordinal}`, runId(ordinal), ordinal * 2 + 1, "assistant"),
];

function checkpoint(
  ordinal: number,
  status: ICheckpoint["status"] = "ready",
  run = runId(ordinal),
): ICheckpoint {
  return {
    id: `checkpoint-${ordinal}`,
    scopeId: "scope-1",
    runId: run,
    appRunOrdinal: ordinal,
    ordinalWithinScope: ordinal,
    status,
    files: [],
  } as unknown as ICheckpoint;
}

const startCheckpoint = (status: ICheckpoint["status"] = "ready") =>
  ({
    ...checkpoint(0, status),
    id: "checkpoint-start",
    runId: null,
    appRunOrdinal: null,
  }) as unknown as ICheckpoint;

function threadOf(
  items: ReadonlyArray<IWireTurnItem>,
  checkpoints: ReadonlyArray<ICheckpoint>,
  inherited: ReadonlyArray<IWireTurnItem> = [],
): IOpenThread {
  const open = {
    ...getDefaultOpenThread("env-1", THREAD_ID),
    $Id: "open-1",
    Thread: thread(),
  } as IOpenThread;
  for (const item of inherited) {
    open.Timeline.push(item.id);
    open.Rows[item.id] = { visibility: "inherited", sourceThreadId: item.threadId };
    open.InheritedItems[item.id] = item;
  }
  for (const item of items) {
    open.Timeline.push(item.id);
    open.Rows[item.id] = { visibility: "local", sourceThreadId: item.threadId };
    open.TurnItems[item.id] = item;
    if (item.runId !== null && open.Runs[item.runId] === undefined) {
      open.Runs[item.runId] = run(item.runId, Number(item.runId.slice(4)));
    }
  }
  for (const held of checkpoints) open.Checkpoints[held.id] = held;
  return open;
}

function patchThread(open: IOpenThread, patch: Record<string, unknown>): void {
  open.Thread = { ...open.Thread!, ...patch } as IOpenThread["Thread"];
}

const targets = (
  ordinals: ReadonlyArray<number>,
  checkpoints: ReadonlyArray<ICheckpoint>,
  options: { ThreadStart?: boolean; UnsettledRunId?: string | null } = {},
) =>
  revertTurnCounts(threadOf(ordinals.flatMap(turn), checkpoints), {
    ThreadStart: options.ThreadStart ?? true,
    UnsettledRunId: options.UnsettledRunId ?? null,
  });

describe("revertTurnCounts", () => {
  it("assigns run rollback to the turn-start message instead of a later steer", () => {
    const items = [
      userItem(1),
      userItem(1, "steer", "steer-1"),
      assistantItem("assistant-1", runId(1), 3, "Done"),
    ];
    expect(
      revertTurnCounts(threadOf(items, [checkpoint(1)]), {
        ThreadStart: true,
        UnsettledRunId: null,
      }),
    ).toEqual({ "user-1": 0 });
  });

  it("keeps rewound and stopped runs editable at the previous visible checkpoint", () => {
    // Runs 1 and 3 were rewound; run 5 stopped without capturing a checkpoint.
    expect(targets([2, 4, 5], [checkpoint(2), checkpoint(3, "stale"), checkpoint(4)])).toEqual({
      "user-2": 0,
      "user-4": 2,
      "user-5": 4,
    });
    expect(targets([2], [checkpoint(1, "stale")])).toEqual({ "user-2": 0 });
    // Without file snapshots, missing checkpoints still pin the conversation.
    expect(targets([1, 2], [checkpoint(1, "missing"), checkpoint(2, "missing")])).toEqual({
      "user-1": 0,
      "user-2": 1,
    });
  });

  it("preserves a notification-only wake run while ignoring inherited and unrelated work", () => {
    const notification = {
      ...commandItem("wake-item", runId(2), 4),
      type: "notification",
      source: { kind: "delegated_task", taskIds: ["task-1"] },
      outcome: "unknown",
      summary: "Delegated task finished",
    } as unknown as IWireTurnItem;
    const inherited = {
      ...notification,
      id: "inherited-wake",
      threadId: "parent-thread",
      runId: runId(7),
    } as IWireTurnItem;
    const items = [
      ...turn(1),
      notification,
      commandItem("background-work", runId(8), 5),
      ...turn(3),
    ];
    expect(
      revertTurnCounts(
        threadOf(
          items,
          [checkpoint(1), checkpoint(2), checkpoint(3), checkpoint(7), checkpoint(8)],
          [inherited],
        ),
        { ThreadStart: true, UnsettledRunId: null },
      ),
    ).toEqual({ "user-1": 0, "user-3": 2 });
  });

  it("hides edit when the predecessor is unavailable or the run is unsettled", () => {
    expect(targets([1, 2], [checkpoint(2)])).toEqual({ "user-1": 0 });
    expect(targets([1, 2], [checkpoint(1, "stale"), checkpoint(2)])).toEqual({ "user-1": 0 });
    // Earlier history is paged out, so the first loaded run's predecessor is unknown.
    expect(targets([4, 5], [checkpoint(4), checkpoint(5)], { ThreadStart: false })).toEqual({
      "user-5": 4,
    });
    expect(targets([1, 2], [checkpoint(1), checkpoint(2)], { UnsettledRunId: runId(2) })).toEqual({
      "user-1": 0,
    });
  });

  it("can edit a cancelled run but cannot target its checkpoint without a provider turn", () => {
    expect(
      revertTurnCounts(
        threadOf([1, 2, 3].flatMap(turn), [checkpoint(1), checkpoint(2), checkpoint(3)]),
        {
          ThreadStart: true,
          UnsettledRunId: null,
          Available: new Map([
            [null, 0],
            [runId(1), 1],
          ]),
        },
      ),
    ).toEqual({ "user-1": 0, "user-2": 1 });
  });

  it("offers the thread start only when the available counts include it", () => {
    expect(
      revertTurnCounts(threadOf([1, 2].flatMap(turn), [checkpoint(1), checkpoint(2)]), {
        ThreadStart: true,
        UnsettledRunId: null,
        Available: new Map([[runId(1), 1]]),
      }),
    ).toEqual({ "user-2": 1 });
  });

  it("leaves inherited history uneditable and restores the first local run to thread start", () => {
    const inherited = turn(7).map(
      (item) => ({ ...item, threadId: "parent-thread" }) as IWireTurnItem,
    );
    expect(
      revertTurnCounts(threadOf(turn(2), [checkpoint(7), checkpoint(2)], inherited), {
        ThreadStart: true,
        UnsettledRunId: null,
      }),
    ).toEqual({ "user-2": 0 });
  });

  it("skips a queued message that hasn't started", () => {
    const queued = { ...userItem(2, "queued_turn"), status: "pending" } as IWireTurnItem;
    expect(
      revertTurnCounts(threadOf([...turn(1), queued], [checkpoint(1)]), {
        ThreadStart: true,
        UnsettledRunId: null,
      }),
    ).toEqual({ "user-1": 0 });
  });
});

describe("findRevertCheckpoint", () => {
  it("finds the thread start or the run's latest rewindable checkpoint", () => {
    const later = { ...checkpoint(1), id: "checkpoint-1b" } as ICheckpoint;
    const checkpoints = [startCheckpoint(), checkpoint(1), later, checkpoint(2, "error")];
    const open = threadOf([], checkpoints);
    expect(findRevertCheckpoint(open, 0)?.id).toBe("checkpoint-start");
    expect(findRevertCheckpoint(open, 1)?.id).toBe("checkpoint-1b");
    expect(findRevertCheckpoint(open, 2)?.id).toBe("checkpoint-2");
    expect(findRevertCheckpoint(threadOf([], [checkpoint(3, "stale")]), 3)).toBeUndefined();
    expect(findRevertCheckpoint(threadOf([], [startCheckpoint("missing")]), 0)?.id).toBe(
      "checkpoint-start",
    );
  });

  it("matches a conversation-only checkpoint without a run ordinal by its scope ordinal", () => {
    const conversationOnly = {
      ...checkpoint(2, "missing"),
      appRunOrdinal: null,
      runId: null,
      conversationOnly: true,
    } as unknown as ICheckpoint;
    const baseline = { ...conversationOnly, id: "baseline", conversationOnly: undefined };
    expect(findRevertCheckpoint(threadOf([], [conversationOnly]), 2)?.id).toBe("checkpoint-2");
    expect(findRevertCheckpoint(threadOf([], [baseline as ICheckpoint]), 2)).toBeUndefined();
  });

  it("never picks a tracked repository's baseline as the thread start", () => {
    const baseline = {
      ...startCheckpoint(),
      id: "checkpoint-repo",
      scopeId: "scope-repo",
    } as unknown as ICheckpoint;
    const open = threadOf([], [startCheckpoint(), baseline]);
    open.CheckpointScopes["scope-repo"] = {
      id: "scope-repo",
      repositoryPath: "/work/lib",
    } as never;
    expect(findRevertCheckpoint(open, 0)?.id).toBe("checkpoint-start");
  });
});

describe("threadStartAvailable", () => {
  it("needs a thread-start checkpoint and the whole history loaded", () => {
    const open = threadOf(turn(1), [startCheckpoint(), checkpoint(1)]);
    expect(threadStartAvailable(open)).toBe(true);
    open.History = { $Id: "window", ThreadId: THREAD_ID, Cursor: "c", HasMore: true } as never;
    expect(threadStartAvailable(open)).toBe(false);
    expect(threadStartAvailable(threadOf(turn(1), [checkpoint(1)]))).toBe(false);
  });

  it("still counts the thread start with parent history paged out once this fork's marker shows", () => {
    const open = threadOf(turn(1), [startCheckpoint(), checkpoint(1)]);
    open.History = { $Id: "window", ThreadId: THREAD_ID, Cursor: "c", HasMore: true } as never;
    const fork = (targetThreadId: string) =>
      ({
        ...commandItem(`fork-${targetThreadId}`, null, 1),
        threadId: "parent-thread",
        type: "fork",
        targetThreadId,
      }) as unknown as IWireTurnItem;
    const showSynthetic = (item: IWireTurnItem) => {
      open.Timeline.unshift(item.id);
      open.Rows[item.id] = { visibility: "synthetic", sourceThreadId: item.threadId };
      open.InheritedItems[item.id] = item;
    };
    showSynthetic(fork("another-thread"));
    expect(threadStartAvailable(open)).toBe(false);
    showSynthetic(fork(THREAD_ID));
    expect(threadStartAvailable(open)).toBe(true);
  });
});

describe("unsettledRunId", () => {
  it("names the newest run until it completes", () => {
    const open = threadOf(turn(1), []);
    expect(unsettledRunId(open)).toBeNull();
    open.Runs[runId(2)] = { ...run(runId(2), 2, "running"), completedAt: null };
    expect(unsettledRunId(open)).toBe(runId(2));
    open.Runs[runId(2)] = run(runId(2), 2, "interrupted");
    expect(unsettledRunId(open)).toBeNull();
  });
});

describe("availableRevertTurnCounts", () => {
  const providerThreadId = "provider-thread";

  function projection(providerSessionId: string | null): IOpenThread {
    const open = threadOf([], []);
    patchThread(open, { activeProviderThreadId: providerThreadId });
    open.ProviderThreads[providerThreadId] = {
      id: providerThreadId,
      providerInstanceId: open.Thread!.modelSelection.instanceId,
      providerSessionId,
    } as never;
    for (const ordinal of [1, 2, 3]) {
      open.Runs[runId(ordinal)] = {
        ...run(runId(ordinal), ordinal),
        activeAttemptId: `attempt-${ordinal}`,
      } as never;
      open.Attempts[`attempt-${ordinal}`] = {
        id: `attempt-${ordinal}`,
        providerTurnId: null,
      } as never;
    }
    const providerTurn = (ordinal: number, attempt: number, threadId: string) => {
      const id = `turn-${attempt}-${ordinal}`;
      open.ProviderTurns[id] = {
        id,
        runAttemptId: `attempt-${attempt}`,
        ordinal,
        providerThreadId: threadId,
      } as never;
    };
    // Run 2's latest turn moved to another provider thread, so its checkpoint cannot restore
    // this conversation.
    providerTurn(1, 1, providerThreadId);
    providerTurn(1, 2, providerThreadId);
    providerTurn(2, 2, "other-provider-thread");
    providerTurn(1, 3, providerThreadId);
    for (const ordinal of [1, 2, 3])
      open.Checkpoints[`checkpoint-${ordinal}`] = checkpoint(ordinal);
    return open;
  }

  it("offers the thread start and runs whose latest turn is on the active provider thread", () => {
    expect(availableRevertTurnCounts(projection("session"))).toEqual(
      new Map([
        [null, 0],
        [runId(1), 1],
        [runId(3), 3],
      ]),
    );
  });

  it("needs a run's checkpoint that isn't stale", () => {
    const open = projection("session");
    open.Checkpoints["checkpoint-1"] = checkpoint(1, "stale");
    delete open.Checkpoints["checkpoint-3"];
    expect(availableRevertTurnCounts(open)).toEqual(new Map([[null, 0]]));
    open.Checkpoints["checkpoint-1"] = checkpoint(1, "error");
    expect(availableRevertTurnCounts(open).get(runId(1))).toBe(1);
  });

  it("adds the failed run before an inline provider handoff", () => {
    const open = projection("session");
    open.ProviderThreads[providerThreadId] = {
      ...open.ProviderThreads[providerThreadId]!,
      firstRunOrdinal: 3,
    } as never;
    open.Runs[runId(2)] = {
      ...open.Runs[runId(2)]!,
      status: "failed",
      checkpointId: null,
      providerThreadId: "other-provider-thread",
    } as never;
    open.Checkpoints["checkpoint-2"] = {
      ...checkpoint(2, "missing"),
      appRunOrdinal: null,
      runId: null,
      conversationOnly: true,
    } as never;
    const handoff = (status: string) => {
      open.ContextHandoffs.handoff = {
        id: "handoff",
        toProviderThreadId: providerThreadId,
        fromProviderThreadIds: ["other-provider-thread"],
        coveredRunOrdinals: { from: 1, to: 2 },
        strategy: "full_thread_summary",
        status: "ready",
        delivery: { status },
      } as never;
    };
    handoff("pending");
    expect(availableRevertTurnCounts(open).has(runId(2))).toBe(false);
    handoff("inline");
    expect(availableRevertTurnCounts(open).get(runId(2))).toBe(2);
  });

  it("offers nothing without a provider session to rewind", () => {
    expect(availableRevertTurnCounts(projection(null)).size).toBe(0);
  });
});

describe("rewind landing", () => {
  function rewound(): { open: IOpenThread; watch: IRewindWatch } {
    const open = threadOf([...turn(1), ...turn(2)], [checkpoint(1), checkpoint(2)]);
    patchThread(open, { activeProviderThreadId: "provider-thread" });
    open.ProviderThreads["provider-thread"] = {
      id: "provider-thread",
      providerInstanceId: "codex",
      appThreadId: THREAD_ID,
      ownerNodeId: null,
      lastRunOrdinal: 2,
    } as never;
    const watch = rewindWatch(open, 1, "command-1");
    if (watch === null) throw new Error("Expected a settled run past the target.");
    return { open, watch };
  }

  it("waits for the witness run to roll back and the provider thread to reach the target", () => {
    const { open, watch } = rewound();
    expect(watch.WitnessRunId).toBe(runId(2));
    expect(rewindOutcome(open, watch)).toBeNull();
    open.Runs[runId(2)]!.status = "rolled_back";
    expect(rewindOutcome(open, watch)).toBeNull();
    open.ProviderThreads["provider-thread"]!.lastRunOrdinal = 1;
    expect(rewindOutcome(open, watch)).toEqual({ Done: true });
  });

  it("reports this rewind's failure and ignores another's", () => {
    const { open, watch } = rewound();
    patchThread(open, { rollbackFailure: { requestId: "command-0", message: "Older failure" } });
    expect(rewindOutcome(open, watch)).toBeNull();
    patchThread(open, {
      rollbackFailure: { requestId: "command-1", message: "Provider refused" },
    });
    expect(rewindOutcome(open, watch)).toEqual({ Error: "Provider refused" });
  });

  it("accepts the fresh root session Claude starts when rewinding to thread start", () => {
    const open = threadOf(turn(1), [startCheckpoint(), checkpoint(1)]);
    patchThread(open, { activeProviderThreadId: "provider-old" });
    open.ProviderThreads["provider-old"] = {
      id: "provider-old",
      providerInstanceId: "claude",
      appThreadId: THREAD_ID,
      ownerNodeId: null,
      lastRunOrdinal: 1,
    } as never;
    const watch = rewindWatch(open, 0, "command-1")!;
    open.Runs[runId(1)]!.status = "rolled_back";
    open.ProviderThreads["provider-new"] = {
      id: "provider-new",
      providerInstanceId: "claude",
      appThreadId: THREAD_ID,
      ownerNodeId: null,
      lastRunOrdinal: null,
    } as never;
    expect(rewindOutcome(open, watch)).toEqual({ Done: true });
  });

  it("accepts a fresh root session when the active one's first run follows the target", () => {
    const open = threadOf([...turn(1), ...turn(2), ...turn(3)], [checkpoint(1), checkpoint(2)]);
    patchThread(open, { activeProviderThreadId: "provider-old" });
    const root = {
      providerInstanceId: "claude",
      appThreadId: THREAD_ID,
      ownerNodeId: null,
    };
    open.ProviderThreads["provider-old"] = {
      ...root,
      id: "provider-old",
      firstRunOrdinal: 3,
      lastRunOrdinal: 3,
    } as never;
    const watch = rewindWatch(open, 2, "command-1")!;
    open.Runs[runId(3)]!.status = "rolled_back";
    open.ProviderThreads["provider-new"] = {
      ...root,
      id: "provider-new",
      lastRunOrdinal: 2,
    } as never;
    expect(rewindOutcome(open, watch)).toEqual({ Done: true });
    expect(rewindOutcome(open, { ...watch, FirstRunOrdinal: 2 })).toBeNull();
  });

  it("has nothing to watch when no settled run follows the target", () => {
    const open = threadOf(turn(1), [checkpoint(1)]);
    expect(rewindWatch(open, 1, "command-1")).toBeNull();
  });
});

describe("rewoundPrompt", () => {
  it("appends the restored message to what the composer holds", () => {
    expect(rewoundPrompt("", "Fix it")).toBe("Fix it");
    expect(rewoundPrompt("Draft", "Fix it")).toBe("Draft\n\nFix it");
    expect(rewoundPrompt("Draft", "")).toBe("Draft");
  });
});

describe("canForkItem", () => {
  const capabilities = (fork: boolean) => ({
    threads: { canForkThread: fork, canForkFromTurn: fork },
    identity: { nativeThreadIds: fork ? "strong" : "none" },
    context: { supportsFullThreadHandoff: false },
  });

  function forkable(sessionCapabilities: unknown) {
    const open = threadOf(turn(1), []);
    const item = {
      ...open.TurnItems["assistant-1"]!,
      providerThreadId: "provider-thread",
    } as IWireTurnItem;
    open.TurnItems[item.id] = item;
    open.ProviderThreads["provider-thread"] = {
      id: "provider-thread",
      providerSessionId: "session",
    } as never;
    if (sessionCapabilities !== undefined) {
      open.ProviderSessions.session = { id: "session", capabilities: sessionCapabilities } as never;
    }
    return { open, item };
  }

  it("follows the provider's fork capabilities, and allows it when they are unknown", () => {
    const capable = forkable(capabilities(true));
    expect(canForkItem(capable.open, capable.item)).toBe(true);
    const incapable = forkable(capabilities(false));
    expect(canForkItem(incapable.open, incapable.item)).toBe(false);
    const unknown = forkable(undefined);
    expect(canForkItem(unknown.open, unknown.item)).toBe(true);
  });

  it("refuses an unfinished reply or a user message", () => {
    const { open, item } = forkable(undefined);
    expect(canForkItem(open, { ...item, status: "running" } as IWireTurnItem)).toBe(false);
    expect(canForkItem(open, open.TurnItems["user-1"]!)).toBe(false);
  });
});

describe("rewinding and forking", () => {
  const INSTANCE = "devReplay";
  const ATTACHMENT = { type: "image", id: "a-1", name: "shot.png", mimeType: "image/png" };

  const userTurn = (ordinal: number, text: string, attachments: unknown[] = []) =>
    ({
      ...commandItem(`user-${ordinal}`, `run-${ordinal}`, ordinal * 2),
      type: "user_message",
      messageId: `message-user-${ordinal}`,
      text,
      inputIntent: "turn_start",
      attachments,
    }) as unknown as IWireTurnItem;

  const providerThread = (lastRunOrdinal: number) => ({
    id: "pt-1",
    driver: "acp",
    providerInstanceId: INSTANCE,
    providerSessionId: "session-1",
    appThreadId: THREAD_ID,
    ownerNodeId: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal,
    handoffIds: [],
    forkedFrom: null,
  });

  function twoTurns(): IWireProjection {
    const projection = emptyProjection();
    projection.thread = {
      ...projection.thread,
      modelSelection: { instanceId: INSTANCE, model: "showcase" },
      activeProviderThreadId: "pt-1",
    } as never;
    const items: IWireTurnItem[] = [];
    for (const ordinal of [1, 2]) {
      projection.runs.push({
        ...run(`run-${ordinal}`, ordinal),
        activeAttemptId: `at-${ordinal}`,
      } as never);
      projection.attempts.push({ id: `at-${ordinal}`, runId: `run-${ordinal}` } as never);
      projection.providerTurns.push({
        id: `turn-${ordinal}`,
        runAttemptId: `at-${ordinal}`,
        ordinal: 1,
        providerThreadId: "pt-1",
      } as never);
      projection.checkpoints.push({
        id: `cp-${ordinal}`,
        scopeId: "scope-1",
        runId: `run-${ordinal}`,
        appRunOrdinal: ordinal,
        ordinalWithinScope: ordinal,
        status: "ready",
        files: [],
      } as never);
      items.push(
        userTurn(ordinal, `prompt ${ordinal}`, ordinal === 2 ? [ATTACHMENT] : []),
        assistantItem(`assistant-${ordinal}`, `run-${ordinal}`, ordinal * 2 + 1, "done"),
      );
    }
    projection.checkpoints.unshift({
      id: "cp-start",
      scopeId: "scope-1",
      runId: null,
      appRunOrdinal: null,
      ordinalWithinScope: 0,
      status: "ready",
      files: [],
    } as never);
    projection.providerThreads.push(providerThread(2) as never);
    projection.turnItems = items;
    projection.visibleTurnItems = items.map((item, index) => localRow(item, index));
    return projection;
  }

  async function rewindServer(rewind?: (effect: IRewind) => unknown, commands: IEffectStubs = {}) {
    const rewinds: IRewind[] = [];
    const forks: IForkThread[] = [];
    const recalled: string[][] = [];
    const removed: string[] = [];
    const server = await connect({
      commands: {
        rewind: (effect: IRewind) => {
          rewinds.push(effect);
          return rewind?.(effect);
        },
        forkThread: (effect: IForkThread) => void forks.push(effect),
        ...commands,
      },
      resources: {
        methods: {
          "Composer/Files": {
            recall: (_ctx: unknown, attachments: Array<{ name: string }>) => {
              recalled.push(attachments.map((file) => file.name));
              return attachments.map((file, index) => ({
                Id: `recalled-${index}`,
                Kind: "image",
                Name: file.name,
                MimeType: "image/png",
                SizeBytes: 4,
                PastedText: false,
              }));
            },
            remove: (_ctx: unknown, id: string) => void removed.push(id),
            stored: (_ctx: unknown, ids: string[]): IStoredAttachment[] =>
              ids.map((id) => ({
                Id: id,
                Kind: "image",
                Name: id,
                MimeType: "image/png",
                SizeBytes: 4,
                PastedText: false,
                AttachmentId: `uploaded-${id}`,
              })),
          },
        },
      },
    });
    await server.open();
    await server.sendThread(snapshotOf(twoTurns(), 1));
    let sequence = 1;
    // An effect stub can't wait for settled(), which waits for that effect.
    const deliver = async (type: IWireThreadEvent["type"], payload: unknown, settle = true) => {
      sequence += 1;
      await server.sendThread({ kind: "event", sequence, event: event(type, payload) } as never);
      if (settle) await settled();
    };
    const thread = () => server.thread().Thread!;
    const confirm = () => server.runtime.select(rewindConfirm, server.session());
    const editFrom = (itemId: string, turnCount: number) =>
      server.runtime.dispatch(editFromHere, server.sessionId(), itemId, turnCount);
    const choose = async (choice?: IRewindChoice) => {
      const entry = confirm();
      expect(entry).not.toBeNull();
      await server.runtime.dispatch(chooseRewind, server.sessionId(), entry!.id as never, choice);
      await settled();
    };
    const land = async (commandId: string, settle = true) => {
      await deliver(
        "thread.metadata-updated",
        { ...thread(), rollbackRequestId: commandId },
        settle,
      );
      await deliver("run.updated", run("run-2", 2, "rolled_back"), settle);
      await deliver("provider-thread.updated", providerThread(1), settle);
    };
    return {
      server,
      rewinds,
      forks,
      recalled,
      removed,
      deliver,
      thread,
      confirm,
      editFrom,
      choose,
      land,
    };
  }

  it("offers each settled turn-start message the checkpoint before it", async () => {
    const { server, deliver } = await rewindServer();
    const targets = () => server.runtime.select(revertTargets, server.session());
    expect(targets()).toEqual({ "user-1": 0, "user-2": 1 });
    await deliver("run.created", { ...run("run-3", 3, "running"), completedAt: null });
    expect(targets()).toEqual({ "user-1": 0, "user-2": 1 });
    expect(server.runtime.select(threadWorking, server.session())).toBe(true);
  });

  it("edit from here rolls back, then returns the message and its files to the composer", async () => {
    const rig = await rewindServer();
    const { server } = rig;
    await server.runtime.dispatch(setDraft, server.sessionId(), "half written");
    const editing = rig.editFrom("user-2", 1);
    await settled();
    expect(rig.confirm()?.request).toEqual({ TurnCount: 1, FileRestore: null });
    await rig.choose("keepChanges");
    expect(rig.rewinds).toMatchObject([
      {
        EnvironmentId: ENV,
        ThreadId: THREAD_ID,
        TurnCount: 1,
        RestoreFiles: false,
        Checkpoint: { Id: "cp-1", ScopeId: "scope-1" },
      },
    ]);
    expect(rig.recalled).toEqual([["shot.png"]]);
    expect(inFlightOf(server.runtime, editFromHere, () => server.session())).toBe(true);
    expect(server.session().Draft).toBe("half written");

    await rig.land(rig.rewinds[0]!.CommandId);
    expect(await editing).toBe(true);
    expect(server.session().Draft).toBe("half written\n\nprompt 2");
    expect(server.session().Attachments.map((file) => file.Name)).toEqual(["shot.png"]);
    expect(server.stored.Drafts.get(THREAD_ID)?.Text).toBe("half written\n\nprompt 2");
    expect(server.stored.Files.get(THREAD_ID)?.map((file) => file.Name)).toEqual(["recalled-0"]);
    expect(inFlightOf(server.runtime, editFromHere, () => server.session())).toBe(false);
    expect(server.session().RewindError).toBeUndefined();
  });

  it("edit from here waits for images still being prepared", async () => {
    const { server, confirm } = await rewindServer();
    const { runtime } = server;
    expect(await runtime.dispatch(editFromHere, server.sessionId(), "user-2", 1, true)).toBe(false);
    expect(confirm()).toBeNull();
    expect(server.session().RewindError).toMatch(/^Wait for attachments/);
  });

  it("edit from here brings back the message's comments as well", async () => {
    const rig = await rewindServer();
    const comment = commentOn("review-comment_1");
    await rig.deliver("turn-item.updated", {
      ...userTurn(2, `fix ${chipOf(comment)}`),
      context: { version: 1, records: [comment] },
    });
    const editing = rig.editFrom("user-2", 1);
    await settled();
    await rig.choose("keepChanges");
    await rig.land(rig.rewinds[0]!.CommandId);
    expect(await editing).toBe(true);
    expect(rig.server.stored.Drafts.get(THREAD_ID)).toMatchObject({
      Text: `fix ${chipOf(comment)}`,
      Contexts: [comment],
    });
  });

  it("a rollback the stream delivers before the command returns still lands", async () => {
    let rig!: Awaited<ReturnType<typeof rewindServer>>;
    rig = await rewindServer((effect) => rig.land(effect.CommandId, false));
    const editing = rig.editFrom("user-2", 1);
    await settled();
    await rig.choose("keepChanges");
    expect(await editing).toBe(true);
    expect(rig.server.session().Draft).toBe("prompt 2");
  });

  const streaming = (server: ITestServer) =>
    server.runtime
      .resources()
      .filter((row) => row.key === "Thread/Stream")
      .map((row) => (row.params as unknown as { ThreadId: string }).ThreadId);
  const timersOf = (server: ITestServer) =>
    server.runtime
      .timers(server.openId())
      .map((timer) => timer.action)
      .filter((action) => action !== "Thread/Keep");

  it("a rewind keeps a left thread's stream open until it lands, and its prompt and files come back", async () => {
    const rig = await rewindServer();
    const { server } = rig;
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    const editing = rig.editFrom("user-2", 1);
    await settled();
    await rig.choose("keepChanges");
    await server.runtime.dispatch(selectThread, server.envId(), "elsewhere");
    await settled();
    expect(streaming(server)).toEqual([THREAD_ID, "elsewhere"]);
    expect(timersOf(server)).toEqual([]);
    expect(inFlightOf(server.runtime, editFromHere, () => server.session())).toBe(true);

    await rig.land(rig.rewinds[0]!.CommandId);
    expect(await editing).toBe(true);
    await settled();
    expect(server.session()).toMatchObject({ Draft: "prompt 2" });
    expect(server.session().RewindError).toBeUndefined();
    expect(server.session().Attachments.map((file) => file.Name)).toEqual(["shot.png"]);
    expect(streaming(server)).toEqual(["elsewhere"]);
    expect(timersOf(server)).toEqual(["Thread/Expire"]);
  });

  it("a rewind left while its command is out picks the stream up again to wait", async () => {
    let answer = () => {};
    const rig = await rewindServer(() => new Promise<void>((resolve) => (answer = resolve)));
    const { server } = rig;
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    const editing = rig.editFrom("user-2", 1);
    await settled();
    await rig.choose("keepChanges");
    await server.runtime.dispatch(selectThread, server.envId(), "elsewhere");
    expect(streaming(server)).toEqual(["elsewhere"]);
    answer();
    await settled();
    expect(streaming(server)).toEqual(["elsewhere", THREAD_ID]);
    expect(timersOf(server)).toEqual([]);
    await rig.land(rig.rewinds[0]!.CommandId);
    expect(await editing).toBe(true);
    await settled();
    expect(server.session().Draft).toBe("prompt 2");
    expect(streaming(server)).toEqual(["elsewhere"]);
  });

  it("a left rewind lets the stream go when it's refused, times out, or its thread is deleted", async () => {
    const leaveRewinding = async () => {
      const rig = await rewindServer();
      const { server } = rig;
      await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
      const editing = rig.editFrom("user-2", 1);
      await settled();
      await rig.choose("keepChanges");
      await server.runtime.dispatch(selectThread, server.envId(), "elsewhere");
      await settled();
      expect(streaming(server)).toEqual([THREAD_ID, "elsewhere"]);
      return { rig, server, editing };
    };

    const refused = await leaveRewinding();
    const commandId = refused.rig.rewinds[0]!.CommandId;
    await refused.rig.deliver("thread.metadata-updated", {
      ...refused.rig.thread(),
      rollbackRequestId: commandId,
      rollbackFailure: { requestId: commandId, message: "The provider refused." },
    });
    expect(await refused.editing).toBe(false);
    await settled();
    expect(refused.server.session().RewindError).toBe("The provider refused.");
    expect(streaming(refused.server)).toEqual(["elsewhere"]);

    const lost = await leaveRewinding();
    await fireResource(lost.server.runtime, lost.server.openId(), "Thread/Stream", {
      $Ended: { reason: "failed" },
    } as never);
    expect(timersOf(lost.server)).toEqual(["Thread/Reopen"]);
    await fireTimer(lost.server.runtime, lost.server.sessionId(), RewindTimeout);
    expect(await lost.editing).toBe(false);
    await settled();
    expect(lost.server.session().RewindError).toBe("Timed out waiting for the thread to rewind.");
    expect(streaming(lost.server)).toEqual(["elsewhere"]);
    expect(timersOf(lost.server)).toEqual(["Thread/Expire"]);

    const deleted = await leaveRewinding();
    await deleted.rig.deliver("thread.deleted", {});
    await deleted.editing;
    await settled();
    expect(deleted.server.session()).toBeUndefined();
    expect(streaming(deleted.server)).toEqual(["elsewhere"]);
  });

  it("a refused rollback keeps the draft and drops the recalled files", async () => {
    const rig = await rewindServer();
    const { server } = rig;
    const editing = rig.editFrom("user-2", 1);
    await settled();
    await rig.choose("keepChanges");
    const commandId = rig.rewinds[0]!.CommandId;
    await rig.deliver("thread.metadata-updated", {
      ...rig.thread(),
      rollbackRequestId: commandId,
      rollbackFailure: { requestId: commandId, message: "The provider refused." },
    });
    expect(await editing).toBe(false);
    expect(server.session()).toMatchObject({ Draft: "", RewindError: "The provider refused." });
    expect(server.session().Attachments).toEqual([]);
    expect(rig.removed).toEqual(["recalled-0"]);
  });

  it("cancelling sends nothing, and a running turn or an unsupported provider refuses first", async () => {
    const rig = await rewindServer();
    const { server } = rig;
    const cancelled = rig.editFrom("user-1", 0);
    await settled();
    await rig.choose();
    expect(await cancelled).toBe(false);
    expect(rig.rewinds).toEqual([]);

    await rig.deliver("run.created", { ...run("run-3", 3, "running"), completedAt: null });
    expect(await rig.editFrom("user-1", 0)).toBe(false);
    expect(rig.confirm()).toBeNull();
    expect(server.session().RewindError).toBe(
      "Interrupt the current turn before reverting checkpoints.",
    );

    const unsupported = await rewindServer();
    await unsupported.server.sendConfig(
      configSnapshot([replayProvider({ supportsConversationRollback: false })]),
    );
    const session = () => unsupported.server.session();
    expect(unsupported.server.runtime.select(revertTargets, session())).toEqual({});
    expect(await unsupported.editFrom("user-1", 0)).toBe(false);
    expect(session().RewindError).toBe(
      "This provider does not support reverting conversation history. Start a new thread instead.",
    );
  });

  it("offers to revert only the repositories of a task folder whose project folder has no snapshot", async () => {
    const asked: string[] = [];
    const rig = await rewindServer(undefined, {
      taskFolder: (effect: { WorktreePath: string }) => {
        asked.push(effect.WorktreePath);
        return false;
      },
    });
    await rig.deliver("thread.metadata-updated", {
      ...rig.thread(),
      worktreePath: "C:/tasks/one/project",
    });
    await rig.deliver("checkpoint.captured", {
      id: "cp-1",
      scopeId: "scope-1",
      runId: "run-1",
      appRunOrdinal: 1,
      ordinalWithinScope: 1,
      status: "missing",
      files: [],
    });
    await rig.deliver("checkpoint-scope.created", {
      id: "scope-repo",
      parentScopeId: "scope-1",
      cwd: "C:/tasks/one/repo",
      repositoryPath: "C:/work/repo",
    });
    await rig.deliver("checkpoint.captured", {
      id: "cp-repo-1",
      scopeId: "scope-repo",
      runId: "run-1",
      appRunOrdinal: null,
      ordinalWithinScope: 1,
      status: "ready",
      files: [],
    });
    const editing = rig.editFrom("user-2", 1);
    await settled();
    expect(asked).toEqual(["C:/tasks/one/project"]);
    expect(rig.confirm()?.request).toMatchObject({ FileRestore: "repositories" });
    await rig.choose("restoreFiles");
    expect(rig.rewinds).toMatchObject([
      { RestoreFiles: true, Checkpoint: { Id: "cp-1", ScopeId: "scope-1" } },
    ]);
    await rig.land(rig.rewinds[0]!.CommandId);
    expect(await editing).toBe(true);
  });

  it("fork from a response creates the fork and opens it", async () => {
    const rig = await rewindServer();
    const { server } = rig;
    await server.runtime.dispatch(forkFromRun, server.sessionId(), THREAD_ID, "run-1");
    await settled();
    expect(rig.forks).toMatchObject([
      {
        EnvironmentId: ENV,
        SourceThreadId: THREAD_ID,
        RunId: "run-1",
        Title: "Fixture fork",
      },
    ]);
    expect(server.environment().Local.SelectedThreadId).toBe(rig.forks[0]!.TargetThreadId);
    expect(server.environment().Replica.OpenThreads[rig.forks[0]!.TargetThreadId]).toBeDefined();
  });

  it("fork from a response leaves the view alone once another thread is selected", async () => {
    let reply!: () => void;
    const rig = await rewindServer(undefined, {
      forkThread: () => new Promise<void>((resolve) => (reply = resolve)),
    });
    const { server } = rig;
    const forking = server.runtime.dispatch(forkFromRun, server.sessionId(), THREAD_ID, "run-1");
    await settled();
    await server.runtime.dispatch(selectThread, server.envId(), "elsewhere");
    reply();
    await forking;
    await settled();
    expect(server.environment().Local.SelectedThreadId).toBe("elsewhere");
  });

  it("merge back sends the latest finished run to the parent and opens it, keeping a failure", async () => {
    const merges: IMergeBack[] = [];
    let fail = true;
    const { server } = await rewindServer(undefined, {
      mergeBack: (effect: IMergeBack) => {
        merges.push(effect);
        if (fail) throw serverFailure("No checkpoint yet");
      },
    });
    await server.runtime.dispatch(mergeBack, server.sessionId(), "parent-1");
    await settled();
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Could not merge back", Description: "No checkpoint yet" },
    ]);
    expect(server.environment().Local.SelectedThreadId).not.toBe("parent-1");

    fail = false;
    await server.runtime.dispatch(mergeBack, server.sessionId(), "parent-1");
    await settled();
    expect(merges.at(-1)).toMatchObject({
      EnvironmentId: ENV,
      SourceThreadId: THREAD_ID,
      TargetThreadId: "parent-1",
      RunId: "run-2",
    });
    expect(server.takeToasts()).toEqual([]);
    expect(server.environment().Local.SelectedThreadId).toBe("parent-1");
  });

  it("a merge back finishing after the person moved leaves them where they are", async () => {
    let reply!: () => void;
    const { server } = await rewindServer(undefined, {
      mergeBack: () => new Promise<void>((resolve) => (reply = resolve)),
    });
    const moves = [
      () => server.runtime.dispatch(openView, server.envId(), { Kind: "usage" }),
      () => server.runtime.dispatch(selectThread, server.envId(), "elsewhere"),
    ];
    for (const move of moves) {
      const merging = server.runtime.dispatch(mergeBack, server.sessionId(), "parent-1");
      await settled();
      await move();
      const { SelectedThreadId, View } = copy(server.environment().Local);
      reply();
      await merging;
      await settled();
      expect(server.environment().Local).toMatchObject({ SelectedThreadId, View });
    }
  });
});
