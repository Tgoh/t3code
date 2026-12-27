import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { newThread } from "./Environment";
import type { IStartTurn } from "./Infrastructure/commandEffects";
import { serverFailure, unansweredFailure } from "./Infrastructure/serverError";
import type { IStashEntry } from "./Infrastructure/stashMemory";
import type { IWireShellItem } from "./Infrastructure/wire";
import { draftWorkspace } from "./newThreadWorkspace";
import { chosenModels, chosenModelsLabel, offersSeveralModels } from "./SeveralModels";
import { configSnapshot, connect, copy, replayProvider, WIRE_SETTINGS } from "./testing/server";
import { stashDraft } from "./Stash";
import { chipOf, commentOn } from "./testing/comments";
import {
  addAttachments,
  addContextRecord,
  chooseModel,
  effectiveModel,
  type ISendFollow,
  runtimeModes,
  send,
  setDraft,
  toggleModel,
  limitingInstance,
  providerSendBlock,
} from "./ThreadSession";

const MODELS = [
  { slug: "one", name: "One", isDefault: true },
  { slug: "two", name: "Two" },
  { slug: "three", name: "Three" },
];

const FILE = {
  Id: "file-1",
  Kind: "file" as const,
  Name: "a.txt",
  MimeType: "text/plain",
  SizeBytes: 1,
  PastedText: false,
};

async function draftIn({
  provider = {},
  startTurn,
  isRepo = true,
}: {
  provider?: Record<string, unknown>;
  startTurn?: (turn: IStartTurn) => unknown;
  isRepo?: boolean;
} = {}) {
  const sent: IStartTurn[] = [];
  const forgotten: string[] = [];
  let stash: IStashEntry[] = [];
  const server = await connect({
    commands: {
      listBranches: () => ({
        Refs: [
          { Name: "main", IsRemote: false, Current: true, IsDefault: true, WorktreePath: null },
        ],
        NextCursor: null,
        Total: 1,
      }),
      unapprovedLayout: () => [],
      storedStash: () => copy(stash),
      addToStash: ({ Entry }) => {
        stash = [copy(Entry), ...stash];
        return "kept";
      },
      startTurn: (turn: IStartTurn) => {
        sent.push(copy(turn));
        return startTurn?.(turn);
      },
    },
    resources: {
      methods: {
        "Composer/Files": {
          stored: () => [],
          upload: (_ctx: unknown, id: string) => ({
            type: "file",
            id: `up-${id}`,
            name: "a.txt",
            mimeType: "text/plain",
            sizeBytes: 1,
          }),
          forget: (_ctx: unknown, ids: string[]) => void forgotten.push(...ids),
          stash: () => ({ Refused: null, Files: [], Oversized: [], Unreadable: [] }),
        },
      },
    },
  });
  const config = configSnapshot([replayProvider({ models: MODELS, ...provider })], {
    ...WIRE_SETTINGS,
    favorites: [],
  });
  Object.assign(config.config, {
    environment: { capabilities: { requiredWorktreeBootstrap: true } },
  });
  await server.sendConfig(config);
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
      threads: [],
    },
  } as unknown as IWireShellItem);
  await server.runtime.dispatch(newThread, server.envId(), "project-1");
  await settled();
  const threadId = server.environment().Local.SelectedThreadId!;
  const session = () => server.session(threadId);
  await fireResource(server.runtime, session().Details!, "Details/Status", {
    WorkingTree: "a",
    BranchChanges: null,
    IsRepo: isRepo,
    RefName: isRepo ? "main" : null,
  });
  await settled();
  const instance = session().SeededModel?.instanceId ?? "devReplay";
  return {
    ...server,
    sent,
    forgotten,
    stash: () => stash,
    draft: session,
    chosen: () => server.runtime.select(chosenModels, session())?.map((held) => held.Model) ?? null,
    shown: () => server.runtime.select(effectiveModel, session())?.model,
    pick: (model: string) => server.runtime.dispatch(chooseModel, session(), instance, model),
    toggle: (model: string) => server.runtime.dispatch(toggleModel, session(), instance, model),
    write: (text: string) => server.runtime.dispatch(setDraft, session(), text),
    post: async (follow: ISendFollow = "stay") => {
      await server.runtime.dispatch(send, session(), "auto", [], follow);
      await settled();
    },
  };
}

const models = (sent: IStartTurn[]) => sent.map((turn) => turn.ModelSelection?.model);

describe("choosing several models", () => {
  it("adds and removes models, and goes back to one with the last left", async () => {
    const at = await draftIn();
    expect(at.runtime.select(offersSeveralModels, at.draft())).toBe(true);
    await at.pick("one");
    await at.toggle("two");
    expect(at.chosen()).toEqual(["one", "two"]);
    expect(at.runtime.select(draftWorkspace, at.draft())?.Mode).toBe("worktree");
    await at.toggle("one");
    expect(at.chosen()).toBeNull();
    expect(at.runtime.select(draftWorkspace, at.draft())?.Mode).toBe("local");
    expect(at.shown()).toBe("two");
    await at.toggle("two");
    expect(at.chosen()).toBeNull();
    expect(at.shown()).toBe("two");
  });

  it("goes back to one with a plain pick", async () => {
    const at = await draftIn();
    await at.toggle("two");
    await at.pick("three");
    expect(at.chosen()).toBeNull();
    expect(at.shown()).toBe("three");
  });

  it("names two models and counts the rest", () => {
    const named = (Name: string) => ({ InstanceId: "a", Model: Name, Name, Driver: undefined });
    expect(chosenModelsLabel(["A", "B"].map(named))).toBe("A, B");
    expect(chosenModelsLabel(["A", "B", "C", "D"].map(named))).toBe("A, B, 2 more");
  });

  it("offers the permissions any chosen provider supports", async () => {
    const at = await draftIn({ provider: { supportedRuntimeModes: ["full-access"] } });
    await at.toggle("two");
    expect(at.runtime.select(runtimeModes, at.draft())).toEqual(["full-access"]);
  });

  it("is under a provider's folder limits only while every model chosen is that provider's", async () => {
    const at = await draftIn();
    const limiting = () => at.runtime.select(limitingInstance, at.draft());
    expect(limiting()).toBe("devReplay");
    await at.toggle("two");
    expect(limiting()).toBe("devReplay");
    await at.runtime.dispatch(toggleModel, at.draft(), "claudeAgent", "opus");
    expect(limiting()).toBeNull();
  });
});

describe("sending to several models", () => {
  it("starts a thread and worktree for each, and leaves the box empty for the next", async () => {
    const at = await draftIn();
    await at.toggle("two");
    await at.write("go");
    await at.runtime.dispatch(addAttachments, at.draft(), [FILE], null);
    await at.post();
    expect(models(at.sent)).toEqual(["one", "two"]);
    expect(new Set(at.sent.map((turn) => turn.ThreadId)).size).toBe(2);
    expect(at.sent.map((turn) => turn.ThreadId)).not.toContain(at.draft().ThreadId);
    for (const turn of at.sent) {
      expect(turn).toMatchObject({ Text: "go", Attachments: [{ id: "up-file-1" }] });
      expect(turn.NewThread).toMatchObject({
        Branch: "main",
        WorktreePath: null,
        NewWorktree: { ProjectCwd: "/repo", BaseBranch: "main" },
      });
    }
    expect(at.draft()).toMatchObject({ Draft: "", Attachments: [] });
    expect(at.draft().NewThreadProjectId).toBe("project-1");
    expect(at.chosen()).toEqual(["one", "two"]);
    expect(at.forgotten).toEqual(["file-1"]);
    expect(at.takeToasts()).toMatchObject([{ Title: "Started 2 threads in background" }]);
  });

  it("stays in the same box for a background send, which starts in the background anyway", async () => {
    const at = await draftIn();
    await at.pick("one");
    await at.toggle("two");
    const open = at.environment().Local.SelectedThreadId;
    await at.write("Fix it");
    await at.post("background");
    expect(models(at.sent)).toEqual(["one", "two"]);
    expect(at.environment().Local.SelectedThreadId).toBe(open);
    expect(at.draft().Draft).toBe("");
    expect(at.takeToasts().map((toast) => toast.Title)).toEqual([
      "Started 2 threads in background",
    ]);
  });

  it("brings the message back for the models that failed", async () => {
    const at = await draftIn({
      startTurn: (turn) => {
        if (turn.ModelSelection?.model === "two") throw serverFailure("No room.");
      },
    });
    await at.toggle("two");
    await at.write("go");
    await at.post();
    expect(at.takeToasts()).toMatchObject([
      { Title: "Started 1 thread in background" },
      { Title: "Could not start two", Description: "No room." },
    ]);
    expect(at.draft().Draft).toBe("go");
    expect(at.chosen()).toEqual(["two"]);
    await at.post();
    expect(models(at.sent)).toEqual(["one", "two", "two"]);
    expect(at.sent[2]!.ThreadId).not.toBe(at.sent[1]!.ThreadId);
  });

  it("retries an unanswered start under the same ids", async () => {
    let answers = false;
    const at = await draftIn({
      startTurn: (turn) => {
        if (turn.ModelSelection?.model === "two" && !answers) throw unansweredFailure();
      },
    });
    await at.toggle("two");
    await at.write("go");
    await at.post();
    answers = true;
    await at.post();
    const [, first, second] = at.sent;
    expect(second).toEqual(first);
    expect(at.draft().Draft).toBe("");
    expect(at.draft().ModelStarts).toEqual({});
  });

  it("stashes a failed message when another was typed meanwhile", async () => {
    let fail!: (error: unknown) => void;
    const at = await draftIn({
      startTurn: (turn) =>
        turn.ModelSelection?.model === "two"
          ? new Promise((_, reject) => (fail = reject))
          : undefined,
    });
    await at.toggle("two");
    await at.write("first");
    await at.runtime.dispatch(send, at.draft());
    await at.write("second");
    fail(serverFailure("No room."));
    await settled();
    expect(at.draft().Draft).toBe("second");
    expect(at.stash().map((entry) => entry.Text)).toEqual(["first"]);
    expect(at.environment().Local.Stash).toHaveLength(1);
  });

  it("sends a comment to each model, and stashes it with the message that failed", async () => {
    let fail!: (error: unknown) => void;
    const at = await draftIn({
      startTurn: (turn) =>
        turn.ModelSelection?.model === "two"
          ? new Promise((_, reject) => (fail = reject))
          : undefined,
    });
    const comment = commentOn("review-comment_1");
    await at.toggle("two");
    await at.runtime.dispatch(addContextRecord, at.draft(), comment);
    await at.runtime.dispatch(send, at.draft());
    // Two more messages leave meanwhile, the second of which drops the comment from the box.
    for (const text of ["next", "last"]) {
      await at.write(text);
      await at.runtime.dispatch(stashDraft, at.envId(), at.draft().ThreadId);
      await settled();
    }
    expect(at.draft().Contexts).toEqual([]);
    await at.write("second");
    fail(serverFailure("No room."));
    await settled();
    const context = { version: 1, records: [comment] };
    expect(at.sent.map((turn) => turn.Context)).toEqual([context, context]);
    expect(at.sent[0]?.NewThread?.Title).toBe("Review: a.ts L4 to L5");
    expect(at.stash()[0]).toMatchObject({ Text: `${chipOf(comment)} `, Contexts: [comment] });
  });

  it("sends nothing outside a Git project", async () => {
    const at = await draftIn({ isRepo: false });
    await at.toggle("two");
    await at.write("go");
    await at.post();
    expect(at.sent).toEqual([]);
    expect(at.draft().Draft).toBe("go");
    expect(at.takeToasts()).toMatchObject([{ Title: "Choose models and a base branch" }]);
  });

  it("sends nothing while a chosen provider isn't ready", async () => {
    const at = await draftIn({ provider: { status: "error" } });
    await at.pick("one");
    await at.toggle("two");
    await at.write("go");
    await at.post();
    expect(at.sent).toEqual([]);
    expect(at.draft().SendError).toBe("Provider for one is unavailable.");
  });

  it("sends nothing to an Antigravity that isn't signed in, saying so beforehand for one model", async () => {
    const at = await draftIn({
      provider: { driver: "antigravity", auth: { status: "unauthenticated" } },
    });
    await at.pick("one");
    const reason = "Sign in to Antigravity in provider settings before sending.";
    expect(at.runtime.select(providerSendBlock, at.draft())).toBe(reason);
    await at.toggle("two");
    expect(at.runtime.select(providerSendBlock, at.draft())).toBeNull();
    await at.write("go");
    await at.post();
    expect(at.sent).toEqual([]);
    expect(at.draft().SendError).toBe(reason);
  });
});
