import { ComposerContextId } from "@t3tools/contracts";
import {
  CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
  formatClaudeResumeCompactionQuestion,
} from "@t3tools/shared/claudeCompaction";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";
import { fireResource, fireTimer, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { newThread, selectThread, stopAgent, threadCommand } from "./Environment";
import type {
  IQueueCommand,
  IStartTurn,
  IStopThread,
  IThreadCommand,
  ITurnItemRequest,
  IWireModelSelection,
} from "./Infrastructure/commandEffects";
import type { IPickedFile } from "./Infrastructure/composerFiles";
import type { IStoredAttachment } from "./Infrastructure/draftMemory";
import { serverFailure, unansweredFailure } from "./Infrastructure/serverError";
import type { IWireProjection, IWireShellItem, IWireThreadItem } from "./Infrastructure/wire";
import type { IAgentStop } from "./lineage";
import { openView } from "./Settings";
import { shellInbox, sidebarStatus, sidebarThreads } from "./Shell";
import {
  addAttachments,
  addQueuedFiles,
  beginQueuedEdit,
  canDisconnect,
  cancelQueuedEdit,
  canSteer,
  chooseModel,
  codeWrapped,
  compactionOffer,
  disconnectSession,
  effectiveModel,
  effectiveRuntimeMode,
  heldSend,
  holdSend,
  openAttachment,
  queueAction,
  queueShortcuts,
  removeAttachment,
  removeQueuedAttachment,
  send,
  sendAppMessage,
  setDraft,
  setModelSelection,
  setQueuedEdit,
  setRuntimeMode,
  STOP_PENDING_MAX_MS,
  stoppingRun,
  stopRun,
  Timeout as stopTimeout,
  toggleCodeWrap,
  toggleDetails,
  toggleKeepFullHistory,
  toggleRowExpanded,
} from "./ThreadSession";
import {
  configSnapshot,
  connect,
  copy,
  ENV,
  type IConnectOptions,
  type IEffectStubs,
  inFlightOf,
  type IStoredDrafts,
  type ITestServer,
  wireProvider,
} from "./testing/server";
import { chipOf, commentOn } from "./testing/comments";
import {
  commandItem,
  emptyProjection,
  event,
  message,
  run,
  snapshotOf,
  THREAD_ID,
  thread,
} from "./testing/threadFixture";

describe("writing to the server", () => {
  const codexWithEffort = configSnapshot([
    wireProvider("codex", [
      {
        slug: "gpt-5.4",
        name: "GPT-5.4",
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "medium", label: "Medium" },
                { id: "high", label: "High", isDefault: true },
              ],
            },
          ],
        },
      },
    ]),
  ]);
  const medium = {
    instanceId: "codex",
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "medium" }],
  } as unknown as IWireModelSelection;

  it("send mints one command, clears the draft, and leaves the replica to the stream", async () => {
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => {
          sent.push(effect);
        },
      },
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), " hello ");
    await server.runtime.dispatch(send, server.sessionId());
    expect(sent.map((input) => [input.Text, input.ThreadId, input.NewThread])).toEqual([
      ["hello", THREAD_ID, null],
    ]);
    expect(sent[0]!.CommandId).not.toBe(sent[0]!.MessageId);
    const session = server.environment().Local.ThreadSessions[THREAD_ID]!;
    expect(session.Draft).toBe("");
    expect(inFlightOf(server.runtime, send, () => server.session())).toBe(false);
    expect(server.thread().TurnItems).toEqual({});
  });

  it("send keeps a multi-line message's first-line indent", async () => {
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => void sent.push(effect),
      },
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "\n  indented\n  next  \n");
    await server.runtime.dispatch(send, server.sessionId());
    await server.runtime.dispatch(setDraft, server.sessionId(), "  one line  ");
    await server.runtime.dispatch(send, server.sessionId());
    expect(sent.map((input) => input.Text)).toEqual(["  indented\n  next", "one line"]);
    expect(server.session().Draft).toBe("");
  });

  it("send waits for a session and keeps the draft until the message is taken", async () => {
    let reply!: () => void;
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => {
          sent.push(effect);
          return new Promise<void>((resolve) => (reply = resolve));
        },
      },
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "hello");
    const sending = server.runtime.dispatch(send, server.sessionId());
    await settled();
    expect(sent).toMatchObject([{ Text: "hello", WaitForSession: true }]);
    expect(server.session().Draft).toBe("hello");
    reply();
    await sending;
    expect(server.session().Draft).toBe("");
  });

  it("an app's message queues as its own turn and leaves the draft alone", async () => {
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => {
          if (effect.Text === "refused") throw serverFailure("server said no");
          sent.push(effect);
        },
      },
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "mine");
    const reply = await server.runtime.dispatch(sendAppMessage, server.sessionId(), "from app");
    expect(reply).toBeNull();
    expect(sent).toMatchObject([
      {
        Text: "from app",
        ThreadId: THREAD_ID,
        Attachments: [],
        DispatchMode: "queue",
        NewThread: null,
      },
    ]);
    expect(server.session().Draft).toBe("mine");
    expect(await server.runtime.dispatch(sendAppMessage, server.sessionId(), "refused")).toBe(
      "server said no",
    );
  });

  it("a failed send keeps the draft and shows why", async () => {
    let attempts = 0;
    const server = await connect({
      commands: {
        startTurn: () => {
          attempts += 1;
          throw serverFailure("server said no");
        },
      },
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "keep me");
    await server.runtime.dispatch(send, server.sessionId());
    const session = server.environment().Local.ThreadSessions[THREAD_ID]!;
    expect(attempts).toBe(1);
    expect(session.Draft).toBe("keep me");
    expect(session.SendError).toBe("server said no");
    expect(inFlightOf(server.runtime, send, () => server.session())).toBe(false);
  });

  describe("a send the server may have taken", () => {
    async function unansweredOnce(
      fail: (sent: IStartTurn[]) => boolean = (sent) => sent.length === 1,
    ) {
      const sent: IStartTurn[] = [];
      const server = await connect({
        commands: {
          startTurn: (effect: IStartTurn) => {
            sent.push(effect);
            if (fail(sent)) throw unansweredFailure();
          },
        },
      });
      await server.open();
      return { server, sent };
    }
    const ids = (turn: IStartTurn) => [turn.CommandId, turn.MessageId];

    it("sends again under the same ids, so the server replays it instead of posting it twice", async () => {
      const { server, sent } = await unansweredOnce();
      await server.runtime.dispatch(setDraft, server.sessionId(), "once");
      await server.runtime.dispatch(send, server.sessionId());
      expect(server.session().Draft).toBe("once");
      await server.runtime.dispatch(send, server.sessionId());
      expect(sent).toHaveLength(2);
      expect(ids(sent[1]!)).toEqual(ids(sent[0]!));
      expect(server.session().Draft).toBe("");
      await server.runtime.dispatch(setDraft, server.sessionId(), "once");
      await server.runtime.dispatch(send, server.sessionId());
      expect(ids(sent[2]!)).not.toContain(sent[0]!.MessageId);
    });

    it("a changed message is a new one", async () => {
      const { server, sent } = await unansweredOnce();
      await server.runtime.dispatch(setDraft, server.sessionId(), "once");
      await server.runtime.dispatch(send, server.sessionId());
      await server.runtime.dispatch(setDraft, server.sessionId(), "once more");
      await server.runtime.dispatch(send, server.sessionId());
      expect(ids(sent[1]!)).not.toContain(sent[0]!.CommandId);
      expect(ids(sent[1]!)).not.toContain(sent[0]!.MessageId);
    });

    it("a refusal or a message the stream shows sends afresh", async () => {
      let refuse = false;
      const sent: IStartTurn[] = [];
      const server = await connect({
        commands: {
          startTurn: (effect: IStartTurn) => {
            sent.push(effect);
            if (refuse) throw serverFailure("server said no");
            if (sent.length === 1) throw unansweredFailure();
          },
        },
      });
      await server.open();
      await server.runtime.dispatch(setDraft, server.sessionId(), "once");
      await server.runtime.dispatch(send, server.sessionId());
      refuse = true;
      await server.runtime.dispatch(send, server.sessionId());
      expect(ids(sent[1]!)).toEqual(ids(sent[0]!));
      refuse = false;
      await server.runtime.dispatch(send, server.sessionId());
      expect(ids(sent[2]!)).not.toContain(sent[0]!.MessageId);

      sent.length = 0;
      await server.runtime.dispatch(setDraft, server.sessionId(), "twice");
      await server.runtime.dispatch(send, server.sessionId());
      expect(sent).toHaveLength(1);
      const first = sent[0]!;
      await server.sendThread(
        snapshotOf(
          {
            ...emptyProjection(),
            runs: [run("run-1", 1)],
            messages: [{ ...message(first.MessageId, "run-1", "twice"), role: "user" } as never],
          },
          5,
        ),
      );
      await server.runtime.dispatch(setDraft, server.sessionId(), "twice");
      await server.runtime.dispatch(send, server.sessionId());
      expect(ids(sent[1]!)).not.toContain(first.MessageId);
    });

    it("a new thread's first message launches again under the same ids", async () => {
      const { server, sent } = await unansweredOnce();
      await server.runtime.dispatch(newThread, server.envId(), "project-1");
      const threadId = server.environment().Local.SelectedThreadId!;
      await server.runtime.dispatch(setDraft, server.sessionId(threadId), "start");
      await server.runtime.dispatch(send, server.sessionId(threadId));
      expect(server.session(threadId).NewThreadProjectId).toBe("project-1");
      await server.runtime.dispatch(send, server.sessionId(threadId));
      expect(sent.map((turn) => [turn.ThreadId, turn.NewThread?.ProjectId])).toEqual([
        [threadId, "project-1"],
        [threadId, "project-1"],
      ]);
      expect(ids(sent[1]!)).toEqual(ids(sent[0]!));
      expect(server.session(threadId).NewThreadProjectId).toBeNull();
    });

    describe("that started a new thread", () => {
      const at = "2026-01-01T00:00:00.000Z";
      type IServer = ITestServer;
      const arrive = (server: IServer, threadId: string, sentAt: string | null, sequence = 2) =>
        server.sendShell({
          kind: "thread.updated",
          sequence,
          location: "active",
          thread: {
            id: threadId,
            projectId: "project-1",
            updatedAt: at,
            title: "start",
            status: "running",
            archivedAt: null,
            latestRunId: null,
            latestUserMessageAt: sentAt,
            activeProviderThreadId: null,
            pendingRuntimeRequest: null,
            lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
          },
        } as unknown as IWireShellItem);
      const listedStatus = (server: IServer, threadId: string) => {
        const listed = server.runtime.select(sidebarThreads, server.environment().Replica.Shell);
        return sidebarStatus(
          listed.find((held) => held.id === threadId)!,
          undefined,
        );
      };
      const load = (server: IServer, threadId: string, projection: Partial<IWireProjection>) =>
        fireResource(
          server.runtime,
          server.environment().Replica.OpenThreads[threadId]!.$Id,
          "Thread/Stream",
          { Item: snapshotOf({ ...emptyProjection(), ...projection }, 5) },
        );

      async function launched(answer: () => unknown = () => new Promise(() => {})) {
        const sent: IStartTurn[] = [];
        const stored: IStoredDrafts = { Drafts: new Map(), Files: new Map() };
        const commands = {
          startTurn: (effect: IStartTurn) => {
            sent.push(effect);
            return answer();
          },
        };
        const server = await connect({ commands, stored });
        await server.runtime.dispatch(newThread, server.envId(), "project-1");
        const threadId = server.environment().Local.SelectedThreadId!;
        await server.runtime.dispatch(setDraft, server.sessionId(threadId), "start");
        void server.runtime.dispatch(send, server.sessionId(threadId));
        await settled();
        const reload = (reanswer: () => unknown = () => {}) => {
          const drafts = copy([...stored.Drafts]);
          return connect({
            commands: {
              address: () => ({ Thread: null, NewThreadIn: "project-1", View: null }),
              startTurn: (effect: IStartTurn) => {
                sent.push(effect);
                return reanswer();
              },
            },
            stored: { Drafts: new Map(drafts), Files: new Map() },
          });
        };
        return { server, sent, threadId, reload };
      }

      it("becomes that thread once it arrives after a reload, without posting again", async () => {
        const { sent, threadId, reload } = await launched();
        const server = await reload();
        const session = () => server.session(threadId);
        expect(session()).toMatchObject({ Draft: "start", NewThreadProjectId: "project-1" });

        await arrive(server, threadId, null);
        expect(session().NewThreadProjectId).toBe("project-1");
        await arrive(server, threadId, at, 3);
        await settled();
        expect(session().NewThreadProjectId).toBeNull();
        expect(server.environment().Local.SelectedThreadId).toBe(threadId);
        expect(server.environment().Replica.OpenThreads[threadId]).toBeDefined();

        await server.runtime.dispatch(send, server.sessionId(threadId));
        expect(sent).toHaveLength(1);
        await load(server, threadId, {
          runs: [{ ...run("run-1", 1, "running"), userMessageId: sent[0]!.MessageId } as never],
        });
        await settled();
        expect(session().Draft).toBe("");
        expect(session().UnansweredSend).toBeUndefined();
        expect(server.stored.Drafts.size).toBe(0);

        await server.runtime.dispatch(newThread, server.envId(), "project-1");
        expect(server.environment().Local.SelectedThreadId).not.toBe(threadId);
      });

      it("lists that thread as setting up, among the working ones, until its run lands", async () => {
        let answer!: () => void;
        const { server, threadId } = await launched(
          () => new Promise<void>((resolve) => (answer = resolve)),
        );
        await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
        const shell = server.environment().Replica.Shell;
        await arrive(server, threadId, null);
        expect(listedStatus(server, threadId)).toBe("preparing");
        expect(server.runtime.select(shellInbox, shell).Entries[threadId]?.Working).toBe(true);
        answer();
        await settled();
        expect(server.session(threadId).NewThreadProjectId).toBeNull();
        expect(listedStatus(server, threadId)).toBe("preparing");
        await arrive(server, threadId, at, 3);
        expect(server.session(threadId).Launched).toBeUndefined();
      });

      it("stops listing that thread as setting up when the server refuses it", async () => {
        let refuse!: (error: unknown) => void;
        const { server, threadId } = await launched(
          () => new Promise((_, reject) => (refuse = reject)),
        );
        await arrive(server, threadId, null);
        refuse(serverFailure("No worktree"));
        await settled();
        expect(listedStatus(server, threadId)).toBe("ready");
      });

      it("keeps text typed after sending", async () => {
        const { sent, server, threadId, reload } = await launched();
        await server.runtime.dispatch(setDraft, server.sessionId(threadId), "and then");
        const reloaded = await reload();
        await arrive(reloaded, threadId, at);
        await settled();
        await load(reloaded, threadId, {
          messages: [{ ...message(sent[0]!.MessageId, "run-1", "start"), role: "user" } as never],
        });
        await settled();
        expect(reloaded.session(threadId)).toMatchObject({
          Draft: "and then",
          NewThreadProjectId: null,
        });
      });

      it("sends again under the same ids after a reload while the thread hasn't started", async () => {
        const { sent, threadId, reload } = await launched();
        const server = await reload();
        await arrive(server, threadId, null);
        await server.runtime.dispatch(send, server.sessionId(threadId));
        expect(sent.map((turn) => turn.ThreadId)).toEqual([threadId, threadId]);
        expect(ids(sent[1]!)).toEqual(ids(sent[0]!));
      });

      it("becomes that thread when it arrived before the send went unanswered", async () => {
        let fail!: (error: unknown) => void;
        const { server, threadId } = await launched(
          () => new Promise((_, reject) => (fail = reject)),
        );
        await arrive(server, threadId, at);
        expect(server.session(threadId).NewThreadProjectId).toBe("project-1");
        fail(unansweredFailure());
        await settled();
        expect(server.session(threadId).NewThreadProjectId).toBeNull();
      });

      it("isn't the draft New thread returns to once it has started", async () => {
        const { threadId, reload } = await launched();
        const server = await reload();
        await server.runtime.dispatch(selectThread, server.envId(), "a");
        await arrive(server, threadId, at);
        await settled();
        await server.runtime.dispatch(newThread, server.envId(), "project-1");
        const next = server.environment().Local.SelectedThreadId!;
        expect(next).not.toBe(threadId);
        expect(server.session(next)).toMatchObject({ Draft: "", NewThreadProjectId: "project-1" });
      });
    });

    it("clears the composer when the stream shows the message arrived", async () => {
      const { server, sent } = await unansweredOnce();
      await server.runtime.dispatch(setDraft, server.sessionId(), "once");
      await server.runtime.dispatch(send, server.sessionId());
      await server.sendThread(
        snapshotOf(
          {
            ...emptyProjection(),
            messages: [{ ...message(sent[0]!.MessageId, "run-1", "once"), role: "user" } as never],
          },
          5,
        ),
      );
      await settled();
      expect(server.session().Draft).toBe("");
      expect(server.session().SendError).toBeUndefined();
    });
  });

  it("a bug under a send fails on the route instead of showing as the send's error", async () => {
    const server = await connect({
      commands: {
        startTurn: () => {
          throw new TypeError("Cannot read properties of undefined");
        },
      },
      allowFailures: [send],
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "keep me");
    await expect(server.runtime.dispatch(send, server.sessionId())).rejects.toThrow(TypeError);
    expect(server.session().SendError).toBeUndefined();
    expect(server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "That didn't work",
        Description: "Cannot read properties of undefined",
      },
    ]);
    expect(server.takeFailures()).toMatchObject([{ label: "send", taken: true }]);
  });

  it("a second send during the wait is ignored", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => {
          sent.push(effect);
          return held;
        },
      },
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "once");
    const first = server.runtime.dispatch(send, server.sessionId());
    await server.runtime.dispatch(send, server.sessionId());
    expect(inFlightOf(server.runtime, send, () => server.session())).toBe(true);
    release();
    await first;
    expect(sent).toHaveLength(1);
  });

  it("a new-thread draft moves to the created thread without a stream before it exists", async () => {
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => {
          sent.push(effect);
        },
      },
    });
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const threadId = server.environment().Local.SelectedThreadId!;
    expect(server.environment().Replica.OpenThreads[threadId]).toBeUndefined();
    expect(server.address.thread).toBeNull();
    await server.runtime.dispatch(setDraft, server.sessionId(threadId), "start something");
    await server.runtime.dispatch(send, server.sessionId(threadId));
    expect(sent[0]!.NewThread).toEqual({
      ProjectId: "project-1",
      Title: "start something",
      Branch: null,
      WorktreePath: null,
      NewWorktree: null,
    });
    expect(sent[0]!.ModelSelection).toEqual({ instanceId: "devReplay", model: "showcase" });
    expect(sent[0]!.ThreadId).toBe(threadId);
    const session = server.session(threadId);
    expect(session.NewThreadProjectId).toBeNull();
    expect(session.Draft).toBe("");
    await settled();
    expect(server.address.thread).toBe(threadId);
    expect(server.address.history.entries).toHaveLength(2);
    expect(server.environment().Replica.OpenThreads[threadId]).toBeDefined();
  });

  it("reads the model through the replica, from the thread or the project's default", async () => {
    const server = await connect();
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const draftId = server.environment().Local.SelectedThreadId!;
    await server.open();
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    const model = (threadId: string) =>
      server.runtime.select(effectiveModel, server.session(threadId));
    expect(model(THREAD_ID)).toEqual({ instanceId: "codex", model: "gpt-5.4" });
    expect(model(draftId)).toEqual({ instanceId: "devReplay", model: "showcase" });
  });

  it("names a thread's model from the sidebar's copy until the thread itself loads", async () => {
    const server = await connect();
    const modelSelection = { instanceId: "devReplay", model: "showcase" };
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [],
        threads: [{ ...emptyProjection().thread, modelSelection }],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await server.open();
    const model = () => server.runtime.select(effectiveModel, server.session(THREAD_ID));
    expect(model()).toEqual(modelSelection);
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    expect(model()).toEqual({ instanceId: "codex", model: "gpt-5.4" });
  });

  it("a pick on the thread's own provider saves to the thread at once, and the next turn carries it", async () => {
    const log: Array<IThreadCommand | IStartTurn> = [];
    const server = await connect({
      commands: {
        threadCommand: (effect: { Command: IThreadCommand }) => {
          log.push(effect.Command);
        },
        startTurn: (effect: IStartTurn) => {
          log.push(effect);
        },
      },
    });
    await server.sendConfig(codexWithEffort);
    await server.open();
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await server.runtime.dispatch(setModelSelection, server.sessionId(), medium);
    expect(log).toEqual([{ Kind: "modelSelection", Selection: medium }]);
    expect(server.models.Last).toEqual(medium);
    await server.runtime.dispatch(setDraft, server.sessionId(), "go");
    await server.runtime.dispatch(send, server.sessionId());
    expect((log[1] as IStartTurn).ModelSelection).toEqual(medium);
  });

  it("refuses another provider on a started thread that can't hand off", async () => {
    const commands: IThreadCommand[] = [];
    const server = await connect({
      commands: {
        threadCommand: (effect: { Command: IThreadCommand }) => {
          commands.push(effect.Command);
        },
      },
    });
    await server.open();
    await server.sendThread(snapshotOf({ ...emptyProjection(), runs: [run("run-1", 1)] }, 1));
    await server.runtime.dispatch(chooseModel, server.sessionId(), "devReplay", "showcase");
    expect(server.takeToasts()).toEqual([
      {
        Kind: "warning",
        Title: "Start a new chat to switch providers",
        Description: "This thread does not support switching providers after it has started.",
      },
    ]);
    expect(server.session().ModelSelection).toBeNull();
    expect(commands).toEqual([]);
  });

  it("stops an agent or a workflow and disconnects the session, each saying when it's refused", async () => {
    const commands: IThreadCommand[] = [];
    let refuse = false;
    const server = await connect({
      commands: {
        threadCommand: (effect: { Command: IThreadCommand }) => {
          commands.push(effect.Command);
          if (refuse) throw serverFailure("Not now");
        },
      },
    });
    await server.open();
    const run = async () => {
      const stop = (target: IAgentStop) =>
        server.runtime.dispatch(stopAgent, server.environment().$Id, target);
      await stop({ Kind: "subagent", ThreadId: THREAD_ID, SubagentId: "task-1" });
      await stop({ Kind: "workflow", ThreadId: THREAD_ID, SubagentId: "task-2" });
      await server.runtime.dispatch(disconnectSession, server.sessionId());
    };
    await run();
    expect(commands).toEqual([
      { Kind: "stopSubagent", SubagentId: "task-1" },
      { Kind: "stopWorkflow", SubagentId: "task-2" },
      { Kind: "disconnect" },
    ]);
    expect(server.takeToasts()).toEqual([]);
    refuse = true;
    await run();
    expect(server.takeToasts().map((toast) => toast.Title)).toEqual([
      "Could not stop subagent",
      "Could not stop workflow",
      "Could not disconnect agent session",
    ]);
  });

  it("offers to disconnect only while the thread's session is live", async () => {
    const server = await connect();
    await server.open();
    const offered = async (status: string, sequence: number) => {
      await server.sendThread(
        snapshotOf(
          { ...emptyProjection(), providerSessions: [{ id: "s", status } as never] },
          sequence,
        ),
      );
      return server.runtime.select(canDisconnect, server.session());
    };
    expect(server.runtime.select(canDisconnect, server.session())).toBe(false);
    expect(await offered("ready", 1)).toBe(true);
    expect(await offered("stopped", 2)).toBe(false);
  });

  it("a permission change on a started thread applies just before the next turn", async () => {
    const log: string[] = [];
    const server = await connect({
      commands: {
        threadCommand: (effect: { Command: IThreadCommand }) => {
          log.push(JSON.stringify(effect.Command));
        },
        startTurn: (effect: IStartTurn) => {
          log.push(`turn ${effect.RuntimeMode}`);
        },
      },
    });
    await server.open();
    await server.sendThread(snapshotOf(emptyProjection(), 1));
    await server.runtime.dispatch(setRuntimeMode, server.sessionId(), "approval-required");
    expect(server.runtime.select(effectiveRuntimeMode, server.session())).toBe("approval-required");
    expect(log).toEqual([]);
    await server.runtime.dispatch(setDraft, server.sessionId(), "careful");
    await server.runtime.dispatch(send, server.sessionId());
    expect(log).toEqual([
      JSON.stringify({ Kind: "runtimeMode", Mode: "approval-required" }),
      "turn approval-required",
    ]);
  });

  it("a failed new thread stays a draft with no stream", async () => {
    const server = await connect({
      commands: {
        startTurn: () => {
          throw serverFailure("no");
        },
      },
    });
    await server.runtime.dispatch(newThread, server.envId(), "project-1");
    const threadId = server.environment().Local.SelectedThreadId!;
    await server.runtime.dispatch(setDraft, server.sessionId(threadId), "again");
    await server.runtime.dispatch(send, server.sessionId(threadId));
    const session = server.environment().Local.ThreadSessions[threadId]!;
    expect(session.NewThreadProjectId).toBe("project-1");
    expect(session.Draft).toBe("again");
    expect(server.environment().Replica.OpenThreads[threadId]).toBeUndefined();
  });

  it("stop sends one command, and a stop's and a queue change's failures keep their own names", async () => {
    const stops: IStopThread[] = [];
    let refuse = false;
    const server = await connect({
      commands: {
        stopThread: (effect: IStopThread) => {
          stops.push(effect);
          if (refuse) throw serverFailure("no run");
        },
        queueCommand: () => {
          if (refuse) throw serverFailure("queue moved on");
        },
      },
    });
    await server.open();
    await server.runtime.dispatch(stopRun, server.sessionId());
    expect(stops.map((stop) => stop.ThreadId)).toEqual([THREAD_ID]);
    expect(inFlightOf(server.runtime, stopRun, () => server.session())).toBe(false);
    refuse = true;
    await server.runtime.dispatch(stopRun, server.sessionId());
    await server.runtime.dispatch(queueAction, server.sessionId(), { Kind: "resume" });
    expect(server.session()).toMatchObject({ StopError: "no run" });
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Could not change the queue", Description: "queue moved on" },
    ]);
    refuse = false;
    await server.runtime.dispatch(queueAction, server.sessionId(), { Kind: "resume" });
    expect(server.takeToasts()).toEqual([]);
    expect(server.session().StopError).toBe("no run");
  });

  it("holds Stopping from the reply until the run ends, a new run starts or the wait times out", async () => {
    const server = await connect({ commands: { stopThread: () => {} } });
    await server.open();
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), runs: [run("run-1", 1, "running")] }, 1),
    );
    const stopping = () => server.runtime.select(stoppingRun, server.session());
    expect(stopping()).toBe(false);
    await server.runtime.dispatch(stopRun, server.sessionId());
    await settled();
    expect(inFlightOf(server.runtime, stopRun, () => server.session())).toBe(false);
    expect(stopping()).toBe(true);
    expect(server.runtime.timers(server.sessionId())).toMatchObject([
      { action: "Stop/Timeout", everyMs: STOP_PENDING_MAX_MS },
    ]);
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("run.updated", run("run-1", 1, "interrupted")),
    } as IWireThreadItem);
    expect(stopping()).toBe(false);

    await server.sendThread({
      kind: "event",
      sequence: 3,
      event: event("run.created", run("run-2", 2, "running")),
    } as IWireThreadItem);
    expect(stopping()).toBe(false);
    await server.runtime.dispatch(stopRun, server.sessionId());
    await settled();
    expect(stopping()).toBe(true);
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [],
        threads: [
          {
            id: THREAD_ID,
            projectId: "project-1",
            updatedAt: "2026-01-01T00:00:00.000Z",
            title: "t",
            status: "running",
            latestRunId: "run-2",
            latestRunStopRequested: true,
            activeProviderThreadId: null,
            pendingRuntimeRequest: null,
            lineage: { rootThreadId: THREAD_ID, parentThreadId: null, relationshipToParent: null },
          },
        ],
      },
    } as unknown as IWireShellItem);
    expect(server.environment().Replica.Shell.Threads[THREAD_ID]?.latestRunStopRequested).toBe(
      true,
    );
    await fireTimer(server.runtime, server.sessionId(), stopTimeout);
    expect(stopping()).toBe(false);
    expect(server.runtime.timers(server.sessionId())).toEqual([]);
  });

  it("a queue command drops every queue press until it's answered, as stock's one busy run does", async () => {
    const commands: IQueueCommand[] = [];
    const releases: (() => void)[] = [];
    const server = await connect({
      commands: {
        queueCommand: (effect: IQueueCommand) => {
          commands.push(effect);
          return new Promise<void>((resolve) => {
            releases.push(resolve);
          });
        },
      },
    });
    await server.open();
    const busy = () => inFlightOf(server.runtime, queueAction, () => server.session());
    const press = (runId: string | null) =>
      server.runtime.dispatch(
        queueAction,
        server.sessionId(),
        runId === null ? { Kind: "resume" } : { Kind: "cancel", RunId: runId },
      );
    const runIds = () =>
      commands.map((command) => ("RunId" in command.Operation ? command.Operation.RunId : null));
    const first = press("run-a");
    await settled();
    const dropped = [press("run-a"), press("run-b"), press(null)];
    await settled();
    expect(runIds()).toEqual(["run-a"]);
    expect(busy()).toBe(true);
    releases.forEach((release) => release());
    await Promise.all([first, ...dropped]);
    expect(busy()).toBe(false);
    const second = press("run-b");
    await settled();
    releases.forEach((release) => release());
    await second;
    expect(runIds()).toEqual(["run-a", "run-b"]);
  });

  it("send now starts a queued run when idle and steers it into the active run otherwise", async () => {
    const commands: IQueueCommand[] = [];
    const server = await connect({
      commands: {
        queueCommand: (effect: IQueueCommand) => void commands.push(effect),
      },
    });
    await server.open();
    const sendNow = () =>
      server.runtime.dispatch(queueAction, server.sessionId(), { Kind: "sendNow", RunId: "run-2" });
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), runs: [run("run-2", 2, "queued")] }, 1),
    );
    await sendNow();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1, "starting"), run("run-2", 2, "queued")],
        },
        2,
      ),
    );
    await sendNow();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [
            run("run-1", 1, "starting"),
            { ...run("run-2", 2, "queued"), outputSchema: { type: "object" } },
          ],
        },
        3,
      ),
    );
    await sendNow();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1, "starting"), run("run-2", 2, "queued")],
          turnItems: [
            {
              ...commandItem("stop", "run-1", 1),
              type: "run_interrupt_request",
              message: "stop",
            } as never,
          ],
        },
        4,
      ),
    );
    await sendNow();
    expect(commands.map((command) => command.Operation)).toEqual([
      { Kind: "start", RunId: "run-2" },
      { Kind: "steer", RunId: "run-2", TargetRunId: "run-1" },
    ]);
  });

  it("send now promotes only a slash command once Stop reached the active run", async () => {
    const commands: IQueueCommand[] = [];
    const server = await connect({
      commands: {
        queueCommand: (effect: IQueueCommand) => void commands.push(effect),
      },
    });
    await server.open();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1, "starting"), run("run-2", 2, "queued")],
          messages: [{ ...message("message-run-2", "run-2", "/review"), role: "user" } as never],
          turnItems: [
            {
              ...commandItem("stop", "run-1", 1),
              type: "run_interrupt_request",
              message: "stop",
            } as never,
          ],
        },
        1,
      ),
    );
    await server.runtime.dispatch(queueAction, server.sessionId(), {
      Kind: "sendNow",
      RunId: "run-2",
    });
    expect(commands.map((command) => command.Operation)).toEqual([
      { Kind: "steer", RunId: "run-2", TargetRunId: "run-1" },
    ]);
  });

  it("a send can't steer while Stop, compaction or the provider rules it out", async () => {
    const server = await connect();
    await server.open();
    const steerable = () => server.runtime.select(canSteer, server.session());
    const running = run("run-1", 1, "running");
    const deliver = (projection: Partial<IWireProjection>, sequence: number) =>
      server.sendThread(
        snapshotOf({ ...emptyProjection(), runs: [running], ...projection }, sequence),
      );
    await deliver({}, 1);
    expect(steerable()).toBe(true);
    await deliver(
      {
        turnItems: [
          {
            ...commandItem("stop", "run-1", 1),
            type: "run_interrupt_request",
            message: "stop",
          } as never,
        ],
      },
      2,
    );
    expect(steerable()).toBe(false);
    await deliver(
      {
        turnItems: [
          {
            ...commandItem("compaction", "run-1", 1),
            type: "compaction",
            status: "running",
          } as never,
        ],
      },
      3,
    );
    expect(steerable()).toBe(false);
    const turns = { supportsActiveSteering: false, supportsInterrupt: false };
    await deliver(
      {
        thread: { ...thread(), activeProviderThreadId: "provider-thread" } as never,
        providerThreads: [
          { id: "provider-thread", providerSessionId: "session", appThreadId: THREAD_ID } as never,
        ],
        providerSessions: [{ id: "session", capabilities: { turns } } as never],
      },
      4,
    );
    expect(steerable()).toBe(false);
  });

  it("an edit saved with the modifier while Steer is the follow-up default stays queued", async () => {
    const commands: IQueueCommand[] = [];
    const server = await connect({
      commands: {
        queueCommand: (effect: IQueueCommand) => void commands.push(effect),
        storedClientSettings: () => ({ followUpBehavior: "steer" }),
      },
    });
    await server.open();
    await server.sendThread(
      snapshotOf(
        { ...emptyProjection(), runs: [run("run-1", 1, "starting"), run("run-2", 2, "queued")] },
        1,
      ),
    );
    await server.runtime.dispatch(queueAction, server.sessionId(), {
      Kind: "edit",
      RunId: "run-2",
      Text: "changed",
      Alternate: true,
    });
    expect(commands.map((command) => command.Operation.Kind)).toEqual(["edit"]);
  });

  describe("a half-made edit to a queued message", () => {
    const queue = (...runIds: string[]) => ({
      ...emptyProjection(),
      runs: runIds.map((id, index) => run(id, index + 1, "queued")),
      messages: runIds.map(
        (id) => ({ ...message(`message-${id}`, id, `ask ${id}`), role: "user" }) as never,
      ),
    });

    const picked = (id: string, runId?: string): IPickedFile => ({
      Id: id,
      Kind: "file",
      Name: `${id}.txt`,
      MimeType: "text/plain",
      SizeBytes: 1,
      PastedText: false,
      ...(runId === undefined ? {} : { Place: { QueuedRunId: runId } }),
    });

    async function editingQueue(commands: IEffectStubs = {}) {
      const stored: IStoredDrafts = { Drafts: new Map(), Files: new Map() };
      const calls: string[] = [];
      const resources: NonNullable<IConnectOptions["resources"]> = {
        methods: {
          "Composer/Files": {
            stored: (_, ids: string[]) => ids.map((id) => picked(id)),
            upload: (_, id: string) => ({
              type: "file",
              id: `up-${id}`,
              name: `${id}.txt`,
              mimeType: "text/plain",
              sizeBytes: 1,
            }),
            remove: (_, id: string) => void calls.push(`remove ${id}`),
            forget: (_, ids: string[]) => void calls.push(`forget ${ids.join()}`),
            setAside: (_, place: { QueuedRunId: string }) =>
              void calls.push(`set aside ${place.QueuedRunId}`),
          },
        },
      };
      const server = await connect({ commands, stored, resources });
      await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
      await server.sendThread(snapshotOf(queue("run-1", "run-2"), 1));
      const edit = async (runId: string, text: string) => {
        await server.runtime.dispatch(beginQueuedEdit, server.sessionId(), runId);
        await server.runtime.dispatch(setQueuedEdit, server.sessionId(), runId, text);
      };
      const attach = (runId: string, ...ids: string[]) =>
        server.runtime.dispatch(
          addQueuedFiles,
          server.sessionId(),
          runId,
          ids.map((id) => picked(id, runId)),
        );
      const files = () => ({
        Queued: server.session().QueuedFiles.map((file) => file.Id),
        Message: server.session().Attachments.map((file) => file.Id),
      });
      const edits = () => copy(server.session().QueuedEdits);
      return { server, stored, resources, calls, edit, attach, files, edits };
    }

    it("saves what it removed and added with the text, and the removed file's reference goes too", async () => {
      const commands: IQueueCommand[] = [];
      const { server, edit, attach, calls, files, edits } = await editingQueue({
        queueCommand: (effect: IQueueCommand) => void commands.push(effect),
      });
      const sent = (id: string) => ({
        type: "file",
        id,
        name: `${id}.txt`,
        mimeType: "text/plain",
        sizeBytes: 1,
      });
      const record = (id: string) => ({ kind: "file", contextId: `ctx-${id}`, attachmentId: id });
      const reference = (id: string) =>
        formatComposerContextReference({
          kind: "file",
          contextId: ComposerContextId.make(`ctx-${id}`),
          label: id,
        });
      const held = queue("run-1");
      await server.sendThread(
        snapshotOf(
          {
            ...held,
            messages: [
              {
                ...(held.messages[0] as unknown as object),
                text: `Read ${reference("a")} and ${reference("b")}`,
                attachments: [sent("a"), sent("b")],
                context: { version: 1, records: [record("a"), record("b")] },
              } as never,
            ],
          },
          2,
        ),
      );
      const save = (text: string) =>
        server.runtime.dispatch(queueAction, server.sessionId(), {
          Kind: "edit",
          RunId: "run-1",
          Text: text,
          Alternate: false,
        });
      await edit("run-1", "plain");
      await save("plain");
      expect(commands.pop()!.Operation).toEqual({ Kind: "edit", RunId: "run-1", Text: "plain" });

      await server.runtime.dispatch(beginQueuedEdit, server.sessionId(), "run-1");
      await server.runtime.dispatch(removeQueuedAttachment, server.sessionId(), "run-1", "a");
      await attach("run-1", "new");
      const text = `Read and ${reference("b")}`;
      expect(edits()["run-1"]).toMatchObject({ Text: text, Removed: ["a"] });
      await save(text);
      expect(commands.pop()!.Operation).toEqual({
        Kind: "edit",
        RunId: "run-1",
        Text: text,
        Attached: {
          MessageId: "message-run-1",
          Files: [sent("b"), sent("up-new")].map((file) =>
            file.id === "up-new" ? { ...file, name: "new.txt" } : file,
          ),
          Context: { version: 1, records: [record("b")] },
        },
      });
      expect(edits()).toEqual({});
      expect(files()).toEqual({ Queued: [], Message: [] });
      expect(calls).toEqual(["forget new"]);

      await edit("run-1", "");
      await save("");
      expect(commands.pop()!.Operation).toMatchObject({ Text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT });
    });

    it("keeps added files over a reload, and gives them to an empty composer when the message is sent", async () => {
      const { server, stored, resources, calls, edit, attach, files } = await editingQueue();
      await edit("run-1", "half");
      await attach("run-1", "a");
      await edit("run-2", "other half");
      await attach("run-2", "b");
      await settled();
      const reloaded = await connect({ address: THREAD_ID, stored, resources });
      expect(reloaded.session().QueuedFiles.map((file) => copy(file.Place))).toEqual([
        { QueuedRunId: "run-1" },
        { QueuedRunId: "run-2" },
      ]);

      await server.sendThread(snapshotOf(queue("run-2"), 2));
      expect(files()).toEqual({ Queued: ["b"], Message: ["a"] });
      expect(calls).toContain("set aside run-1");
      await attach("run-1", "late");
      expect(calls.at(-1)).toBe("remove late");
      await server.runtime.dispatch(cancelQueuedEdit, server.sessionId(), "run-2");
      expect(files()).toEqual({ Queued: [], Message: ["a"] });
      expect(calls.at(-1)).toBe("remove b");

      await edit("run-2", "again");
      await attach("run-2", "c");
      server.takeToasts();
      await server.sendThread(snapshotOf(queue(), 3));
      expect(files()).toEqual({ Queued: [], Message: ["a"] });
      expect(calls.at(-1)).toBe("remove c");
      expect(server.takeToasts()).toMatchObject([{ Kind: "warning" }]);
    });

    it("survives leaving the thread and a reload", async () => {
      const { server, stored, edit, edits } = await editingQueue();
      await edit("run-1", "half");
      await server.runtime.dispatch(selectThread, server.envId(), "b");
      await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
      const held = { "run-1": { Text: "half", Original: "ask run-1" } };
      expect(edits()).toEqual(held);
      const reloaded = await connect({ address: THREAD_ID, stored });
      expect(copy(reloaded.session().QueuedEdits)).toEqual(held);
      await reloaded.sendThread(snapshotOf(queue("run-1"), 1));
      expect(copy(reloaded.session().QueuedEdits)).toEqual(held);
      await reloaded.runtime.dispatch(cancelQueuedEdit, reloaded.sessionId(), "run-1");
      expect(stored.Drafts.has(THREAD_ID)).toBe(false);
    });

    it("the shortcuts take the first message to send, and the last to edit while none is edited", async () => {
      const { server, edit } = await editingQueue();
      const shortcuts = () => server.runtime.select(queueShortcuts, server.session());
      expect(shortcuts()).toEqual({ Next: "run-1", Editable: "run-2" });
      await edit("run-1", "half");
      expect(shortcuts()).toEqual({ Next: "run-1", Editable: null });
      await server.runtime.dispatch(cancelQueuedEdit, server.sessionId(), "run-1");
      const held = queue("run-1", "run-2");
      await server.sendThread(
        snapshotOf(
          {
            ...held,
            messages: held.messages.map(
              (entry) => ({ ...(entry as object), context: { guest: { name: "Guest" } } }) as never,
            ),
          },
          2,
        ),
      );
      expect(shortcuts()).toEqual({ Next: "run-1", Editable: null });
      await server.sendThread(snapshotOf(queue(), 3));
      expect(shortcuts()).toEqual({ Next: null, Editable: null });
    });

    it("ends once saved, but not when the save fails or it changed meanwhile", async () => {
      let answer: () => void = () => {
        throw serverFailure("Refused");
      };
      const { server, edit, edits } = await editingQueue({ queueCommand: () => answer() });
      const save = (text: string) =>
        server.runtime.dispatch(queueAction, server.sessionId(), {
          Kind: "edit",
          RunId: "run-1",
          Text: text,
          Alternate: false,
        });
      await edit("run-1", "half");
      await save("half");
      expect(edits()).toMatchObject({ "run-1": { Text: "half" } });
      expect(server.takeToasts()).toHaveLength(1);

      let reply!: () => void;
      answer = () => new Promise<void>((resolve) => (reply = resolve));
      const saving = save("half");
      await settled();
      await edit("run-1", "half more");
      reply();
      await saving;
      expect(edits()).toEqual({ "run-1": { Text: "half more", Original: "half" } });
      answer = () => {};
      await save("half more");
      expect(edits()).toEqual({});
    });

    it("moves to an empty composer when its message leaves the queue, and is dropped with a notice when it can't", async () => {
      const { server, edit, edits } = await editingQueue();
      await edit("run-1", "half");
      await edit("run-2", "other half");
      const start = (runId: string, ordinal: number, sequence: number) =>
        server.sendThread({
          kind: "event",
          sequence,
          event: event("run.updated", run(runId, ordinal, "running")),
        } as IWireThreadItem);
      await start("run-1", 1, 2);
      expect(server.session().Draft).toBe("half");
      expect(Object.keys(edits())).toEqual(["run-2"]);
      expect(server.takeToasts()).toMatchObject([
        { Kind: "info", Title: "Queued message is no longer queued" },
      ]);
      await start("run-2", 2, 3);
      expect(server.session().Draft).toBe("half");
      expect(edits()).toEqual({});
      expect(server.takeToasts()).toMatchObject([{ Kind: "warning" }]);
    });

    it("brings its message's comment with it to the composer", async () => {
      const { server, stored, edit } = await editingQueue();
      const comment = commentOn("review-comment_1");
      const held = queue("run-1");
      const messages = [
        {
          ...(held.messages[0] as unknown as object),
          text: chipOf(comment),
          context: { version: 1, records: [comment] },
        } as never,
      ];
      await server.sendThread(snapshotOf({ ...held, messages }, 2));
      await edit("run-1", `${chipOf(comment)} please`);
      await server.sendThread({
        kind: "event",
        sequence: 3,
        event: event("run.updated", run("run-1", 1, "running")),
      } as IWireThreadItem);
      expect(stored.Drafts.get(THREAD_ID)).toMatchObject({
        Text: `${chipOf(comment)} please`,
        Contexts: [comment],
      });
    });

    it("says nothing when an unchanged one's message leaves the queue", async () => {
      const { server, edit, edits } = await editingQueue();
      await edit("run-1", "ask run-1");
      await server.sendThread(snapshotOf(queue("run-2"), 2));
      expect(edits()).toEqual({});
      expect(server.session().Draft).toBe("");
      expect(server.takeToasts()).toEqual([]);
    });
  });

  it("an edit keeps a multi-line message's first-line indent", async () => {
    const commands: IQueueCommand[] = [];
    const server = await connect({
      commands: {
        queueCommand: (effect: IQueueCommand) => void commands.push(effect),
      },
    });
    await server.open();
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), runs: [run("run-2", 2, "queued")] }, 1),
    );
    await server.runtime.dispatch(queueAction, server.sessionId(), {
      Kind: "edit",
      RunId: "run-2",
      Text: "\n  indented\n  next  \n",
      Alternate: false,
    });
    expect(commands.map((command) => command.Operation)).toEqual([
      { Kind: "edit", RunId: "run-2", Text: "  indented\n  next" },
    ]);
  });

  it("an edit saved with the modifier while Queue is the follow-up default is saved, then steered while a run can take it", async () => {
    const commands: IQueueCommand[] = [];
    const server = await connect({
      commands: {
        queueCommand: (effect: IQueueCommand) => void commands.push(effect),
        storedClientSettings: () => ({ followUpBehavior: "queue" }),
      },
    });
    await server.open();
    const save = (runId: string, alternate: boolean) =>
      server.runtime.dispatch(queueAction, server.sessionId(), {
        Kind: "edit",
        RunId: runId,
        Text: "changed",
        Alternate: alternate,
      });
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), runs: [run("run-2", 2, "queued")] }, 1),
    );
    await save("run-2", true);
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [
            run("run-1", 1, "starting"),
            run("run-2", 2, "queued"),
            { ...run("run-3", 3, "queued"), freshContext: true },
          ],
        },
        2,
      ),
    );
    await save("run-2", false);
    await save("run-2", true);
    await save("run-3", true);
    expect(commands.map((command) => command.Operation)).toEqual([
      { Kind: "edit", RunId: "run-2", Text: "changed" },
      { Kind: "edit", RunId: "run-2", Text: "changed" },
      { Kind: "edit", RunId: "run-2", Text: "changed" },
      { Kind: "steer", RunId: "run-2", TargetRunId: "run-1" },
      { Kind: "edit", RunId: "run-3", Text: "changed" },
    ]);
  });

  it("a send carries the delivery the composer chose", async () => {
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: {
        startTurn: (effect: IStartTurn) => void sent.push(effect),
      },
    });
    await server.open();
    for (const mode of ["auto", "steer", "queue"] as const) {
      await server.runtime.dispatch(setDraft, server.sessionId(), mode);
      await server.runtime.dispatch(send, server.sessionId(), mode);
    }
    expect(sent.map((turn) => [turn.Text, turn.DispatchMode])).toEqual([
      ["auto", "auto"],
      ["steer", "steer"],
      ["queue", "queue"],
    ]);
  });

  describe("compacting before a send", () => {
    const CLAUDE = { instanceId: "claudeAgent", model: "claude-opus-4-7" };
    async function staleClaudeThread(dropSecond = false) {
      const sent: IStartTurn[] = [];
      const server = await connect({
        commands: {
          startTurn: (effect: IStartTurn) => {
            sent.push(effect);
            if (dropSecond && sent.length === 2) throw unansweredFailure();
          },
        },
      });
      await server.sendConfig({
        version: 1,
        type: "snapshot",
        config: {
          settings: { providerInstances: {}, compactIdleThreads: false },
          providers: [
            {
              instanceId: "claudeAgent",
              driver: "claudeAgent",
              slashCommands: [{ name: "compact" }],
            },
          ],
          keybindings: [],
          issues: [],
          keybindingsConfigPath: "/home/keybindings.json",
          availableEditors: [],
        },
      });
      await server.open();
      await server.sendThread(snapshotOf(staleProjection(), 1));
      return { server, sent };
    }
    function staleProjection() {
      const projection = emptyProjection();
      projection.thread = {
        ...projection.thread,
        modelSelection: CLAUDE,
        activeProviderThreadId: "provider-thread",
      } as never;
      projection.runs = [{ ...run("run-1", 1), modelSelection: CLAUDE } as never];
      // The test clock reads 0, so this report is two hours old.
      projection.providerTurns = [
        {
          id: "turn-1",
          providerThreadId: "provider-thread",
          tokenUsage: { usedTokens: 439_000, updatedAt: "1969-12-31T22:00:00.000Z" },
        } as never,
      ];
      return projection;
    }
    const offer = (server: ITestServer) => server.runtime.select(compactionOffer, server.session());

    it("sends /compact marked onReturn, then queues the message behind it", async () => {
      const { server, sent } = await staleClaudeThread();
      expect(offer(server)).toBe(439_000);
      await server.runtime.dispatch(setDraft, server.sessionId(), "carry on");
      await server.runtime.dispatch(send, server.sessionId());
      expect(
        sent.map((turn) => [
          turn.Text,
          turn.DispatchMode,
          turn.IdleCompaction,
          turn.ModelSelection,
        ]),
      ).toEqual([
        ["/compact", "auto", "onReturn", CLAUDE],
        ["carry on", "queue", undefined, CLAUDE],
      ]);
      expect(new Set(sent.flatMap((turn) => [turn.CommandId, turn.MessageId])).size).toBe(4);
    });

    it("an unanswered send repeats its /compact and message under the same ids", async () => {
      const { server, sent } = await staleClaudeThread(true);
      await server.runtime.dispatch(setDraft, server.sessionId(), "carry on");
      await server.runtime.dispatch(send, server.sessionId());
      expect(sent.map((turn) => turn.Text)).toEqual(["/compact", "carry on"]);
      await server.runtime.dispatch(send, server.sessionId());
      expect(sent.slice(2).map((turn) => [turn.Text, turn.DispatchMode])).toEqual([
        ["/compact", "auto"],
        ["carry on", "queue"],
      ]);
      expect(sent.slice(2).map((turn) => [turn.CommandId, turn.MessageId])).toEqual(
        sent.slice(0, 2).map((turn) => [turn.CommandId, turn.MessageId]),
      );
    });

    it("keeps the full history for one send when toggled, then offers again", async () => {
      const { server, sent } = await staleClaudeThread();
      await server.runtime.dispatch(toggleKeepFullHistory, server.sessionId());
      await server.runtime.dispatch(setDraft, server.sessionId(), "carry on");
      await server.runtime.dispatch(send, server.sessionId());
      expect(sent.map((turn) => [turn.Text, turn.DispatchMode])).toEqual([["carry on", "auto"]]);
      expect(server.session().KeepFullHistory).toBe(false);
    });

    it("a never-ask-again answer stops the offer for that provider on this device, in every thread", async () => {
      const { server } = await staleClaudeThread();
      const question = formatClaudeResumeCompactionQuestion({
        ageMinutes: 120,
        estimatedTokens: 439_000,
      });
      const answered = staleProjection();
      answered.runtimeRequests = [
        {
          id: "request-1",
          kind: "user_input",
          status: "resolved",
          answers: { [question]: CLAUDE_RESUME_COMPACTION_NEVER_ANSWER },
          responseCapability: { type: "live" },
        } as never,
      ];
      await server.sendThread(snapshotOf(answered, 2));
      await settled();
      expect(server.device.Preferences.CompactionDismissed).toEqual([`${ENV}:claudeAgent`]);
      // Another thread, or this one without the answered question in view, stays quiet.
      await server.sendThread(snapshotOf(staleProjection(), 3));
      expect(offer(server)).toBeNull();
    });

    it("a typed /compact is the compaction, so it sends alone", async () => {
      const { server, sent } = await staleClaudeThread();
      await server.runtime.dispatch(setDraft, server.sessionId(), "/compact keep the plan");
      expect(offer(server)).toBeNull();
      await server.runtime.dispatch(setDraft, server.sessionId(), "/compact");
      expect(offer(server)).toBeNull();
      await server.runtime.dispatch(send, server.sessionId());
      expect(sent.map((turn) => [turn.Text, turn.IdleCompaction])).toEqual([
        ["/compact", undefined],
      ]);
    });
  });
});

describe("drafts", () => {
  const picked = (id: string, name: string): IPickedFile => ({
    Id: id,
    Kind: "image",
    Name: name,
    MimeType: "image/png",
    SizeBytes: 4,
    PastedText: false,
  });
  const storedOf = (name: string): IStoredAttachment => ({
    Id: name,
    Kind: "image",
    Name: name,
    MimeType: "image/png",
    SizeBytes: 4,
    PastedText: false,
    DataUrl: `data:image/png;base64,${name}`,
  });
  /** `held` is what the resource holds, as a reopened one holds only what its thread's draft kept. */
  const fileStubs = (held: Set<string> | null = null) => ({
    methods: {
      "Composer/Files": {
        stored: (_ctx: unknown, ids: string[]) =>
          ids.filter((id) => held?.has(id) ?? true).map((id) => storedOf(id)),
        forget: () => undefined,
        remove: () => undefined,
        upload: (_ctx: unknown, id: string) => {
          if (!(held?.has(id) ?? true)) throw serverFailure("That file is no longer held.");
          return { type: "image", id: `upload-${id}` };
        },
      },
    },
  });

  it("a thread's text and files come back in a fresh client, and a send clears them", async () => {
    const first = await connect({ resources: fileStubs() });
    await first.open();
    await first.runtime.dispatch(setDraft, first.sessionId(), "half written");
    await first.runtime.dispatch(addAttachments, first.sessionId(), [picked("file-1", "a")], null);
    await settled();
    expect(first.stored.Files.get(THREAD_ID)?.map((file) => file.Name)).toEqual(["file-1"]);

    const sent: IStartTurn[] = [];
    const second = await connect({
      commands: { startTurn: (effect: IStartTurn) => void sent.push(effect) },
      stored: first.stored,
      resources: fileStubs(),
    });
    await second.open();
    await settled();
    expect(second.session().Draft).toBe("half written");
    expect(second.session().Attachments.map((file) => file.Id)).toEqual(["file-1"]);

    await second.runtime.dispatch(send, second.sessionId());
    await settled();
    expect(sent[0]!.Attachments.map((file) => file.id)).toEqual(["upload-file-1"]);
    expect(second.stored.Files.has(THREAD_ID)).toBe(false);
    expect(second.stored.Drafts.has(THREAD_ID)).toBe(false);
  });

  it("a restore rebuilds each draft's files from what it kept, so they send, and the next change keeps them", async () => {
    const sent: IStartTurn[] = [];
    const first = await connect({
      commands: { startTurn: (effect: IStartTurn) => void sent.push(effect) },
      resources: fileStubs(new Set(["a"])),
    });
    await first.open();
    const pick = [picked("a", "a"), picked("still-uploading", "b")];
    await first.runtime.dispatch(addAttachments, first.sessionId(), pick, null);
    await settled();
    expect(first.stored.Files.get(THREAD_ID)?.map((file) => file.Id)).toEqual(["a"]);
    first.takeToasts();

    const reopened = new Set(first.stored.Files.get(THREAD_ID)!.map((file) => file.Id));
    const { runtime, result } = await first.restore(fileStubs(reopened));
    expect(result.repairError).toBeUndefined();
    const session = () => runtime.state.Environments[0]!.Local.ThreadSessions[THREAD_ID]!;
    expect(session().Attachments.map((file) => file.Id)).toEqual(["a"]);
    expect(first.takeToasts().map((toast) => toast.Title)).toEqual([
      "Some attachments were not restored",
    ]);

    reopened.add("c");
    await runtime.dispatch(addAttachments, session().$Id, [picked("c", "c")], null);
    await settled();
    expect(first.stored.Files.get(THREAD_ID)?.map((file) => file.Id)).toEqual(["a", "c"]);
    await runtime.dispatch(send, session().$Id);
    await settled();
    expect(session().SendError).toBeUndefined();
    expect(sent[0]!.Attachments.map((file) => file.id)).toEqual(["upload-a", "upload-c"]);
  });

  it("drops the kept files the files resource couldn't hold again, from the draft and the store", async () => {
    const reopened = new Set(["a"]);
    const stored = { Drafts: new Map(), Files: new Map([[THREAD_ID, ["a", "b"].map(storedOf)]]) };
    const server = await connect({ stored, resources: fileStubs(reopened) });
    await server.open();
    await settled();
    expect(server.session().Attachments.map((file) => file.Id)).toEqual(["a", "b"]);
    await fireResource(server.runtime, server.sessionId(), "Composer/Files", { Lost: ["b"] });
    await settled();
    expect(server.session().Attachments.map((file) => file.Id)).toEqual(["a"]);
    expect(server.stored.Files.get(THREAD_ID)?.map((file) => file.Id)).toEqual(["a"]);
    expect(server.takeToasts().map((toast) => toast.Title)).toEqual([
      "Some attachments were not restored",
    ]);
  });

  it("removing a file from the message closes the tab it was opened in", async () => {
    const remove = () => "upload-a";
    const server = await connect({ resources: { methods: { "Composer/Files": { remove } } } });
    await server.open();
    const source = (id: string) => ({
      Kind: "attachment" as const,
      Id: id,
      Name: `${id}.pdf`,
      MimeType: "application/pdf",
      SizeBytes: 1,
    });
    await server.runtime.dispatch(openAttachment, server.sessionId(), source("upload-b"));
    await server.runtime.dispatch(openAttachment, server.sessionId(), source("upload-a"));
    await server.runtime.dispatch(removeAttachment, server.sessionId(), "a");
    const { Surfaces, FrontId } = server.session().Panels.Right;
    expect([Surfaces.length, FrontId]).toEqual([1, "attachment:upload-b"]);
  });

  const held = (server: ITestServer) => server.runtime.select(heldSend, server.session());

  it("a send held for preparing images goes once they join the draft, and an edit cancels it", async () => {
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: { startTurn: (effect: IStartTurn) => void sent.push(effect) },
      resources: fileStubs(),
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "look at this");
    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    expect(held(server)).toBe(true);
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picked("a", "a")], null, 1);
    await settled();
    expect(sent).toEqual([]);
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picked("b", "b")], null, 0);
    await settled();
    expect(held(server)).toBe(false);
    expect(sent.map((turn) => [turn.Text, turn.Attachments.map((file) => file.id)])).toEqual([
      ["look at this", ["upload-a", "upload-b"]],
    ]);

    await server.runtime.dispatch(setDraft, server.sessionId(), "another");
    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    await server.runtime.dispatch(setDraft, server.sessionId(), "another, edited");
    expect(held(server)).toBe(false);
    await server.runtime.dispatch(addAttachments, server.sessionId(), [picked("c", "c")], null, 0);
    await settled();
    expect(sent).toHaveLength(1);
  });

  it("a held send is dropped when an image fails to prepare or a preparing one is removed", async () => {
    const sent: IStartTurn[] = [];
    const server = await connect({
      commands: { startTurn: (effect: IStartTurn) => void sent.push(effect) },
      resources: fileStubs(),
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "hi");
    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    await server.runtime.dispatch(
      addAttachments,
      server.sessionId(),
      [],
      "'x.png' could not be read as an image.",
      0,
    );
    await settled();
    expect(held(server)).toBe(false);
    expect(sent).toEqual([]);

    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    await server.runtime.dispatch(removeAttachment, server.sessionId(), "still-preparing");
    expect(held(server)).toBe(false);

    await server.runtime.dispatch(addAttachments, server.sessionId(), [picked("a", "a")], null);
    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    await server.runtime.dispatch(removeAttachment, server.sessionId(), "a");
    expect(held(server)).toBe(false);

    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    const file = { ...picked("notes", "notes.txt"), Kind: "file" as const };
    await server.runtime.dispatch(addAttachments, server.sessionId(), [file], null, 1);
    expect(held(server)).toBe(false);
  });

  it("a held send keeps waiting through an error that changed nothing in the draft", async () => {
    const server = await connect({ resources: fileStubs() });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "hi");
    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    await server.runtime.dispatch(addAttachments, server.sessionId(), [], "Couldn't get the path.");
    expect(held(server)).toBe(true);
  });

  it("Enter during a send doesn't hold a second one", async () => {
    const server = await connect({
      commands: { startTurn: () => new Promise(() => {}) },
      resources: fileStubs(),
    });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "first");
    void server.runtime.dispatch(send, server.sessionId());
    await settled();
    await server.runtime.dispatch(holdSend, server.sessionId(), "auto");
    expect(held(server)).toBe(false);
  });

  it("a new-thread draft comes back under its project with the same thread id", async () => {
    const first = await connect();
    await first.runtime.dispatch(newThread, first.envId(), "project-1");
    const threadId = first.environment().Local.SelectedThreadId!;
    await first.runtime.dispatch(setDraft, first.sessionId(threadId), "an idea");

    const second = await connect({
      stored: first.stored,
      commands: { address: () => ({ Thread: null, NewThreadIn: "project-1", View: null }) },
    });
    expect(second.environment().Local.SelectedThreadId).toBe(threadId);
    expect(second.session(threadId).Draft).toBe("an idea");
    expect(second.session(threadId).NewThreadProjectId).toBe("project-1");
  });

  it("an emptied draft leaves nothing behind, and deleting a thread forgets its draft", async () => {
    const server = await connect({ commands: { threadCommand: () => undefined } });
    await server.open();
    await server.runtime.dispatch(setDraft, server.sessionId(), "x");
    await server.runtime.dispatch(setDraft, server.sessionId(), "");
    expect(server.stored.Drafts.has(THREAD_ID)).toBe(false);
    await server.runtime.dispatch(setDraft, server.sessionId(), "kept");
    server.stored.Files.set(THREAD_ID, [storedOf("a")]);
    await server.runtime.dispatch(threadCommand, server.envId(), THREAD_ID, { Kind: "delete" });
    expect(server.stored.Drafts.has(THREAD_ID)).toBe(false);
    expect(server.stored.Files.has(THREAD_ID)).toBe(false);
  });
});

describe("code blocks", () => {
  it("keep a wrap choice per thread, and lose it with the thread's session", async () => {
    const server = await connect({
      address: THREAD_ID,
      commands: { threadCommand: () => undefined },
    });
    const wraps = (threadId: string) => server.session(threadId).CodeWrap;
    await server.runtime.dispatch(toggleCodeWrap, server.sessionId(), "item-1:0:0", true);
    expect(wraps(THREAD_ID)).toEqual({ "item-1:0:0": false });
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    expect(wraps("other")).toEqual({});
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    expect(wraps(THREAD_ID)).toEqual({ "item-1:0:0": false });
    await server.runtime.dispatch(toggleCodeWrap, server.sessionId(), "item-1:0:0", false);
    expect(wraps(THREAD_ID)).toEqual({ "item-1:0:0": true });
    await server.runtime.dispatch(threadCommand, server.envId(), THREAD_ID, { Kind: "delete" });
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    expect(wraps(THREAD_ID)).toEqual({});
  });

  it("wrap by the Word wrap setting until a block is toggled", () => {
    expect(codeWrapped({}, "item-1:0:0", true)).toBe(true);
    expect(codeWrapped({}, "item-1:0:0", false)).toBe(false);
    expect(codeWrapped({ "item-1:0:0": true }, "item-1:0:0", false)).toBe(true);
    expect(codeWrapped({ "item-1:0:0": false }, "item-1:0:0", true)).toBe(false);
  });
});

describe("work started by events", () => {
  it("expanding a command row opens its output, which leaving the thread closes and returning reopens", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    const outputs = () =>
      server.runtime
        .resources()
        .filter((row) => row.key === "Command/Output")
        .map((row) => row.params as unknown as { ThreadId: string; ItemId: string });
    const rows = () => server.session().CommandOutputs;

    await server.runtime.dispatch(toggleRowExpanded, server.sessionId(), "cmd-1", {
      ThreadId: "source",
      Fetch: "output",
    });
    await server.runtime.dispatch(toggleRowExpanded, server.sessionId(), "group-1");
    expect(outputs()).toMatchObject([{ ThreadId: "source", ItemId: "cmd-1" }]);
    expect(Object.keys(rows())).toEqual(["cmd-1"]);

    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await settled();
    expect(outputs()).toEqual([]);
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await settled();
    expect(outputs()).toMatchObject([{ ThreadId: "source", ItemId: "cmd-1" }]);

    await server.runtime.dispatch(toggleRowExpanded, server.sessionId(), "cmd-1");
    expect(outputs()).toEqual([]);
    expect(rows()).toEqual({});
  });

  it("expanding a tool row the wire left the output off fetches its item, and collapsing drops it", async () => {
    const asked: ITurnItemRequest[] = [];
    const full = { id: "tool-1", type: "dynamic_tool", output: { text: "found it" } };
    const server = await connect({
      commands: {
        turnItem: (effect: ITurnItemRequest) => {
          asked.push(effect);
          if (effect.ItemId === "tool-3") throw serverFailure("offline");
          return effect.ItemId === "tool-1" ? full : null;
        },
      },
    });
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    const details = () => server.session().ToolDetails;
    const expand = (id: string) =>
      server.runtime.dispatch(toggleRowExpanded, server.sessionId(), id, {
        ThreadId: "source",
        Fetch: "detail",
        Revision: "live",
      });

    await expand("tool-1");
    await settled();
    expect(asked).toEqual([
      expect.objectContaining({ EnvironmentId: ENV, ThreadId: "source", ItemId: "tool-1" }),
    ]);
    expect(details()["tool-1"]).toMatchObject({ Item: full, Missing: false, Error: null });

    await expand("tool-2");
    await expand("tool-3");
    await settled();
    expect(details()["tool-2"]).toMatchObject({ Item: null, Missing: true });
    expect(details()["tool-3"]).toMatchObject({ Item: null, Error: "offline" });

    await server.runtime.dispatch(toggleRowExpanded, server.sessionId(), "tool-1");
    expect(Object.keys(details())).toEqual(["tool-2", "tool-3"]);
  });

  it("an open command row fetches its item again once the item is revised, and a closed one doesn't", async () => {
    const asked: string[] = [];
    const server = await connect({
      commands: {
        turnItem: (effect: ITurnItemRequest) => {
          asked.push(effect.ItemId);
          return { ...commandItem(effect.ItemId, "run-1", 1), output: `read ${asked.length}` };
        },
      },
    });
    const sent = (status: string, updatedAt: string) => ({
      ...commandItem("cmd-1", "run-1", 1),
      status,
      updatedAt,
      outputOmitted: true,
    });
    let sequence = 1;
    const revise = async (status: string, updatedAt: string) => {
      sequence += 1;
      await server.sendThread({
        kind: "event",
        sequence,
        event: event("turn-item.updated", sent(status, updatedAt)),
      } as IWireThreadItem);
      await settled();
    };
    await server.open();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runs: [run("run-1", 1)],
          turnItems: [sent("running", "2026-01-01T00:00:01.000Z")],
        } as never,
        1,
      ),
    );
    const toggle = async (Revision: string) => {
      const source = { ThreadId: THREAD_ID, Fetch: "detail", Revision } as const;
      await server.runtime.dispatch(toggleRowExpanded, server.sessionId(), "cmd-1", source);
      await settled();
    };
    await toggle("live");
    await revise("running", "2026-01-01T00:00:02.000Z");
    expect(asked).toHaveLength(1);

    await revise("completed", "2026-01-01T00:00:03.000Z");
    expect(asked).toHaveLength(2);
    expect(server.session().ToolDetails["cmd-1"]).toMatchObject({ Item: { output: "read 2" } });

    await toggle("live");
    await revise("completed", "2026-01-01T00:00:04.000Z");
    expect(asked).toHaveLength(2);
  });

  it("leaving the thread or covering it with a page closes the details popover", async () => {
    const server = await connect();
    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    const popover = () => server.session().Panels.Details.Popover;
    await server.runtime.dispatch(toggleDetails, server.sessionId());
    expect(popover()).toBe(true);
    await server.runtime.dispatch(selectThread, server.envId(), "other");
    await settled();
    expect(popover()).toBe(false);

    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.runtime.dispatch(toggleDetails, server.sessionId());
    await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "general" });
    await settled();
    expect(popover()).toBe(false);
  });
});
