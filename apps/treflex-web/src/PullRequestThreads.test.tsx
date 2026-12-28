import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { referencedRecords } from "./contextRecords";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { draftWorkspace } from "./newThreadWorkspace";
import { askTask, resolveConflictsTask } from "./pullRequestHandoffs";
import { openPagePull } from "./PagePanel";
import { pullOf } from "./PullRequestsPage";
import { askInThread, startHandoff } from "./PullRequestThreads";
import { ACTIVITY, DETAIL, URL } from "./testing/pullRequest";
import { pullReference, pullsApp } from "./testing/pulls";
import { configSnapshot, type IEffectStubs, replayProvider } from "./testing/server";
import { send, setDraft } from "./ThreadSession";

const PROJECT = DETAIL.projectId;
const detail = DETAIL as never;

async function shown({
  checkout = () => ({}),
  commands = {},
  projects = [{ id: PROJECT, title: "App", workspaceRoot: "/app", scripts: [] }],
}: { checkout?: () => unknown; commands?: IEffectStubs; projects?: object[] } = {}) {
  const asked: { Reference: string; WorktreeFor: string | null }[] = [];
  const sent: unknown[] = [];
  const app = await pullsApp({
    commands: {
      checkoutPullRequest: async (effect: (typeof asked)[number]) => {
        asked.push(effect);
        const answer = (await checkout()) as object;
        return {
          Url: URL,
          Branch: "panel",
          WorktreePath: effect.WorktreeFor === null ? null : "/trees/panel",
          IsOnHead: true,
          ...answer,
        };
      },
      startTurn: (effect: unknown) => {
        sent.push(effect);
      },
      threadCommand: () => {},
      unapprovedLayout: () => [],
      ...commands,
    } as never,
  });
  const loaded = configSnapshot([replayProvider()]);
  await app.sendConfig({
    ...loaded,
    config: { ...loaded.config, environment: { capabilities: {} } },
  });
  await app.sendShell({
    kind: "snapshot",
    snapshot: { snapshotSequence: 1, projects, threads: [] },
  } as unknown as IWireShellItem);
  await app.show();
  await app.runtime.dispatch(openPagePull, app.page().Panel, pullReference(7), null);
  await settled();
  app.takeToasts();
  const session = () => {
    const id = app.environment().Local.SelectedThreadId;
    return id === null ? null : app.session(id);
  };
  const panel = () => pullOf(app.page())!;
  return {
    ...app,
    asked,
    sent,
    panel,
    newThread: () => session()!,
    selected: () => app.environment().Local.SelectedThreadId,
    workspace: () => app.runtime.select(draftWorkspace, session()!),
    records: () =>
      referencedRecords(session()!.Draft, session()!.Contexts).map(
        (held) => (held as { text: string }).text,
      ),
    start: (
      mode: "local" | "worktree",
      task: Parameters<typeof startHandoff>[4],
      kind = "checkout",
    ) => app.runtime.dispatch(startHandoff, app.envId(), panel().$Id, kind, mode, task),
  };
}

describe("working on a pull request no thread shows", () => {
  it("asks in a new thread, without checking it out", async () => {
    const app = await shown();
    await app.runtime.dispatch(askInThread, app.envId(), PROJECT, askTask(detail), "Type away.");
    await settled();
    expect(app.environment().Local.View).toBeNull();
    expect(app.records()[0]).toContain(URL);
    expect(app.asked).toEqual([]);
    expect(app.takeToasts()).toMatchObject([
      { Kind: "success", Title: "Asked in a thread", Description: "Type away." },
    ]);
  });

  it("checks it out for a new thread, in a worktree or in the project's folder", async () => {
    for (const [mode, path, title] of [
      ["worktree", "/trees/panel", "Checked out"],
      ["local", null, "Checked out here"],
    ] as const) {
      const app = await shown();
      await app.start(mode, null);
      await settled();
      expect(app.asked).toMatchObject([
        { Reference: URL, WorktreeFor: mode === "worktree" ? app.selected() : null },
      ]);
      expect(app.workspace()).toMatchObject({ Branch: "panel", WorktreePath: path });
      expect(app.newThread().Draft).toBe("");
      expect(app.panel().Handoff).toBeNull();
      expect(app.takeToasts().at(-1)).toMatchObject({ Kind: "success", Title: title });
    }
  });

  it("writes the task once the checkout is ready, and starts only one at a time", async () => {
    let ready!: (answer: object) => void;
    const app = await shown({ checkout: () => new Promise((resolve) => (ready = resolve)) });
    const task = resolveConflictsTask(detail, true);
    const first = app.start("worktree", task, "conflicts");
    await settled();
    expect(app.panel().Handoff).toBe("conflicts");
    await app.start("local", null);
    expect(app.asked).toHaveLength(1);
    expect(app.newThread().Draft).toBe("");
    ready({});
    await first;
    expect(app.newThread().Draft).toContain("is the checkout prepared for this thread");
    expect(app.takeToasts().at(-1)).toMatchObject({ Title: "Checkout ready" });
  });

  it("refuses a send until the checkout is ready", async () => {
    let ready!: (answer: object) => void;
    const app = await shown({ checkout: () => new Promise((resolve) => (ready = resolve)) });
    const started = app.start("worktree", null);
    await settled();
    await app.runtime.dispatch(setDraft, app.newThread(), "Look at it");
    await app.runtime.dispatch(send, app.newThread());
    expect(app.sent).toEqual([]);
    expect(app.newThread()).toMatchObject({
      Draft: "Look at it",
      SendError: expect.stringContaining("still being checked out"),
    });
    ready({});
    await started;
    await app.runtime.dispatch(send, app.newThread());
    expect(app.sent).toMatchObject([{ NewThread: { WorktreePath: "/trees/panel" } }]);
  });

  it("says why a checkout failed, and leaves the task out", async () => {
    const app = await shown({
      checkout: () => {
        throw serverFailure("no such branch");
      },
    });
    await app.start("worktree", resolveConflictsTask(detail, true), "conflicts");
    await settled();
    expect(app.newThread().Draft).toBe("");
    expect(app.panel().Handoff).toBeNull();
    expect(app.takeToasts().at(-1)).toMatchObject({
      Kind: "error",
      Title: "Could not prepare the pull request checkout",
    });
  });

  it("reads the findings before opening a thread, and opens none when it can't", async () => {
    let refuse = true;
    const app = await shown({
      commands: {
        pullRequestActivity: () => {
          if (refuse) throw serverFailure("Rate limited.");
          return ACTIVITY;
        },
      } as never,
    });
    await app.start("worktree", "findings", "findings");
    expect(app.asked).toEqual([]);
    expect(app.environment().Local.View?.Kind).toBe("pulls");
    expect(app.panel().Handoff).toBeNull();
    refuse = false;
    await app.start("worktree", "findings", "findings");
    expect(app.newThread().Draft).toContain("> Unit tests");
  });

  it("says so when its project isn't here", async () => {
    const app = await shown({ projects: [] });
    await app.start("worktree", null);
    expect(app.asked).toEqual([]);
    expect(app.takeToasts()).toMatchObject([
      { Kind: "error", Title: "Could not open a thread for the checkout" },
    ]);
  });
});
