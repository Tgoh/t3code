import {
  action,
  type ActionGenerator,
  createTestRuntime,
  type Entity,
  handOff,
  implementation,
  registerDataSource,
  settled,
} from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { isWorkingIn } from "./inbox";
import { clockNowEffect } from "./Infrastructure/preferences";
import type { IWireThreadShell } from "./Infrastructure/wire";
import {
  backgroundRows,
  canArchive,
  canMarkUnread,
  followInbox,
  heldRows,
  holdRows,
  InboxGrace,
  type IShell,
  isSnoozed,
  rowConnection,
  runtimeStatus,
  shellInbox,
  sidebarStatus,
  splitsWorking,
  Stream,
  subagentRequests,
  threadWorking,
} from "./Shell";

const AT = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-01T01:00:00.000Z";
const EARLIER = "2025-12-31T23:00:00.000Z";

const thread = (overrides: Record<string, unknown> = {}) =>
  ({
    id: "t-1",
    projectId: "p-1",
    title: "Fix the build",
    status: "running",
    latestRunId: "run-1",
    activeRunId: "run-1",
    updatedAt: AT,
    pendingRuntimeRequest: null,
    lineage: { rootThreadId: "t-1", parentThreadId: null, relationshipToParent: null },
    ...overrides,
  }) as unknown as IWireThreadShell;

const signIn = (needsUserActionAt = AT) => ({
  pendingBackgroundTasks: [
    { taskId: "login", kind: "command", awaited: true, needsUserAction: true, needsUserActionAt },
  ],
});

describe("a wait on work only the user can finish", () => {
  it("leaves Working and shows Needs you", () => {
    expect(sidebarStatus(thread(signIn()), undefined)).toBe("action");
    expect(threadWorking(thread(signIn()), undefined)).toBe(false);
  });

  it("stays Input while the agent also asks a question", () => {
    const asked = thread({
      ...signIn(),
      pendingRuntimeRequest: { id: "q", kind: "user_input", createdAt: AT },
    });
    expect(sidebarStatus(asked, undefined)).toBe("input");
  });

  it("wakes a snooze when it's marked after the snooze, not before", () => {
    const snoozed = { snoozedAt: AT, snoozedUntil: "2026-02-01T00:00:00.000Z" };
    const now = Date.parse(LATER);
    expect(isSnoozed(thread({ ...snoozed, ...signIn(AT) }), now, undefined)).toBe(true);
    expect(isSnoozed(thread({ ...snoozed, ...signIn(LATER) }), now, undefined)).toBe(false);
  });
});

describe("what a child asks its parent", () => {
  const requests = (...threads: IWireThreadShell[]) =>
    subagentRequests({
      Threads: Object.fromEntries(threads.map((held) => [held.id, held])),
    } as never).next().value;
  const parent = (overrides: Record<string, unknown> = {}) =>
    thread({
      id: "parent",
      status: "completed",
      activeRunId: null,
      latestRunRequestedAt: AT,
      ...overrides,
    });
  const child = (overrides: Record<string, unknown> = {}) =>
    thread({
      id: "child",
      lineage: {
        rootThreadId: "parent",
        parentThreadId: "parent",
        relationshipToParent: "subagent",
      },
      ...overrides,
    });
  const question = { pendingRuntimeRequest: { id: "q", kind: "user_input", createdAt: LATER } };

  it("flags an idle parent for a child's question once its wake has run", () => {
    expect(requests(parent(), child(question))).toEqual({});
    expect(requests(parent({ latestRunRequestedAt: LATER }), child(question))).toEqual({
      parent: "user_input",
    });
    expect(
      requests(parent({ status: "running", latestRunRequestedAt: LATER }), child(question)),
    ).toEqual({});
  });

  it("keeps a user-only card asking after the child's run ends", () => {
    const card = {
      status: "completed",
      pendingRuntimeRequest: { id: "c", kind: "user_input", userOnly: true, createdAt: AT },
    };
    expect(requests(parent({ status: "running" }), child(card))).toEqual({ parent: "user_input" });
  });

  it("counts a child's wait on the user, and a task delegated from the parent", () => {
    expect(requests(parent({ status: "running" }), child(signIn()))).toEqual({
      parent: "user_input",
    });
    const delegated = thread({
      id: "task",
      lineage: { rootThreadId: "task", parentThreadId: "parent", relationshipToParent: "subagent" },
      delegatedFrom: { environmentId: "e", threadId: "parent", title: "Parent" },
      pendingRuntimeRequest: { id: "a", kind: "command", createdAt: AT },
    });
    expect(requests(parent(), delegated)).toEqual({ parent: "approval" });
  });

  it("ranks an approval over a user-only question over a plain question", () => {
    const idle = parent({ latestRunRequestedAt: LATER });
    const second = (overrides: Record<string, unknown>) => child({ id: "child-2", ...overrides });
    expect(
      requests(
        idle,
        child(question),
        second({ pendingRuntimeRequest: { id: "a", kind: "command", createdAt: AT } }),
      ),
    ).toEqual({ parent: "approval" });
    expect(requests(idle, child(question), second(signIn()))).toEqual({ parent: "user_input" });
  });
});

describe("a row's status", () => {
  const settled = { status: "completed", activeRunId: null, latestRunCompletedAt: AT };

  it("is ready with nothing to show", () => {
    expect(sidebarStatus(thread({ ...settled, lastVisitedAt: LATER }), undefined)).toBe("ready");
    expect(sidebarStatus(thread({ latestRunId: null, status: "idle" }), undefined)).toBe("ready");
  });

  it("shows a usage limit as Limited, and a plain failure as Failed until visited", () => {
    const failed = { status: "failed", activeRunId: null, latestRunCompletedAt: AT };
    expect(sidebarStatus(thread({ ...failed, lastErrorClass: "usage_limit" }), undefined)).toBe(
      "limited",
    );
    expect(
      sidebarStatus(
        thread({ ...failed, lastErrorClass: "usage_limit", lastVisitedAt: LATER }),
        undefined,
      ),
    ).toBe("limited");
    expect(sidebarStatus(thread(failed), undefined)).toBe("failed");
    expect(sidebarStatus(thread({ ...failed, lastVisitedAt: LATER }), undefined)).toBe("ready");
  });

  it("shows a guest's request after the agent's own", () => {
    expect(sidebarStatus(thread({ ...settled, pendingGuestMessageCount: 1 }), undefined)).toBe(
      "request",
    );
    expect(
      sidebarStatus(
        thread({
          pendingGuestMessageCount: 1,
          pendingRuntimeRequest: { id: "a", kind: "command", createdAt: AT },
        }),
        undefined,
      ),
    ).toBe("approval");
  });

  it("shows the connection only while the thread is busy", () => {
    const live = (detail: string) => rowConnection({ state: "live", detail });
    expect(sidebarStatus(thread(), undefined, live("backoff"))).toBe("reconnecting");
    expect(sidebarStatus(thread(), undefined, live("offline"))).toBe("offline");
    expect(sidebarStatus(thread(), undefined, live("connected"))).toBe("working");
    expect(
      sidebarStatus(thread({ ...settled, lastVisitedAt: LATER }), undefined, live("offline")),
    ).toBe("ready");
  });
});

describe("whose turn it is", () => {
  const ended = { status: "completed", activeRunId: null, latestRunCompletedAt: AT };
  const background = {
    ...ended,
    pendingBackgroundTasks: [{ taskId: "b", kind: "command", awaited: true }],
  };
  const unread = { lastVisitedAt: EARLIER };
  const plan = { interactionMode: "plan", hasActionableProposedPlan: true };
  const asked = (kind: string) => ({ pendingRuntimeRequest: { id: "q", kind, createdAt: AT } });
  const AGENTS = ["preparing", "working", "waiting", "reconnecting", "offline"];

  it.each([
    ["setting up", { status: "preparing" }, true],
    ["running", {}, true],
    ["waiting on another thread", { blockedOnThreadWait: true }, true],
    ["waiting on its background work", background, true],
    ["done with an unread reply over background work", { ...background, ...unread }, false],
    ["done with a read reply over background work", { ...background, lastVisitedAt: LATER }, true],
    ["running with an unread reply", { ...unread, latestRunCompletedAt: AT }, true],
    [
      "running again over background work, with an unread reply",
      { ...background, ...unread, status: "running", activeRunId: "run-1" },
      true,
    ],
    [
      "running a hidden run over background work",
      { ...background, ...unread, activityRunStatus: "running" },
      true,
    ],
    ["stopped over background work", { ...background, ...unread, status: "interrupted" }, true],
    [
      "done with a quiet run over background work",
      { ...background, ...unread, latestRunQuiet: true },
      true,
    ],
    [
      "done with a wake's unread reply over background work",
      { ...background, ...unread, latestRunBackgroundWake: true },
      false,
    ],
    ["refreshing its sign-in", asked("auth_refresh"), true],
    ["running with an older plan", plan, true],
    ["waiting for a plan's approval", { ...ended, ...plan }, false],
    ["waiting for a plan's approval over background work", { ...background, ...plan }, false],
    ["waiting on work only the user can finish", signIn(), false],
    ["asking a question", asked("user_input"), false],
    ["asking for approval", asked("command"), false],
    ["holding a guest's request", { pendingGuestMessageCount: 1 }, false],
    ["failed", { ...ended, status: "failed" }, false],
    ["at its usage limit", { ...ended, status: "failed", lastErrorClass: "usage_limit" }, false],
    ["finished", ended, false],
    ["never run", { status: "idle", latestRunId: null, activeRunId: null }, false],
  ])("gives a thread %s one side, in its group and its status", (_label, overrides, agents) => {
    const held = thread(overrides);
    expect(threadWorking(held, undefined)).toBe(agents);
    for (const detail of ["connected", "backoff", "offline"]) {
      const status = sidebarStatus(held, undefined, rowConnection({ state: "live", detail }));
      expect(AGENTS.includes(status)).toBe(agents);
    }
  });

  it("splits folders whatever the Working section's setting, which is the flat list's", () => {
    const selection = (GroupByProject: boolean, sidebarWorkingShelfEnabled: boolean) =>
      splitsWorking({
        Preferences: { GroupByProject },
        ClientSettings: { sidebarWorkingShelfEnabled },
      } as never);
    expect(selection(true, false)).toBe(true);
    expect(selection(false, true)).toBe(true);
    expect(selection(false, false)).toBe(false);
  });

  it("remembers each side from when the rows were held until they're released", async () => {
    const runtime = createTestRuntime({
      $Id: "Shell",
      Threads: { "t-1": thread() },
    } as unknown as IShell);
    const finish = action(function* finish(draft: IShell): ActionGenerator {
      Object.assign(draft.Threads["t-1"]!, ended);
    });
    await runtime.dispatch(holdRows, runtime.state, true);
    await runtime.dispatch(finish, runtime.state);
    await runtime.dispatch(holdRows, runtime.state, true);
    expect(runtime.select(heldRows, runtime.state)).toEqual({ "t-1": true });
    await runtime.dispatch(holdRows, runtime.state, false);
    expect(runtime.select(heldRows, runtime.state)).toBeNull();
  });
});

describe("a row with an unread reply over background work", () => {
  const ENDED = Date.parse(AT);
  const running = { lastVisitedAt: EARLIER, latestRunCompletedAt: null };
  const replied = {
    ...running,
    status: "completed",
    activeRunId: null,
    latestRunCompletedAt: AT,
    pendingBackgroundTasks: [{ taskId: "b", kind: "subagent" }],
  };
  const read = { ...replied, lastVisitedAt: LATER };

  interface ITree extends Entity<ITree> {
    Shell: IShell;
    Local: Entity & { SelectedThreadId: string | null };
  }
  const start = action(function* start(draft: ITree): ActionGenerator {
    yield* registerDataSource(draft, "Selection", draft.Local as never);
  });
  const change = action(function* change(
    draft: ITree,
    shown: { Row?: Record<string, unknown>; Selected?: string | null },
  ): ActionGenerator {
    if (shown.Row !== undefined) draft.Shell.Threads["t-1"] = thread(shown.Row);
    if (shown.Selected !== undefined) draft.Local.SelectedThreadId = shown.Selected;
    yield* handOff(followInbox(draft.Shell));
  });

  async function sidebar(row: Record<string, unknown>, selected: string | null = null) {
    let now = ENDED;
    const runtime = createTestRuntime<ITree>(
      {
        $Id: "Tree",
        Shell: { $Id: "Tree/Shell", EnvironmentId: "e", Threads: { "t-1": thread(row) } },
        Local: { $Id: "Tree/Local", SelectedThreadId: selected, View: null },
      } as never,
      { implementations: [implementation(clockNowEffect, () => now)] },
    );
    const shell = () => runtime.state.Shell;
    await runtime.dispatch(start, runtime.state);
    await runtime.dispatch(Stream, shell(), { Item: { kind: "synchronized" } } as never);
    return {
      update: async (shown: { Row?: Record<string, unknown>; Selected?: string | null }) => {
        await runtime.dispatch(change, runtime.state, shown);
        await settled();
      },
      wait: async (ms: number) => {
        now += ms;
        await runtime.dispatch(InboxGrace, shell());
      },
      /** The row's group, and the status it shows, which decides its look. */
      row: () => {
        const held = shell().Threads["t-1"]!;
        const inbox = runtime.select(shellInbox, shell());
        const rows = runtime.select(backgroundRows, shell());
        return [
          isWorkingIn(inbox, held.id, threadWorking(held, undefined)) ? "working" : "waiting",
          sidebarStatus(held, undefined, undefined, rows[held.id]),
        ];
      },
    };
  }

  it("waits for the user once the grace ends", async () => {
    const { row, update, wait } = await sidebar(running);
    await update({ Row: replied });
    expect(row()).toEqual(["working", "waiting"]);
    await wait(2_000);
    expect(row()).toEqual(["waiting", "done"]);
  });

  it("gives a pinned row's look the grace too", async () => {
    const { row, update } = await sidebar({ ...running, pinnedAt: EARLIER });
    await update({ Row: { ...replied, pinnedAt: EARLIER } });
    expect(row()).toEqual(["working", "waiting"]);
  });

  it("never leaves the working ones when the turn starts again within the grace", async () => {
    const { row, update, wait } = await sidebar(running);
    await update({ Row: replied });
    await update({ Row: { ...running, latestRunId: "run-2", activeRunId: "run-2" } });
    await wait(5_000);
    expect(row()).toEqual(["working", "working"]);
  });

  it("keeps its place while it's open, and goes back to the working ones once left", async () => {
    const { row, update } = await sidebar(replied);
    expect(row()).toEqual(["waiting", "done"]);
    await update({ Selected: "t-1" });
    await update({ Row: read });
    expect(row()).toEqual(["waiting", "ready"]);
    await update({ Selected: "t-2" });
    expect(row()).toEqual(["working", "waiting"]);
    await update({ Selected: "t-1" });
    expect(row()).toEqual(["working", "waiting"]);
  });

  it("stays with the working ones when the reply is read as it lands", async () => {
    const { row, update, wait } = await sidebar(running, "t-1");
    await update({ Row: replied });
    await update({ Row: read });
    await wait(5_000);
    expect(row()).toEqual(["working", "waiting"]);
  });

  it("goes quiet when the open thread's turn starts, held or not", async () => {
    const { row, update } = await sidebar(replied, "t-1");
    await update({ Row: read });
    await update({ Row: { ...running, latestRunId: "run-2", activeRunId: "run-2" } });
    expect(row()).toEqual(["working", "working"]);
  });

  it("is no more free to archive than before", () => {
    expect(canArchive(thread(replied))).toBe(canArchive(thread(read)));
    expect(runtimeStatus(thread(replied))).toBe("idle");
  });
});

describe("marking a thread unread", () => {
  const finished = { status: "completed", activeRunId: null, latestRunCompletedAt: AT };

  it("is offered only for a finished run that wasn't stopped or quiet", () => {
    expect(canMarkUnread(thread(finished))).toBe(true);
    expect(canMarkUnread(thread({ ...finished, status: "interrupted" }))).toBe(false);
    expect(canMarkUnread(thread({ ...finished, status: "cancelled" }))).toBe(false);
    expect(canMarkUnread(thread({ ...finished, latestRunQuiet: true }))).toBe(false);
    expect(canMarkUnread(thread({ latestRunId: null, status: "idle" }))).toBe(false);
  });

  it("isn't offered while the thread runs", () => {
    expect(canMarkUnread(thread({ latestRunCompletedAt: AT }))).toBe(false);
  });
});
