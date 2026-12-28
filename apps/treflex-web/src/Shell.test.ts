import { pinOrderKeyBetween } from "@t3tools/shared/pinOrderKey";
import {
  action,
  type ActionGenerator,
  createTestRuntime,
  type Entity,
  fireResource,
  fireTimer,
  handOff,
  implementation,
  registerDataSource,
  settled,
} from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IAppearanceMode } from "./colorScheme";
import {
  archiveThread,
  deleteThreads,
  regenerateTitles,
  reorderPin,
  selectThread,
  settleThread,
  settleThreads,
  snoozeThreads,
  threadCommand,
  toggleSettleOpenThread,
} from "./Environment";
import { isWorkingIn } from "./inbox";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { clockNowEffect, type IPreferences } from "./Infrastructure/preferences";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem, IWireThreadShell } from "./Infrastructure/wire";
import { adjacentThread } from "./keybindings";
import {
  colorScheme,
  setAppearanceMode,
  setPreferences,
  setProjectHidden,
  sidebarLayout,
  toggleFolder,
  toggleProjectScope,
  toggleShelf,
} from "./Preferences";
import { type IProjectSort, orderFolders } from "./projectOrder";
import { openView, writeSetting } from "./Settings";
import {
  activityAt,
  backgroundRows,
  canArchive,
  canMarkUnread,
  canSnooze,
  followInbox,
  heldRows,
  holdRows,
  InboxGrace,
  type IShell,
  isSnoozed,
  projectFolders,
  rowConnection,
  runtimeStatus,
  shellInbox,
  sidebarRowThreadId,
  sidebarSections,
  sidebarStatus,
  sidebarThreads,
  splitsWorking,
  Stream,
  subagentRequests,
  threadWorking,
  threadWorking as rowWorking,
  toggleReadCommand,
  unhiddenThreads,
  workingStartedAt,
} from "./Shell";
import { type IShelves, layoutSidebar } from "./sidebarLayout";
import { openTerminal } from "./Terminal";
import { connect, ENV, type ITestServer, storedPreferences } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";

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
    const selection = (
      GroupByProject: boolean,
      sidebarWorkingShelfEnabled: boolean,
      boringSidebarEnabled = false,
    ) =>
      splitsWorking({
        Preferences: { GroupByProject },
        ClientSettings: { sidebarWorkingShelfEnabled, boringSidebarEnabled },
      } as never);
    expect(selection(true, true, true)).toBe(false);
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

  it("toggles an unread reply to read as of its latest change, and a read one back", () => {
    const visit = (more: object) => toggleReadCommand(thread({ ...finished, ...more }));
    expect(visit({ lastVisitedAt: EARLIER, updatedAt: LATER })).toEqual({
      Kind: "visit",
      VisitedAt: LATER,
    });
    expect(visit({ lastVisitedAt: EARLIER, updatedAt: EARLIER })).toEqual({
      Kind: "visit",
      VisitedAt: AT,
    });
    expect(visit({ lastVisitedAt: LATER })).toEqual({ Kind: "markUnread" });
    expect(toggleReadCommand(thread({ latestRunCompletedAt: AT }))).toBeNull();
  });
});

describe("the sidebar", () => {
  const row = (id: string, projectId: string, updatedAt: string, extra: object = {}) => ({
    id,
    projectId,
    updatedAt,
    title: id,
    status: "idle",
    latestRunId: null,
    activeProviderThreadId: null,
    pendingRuntimeRequest: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ...extra,
  });

  it("an open thread without a row marks its nearest listed ancestor's row", async () => {
    const server = await connect();
    const under = (parentId: string, relationship: "subagent" | null, sideChat = false) => ({
      archivedAt: null,
      lineage: {
        rootThreadId: "parent",
        parentThreadId: parentId,
        relationshipToParent: relationship,
        ...(sideChat ? { sideChat } : {}),
      },
    });
    const delegated = (parentId: string, archivedAt: string | null = null) => ({
      archivedAt,
      delegatedFrom: { environmentId: ENV, threadId: parentId, title: parentId },
    });
    const at = "2026-01-01T00:00:00.000Z";
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/1" }],
        threads: [
          row("parent", "p-1", at, { archivedAt: null }),
          row("subagent", "p-1", at, under("parent", "subagent")),
          row("nested", "p-1", at, under("subagent", "subagent")),
          row("side", "p-1", at, under("parent", null, true)),
          row("task", "p-1", at, delegated("parent")),
          row("archived", "p-1", at, { archivedAt: at }),
          row("orphan-task", "p-1", at, delegated("archived")),
          row("orphan", "p-1", at, under("missing", "subagent")),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const rowOf = async (threadId: string) => {
      await server.runtime.dispatch(selectThread, server.envId(), threadId);
      return server.runtime.select(sidebarRowThreadId, server.environment().Replica.Shell);
    };
    expect(await rowOf("parent")).toBe("parent");
    expect(await rowOf("subagent")).toBe("parent");
    expect(await rowOf("nested")).toBe("parent");
    expect(await rowOf("side")).toBe("parent");
    expect(await rowOf("task")).toBe("parent");
    expect(await rowOf("orphan-task")).toBe("orphan-task");
    expect(await rowOf("orphan")).toBe("orphan");
    // The shell omits an idle subagent, so its row comes from the open thread.
    expect(await rowOf(THREAD_ID)).toBe(THREAD_ID);
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          thread: { ...emptyProjection().thread, ...under("subagent", "subagent") } as never,
        },
        1,
      ),
    );
    expect(await rowOf(THREAD_ID)).toBe("parent");
  });

  it("lists top-level threads and leaves subagents out, live", async () => {
    const server = await connect();
    const requestsOf = () =>
      server.runtime.select(subagentRequests, server.environment().Replica.Shell);
    const empty = requestsOf();
    expect(empty).toEqual({});
    expect(requestsOf()).toBe(empty);
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/1" }],
        threads: [
          row("old", "p-1", "2026-01-01T00:00:00.000Z"),
          row("child", "p-1", "2026-01-09T00:00:00.000Z", {
            lineage: {
              rootThreadId: "old",
              parentThreadId: "old",
              relationshipToParent: "subagent",
            },
            status: "running",
            pendingRuntimeRequest: { id: "r", kind: "command" },
          }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const shell = server.environment().Replica.Shell;
    const read = () =>
      server.runtime
        .select(sidebarThreads, shell)
        .map((thread) => thread.id)
        .sort();
    expect(read()).toEqual(["old"]);
    expect(server.runtime.select(subagentRequests, shell)).toEqual({
      old: "approval",
    });
    await server.sendShell({
      kind: "thread.updated",
      sequence: 2,
      location: "active",
      thread: row("new", "p-1", "2026-01-05T00:00:00.000Z"),
    } as unknown as IWireShellItem);
    expect(read()).toEqual(["new", "old"]);

    const at = "2026-01-01T00:00:00.000Z";
    const child = (
      id: string,
      parentThreadId: string,
      kind: string | null,
      extra: { sideChat?: boolean; [field: string]: unknown } = {},
    ) => {
      const { sideChat, ...fields } = extra;
      return row(id, "p-1", at, {
        status: "running",
        lineage: {
          rootThreadId: parentThreadId,
          parentThreadId,
          relationshipToParent: sideChat ? null : "subagent",
          ...(sideChat ? { sideChat } : {}),
        },
        pendingRuntimeRequest: kind === null ? null : { id: `r-${id}`, kind },
        ...fields,
      });
    };
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 3,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/1" }],
        threads: [
          child("side-question", "side-parent", "user_input", { sideChat: true }),
          child("subagent-question", "question-parent", "user_input"),
          child("native", "native-parent", "command", { creationSource: "provider" }),
          child("finished", "finished-parent", "command", { status: "completed" }),
          child("mid", "top", null),
          child("grandchild", "mid", "command"),
          child("both-subagent", "both", "command"),
          child("both-side", "both", "user_input", { sideChat: true }),
          child("user-only", "user-only-parent", "user_input", {
            pendingRuntimeRequest: { id: "r-user-only", kind: "user_input", userOnly: true },
          }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    expect(server.runtime.select(subagentRequests, shell)).toEqual({
      "side-parent": "user_input",
      mid: "approval",
      top: "approval",
      both: "approval",
      "user-only-parent": "user_input",
    });
  });

  it("sorts rows into pinned, active, snoozed and settled", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const future = "2026-01-02T00:00:00.000Z";
    const now = Date.parse("2026-01-01T12:00:00.000Z");
    const threads = [
      row("active", "p", at),
      row("pinned", "p", at, { pinnedAt: at, pinOrderKey: "b" }),
      row("pinned-first", "p", at, { pinnedAt: at, pinOrderKey: "a" }),
      row("settled-old", "p", at, { settledOverride: "settled", settledAt: at }),
      row("settled-new", "p", at, { settledOverride: "settled", settledAt: future }),
      row("snoozed", "p", at, { snoozedUntil: future, snoozedAt: at }),
      row("woke", "p", at, { snoozedUntil: at, snoozedAt: at }),
      row("asked", "p", at, {
        snoozedUntil: future,
        snoozedAt: at,
        pendingRuntimeRequest: { id: "r", kind: "command" },
      }),
      row("failed-since", "p", at, {
        snoozedUntil: future,
        snoozedAt: at,
        status: "failed",
        latestRunId: "run",
        latestRunCompletedAt: "2026-01-01T06:00:00.000Z",
      }),
      row("failed-before", "p", at, {
        snoozedUntil: future,
        snoozedAt: "2026-01-01T06:00:00.000Z",
        status: "failed",
        latestRunId: "run",
        latestRunCompletedAt: at,
      }),
      row("failed-undated", "p", at, {
        snoozedUntil: future,
        snoozedAt: at,
        status: "failed",
        latestRunId: "run",
        latestRunCompletedAt: null,
      }),
      row("subagent-asked", "p", at, { snoozedUntil: future, snoozedAt: at }),
      row("question-before", "p", at, {
        snoozedUntil: future,
        snoozedAt: "2026-01-01T06:00:00.000Z",
        pendingRuntimeRequest: { id: "q", kind: "user_input", createdAt: at },
      }),
      row("question-after", "p", at, {
        snoozedUntil: future,
        snoozedAt: at,
        pendingRuntimeRequest: {
          id: "q",
          kind: "user_input",
          createdAt: "2026-01-01T06:00:00.000Z",
        },
      }),
    ];
    const sections = sidebarSections(threads as never, now, { "subagent-asked": "approval" });
    const ids = (list: { id: string }[]) => list.map((thread) => thread.id);
    expect(ids(sections.Pinned)).toEqual(["pinned-first", "pinned"]);
    expect(ids(sections.Active)).toEqual([
      "active",
      "woke",
      "asked",
      "failed-since",
      "subagent-asked",
      "question-after",
    ]);
    expect(ids(sections.Snoozed)).toEqual([
      "snoozed",
      "failed-before",
      "failed-undated",
      "question-before",
    ]);
    expect(ids(sections.Settled)).toEqual(["settled-new", "settled-old"]);

    const snoozable = (extra: object, subagent?: "approval") =>
      canSnooze(row("t", "p", at, { latestRunId: "run", ...extra }) as never, subagent, now);
    const sent = { latestUserMessageAt: "2026-01-01T11:59:00.000Z", status: "completed" };
    expect([
      snoozable({ status: "completed" }),
      snoozable({ status: "queued" }),
      snoozable({ ...sent, latestRunRequestedAt: "2026-01-01T11:00:00.000Z" }),
      snoozable({ ...sent, latestRunRequestedAt: "2026-01-01T11:59:30.000Z" }),
      snoozable({ ...sent, latestUserMessageAt: "2026-01-01T09:00:00.000Z" }),
      snoozable({ pendingRuntimeRequest: { id: "r", kind: "command" } }),
      snoozable({}, "approval"),
      snoozable({ pendingGuestMessageCount: 1 }),
      snoozable({ pendingRuntimeRequest: { id: "q", kind: "user_input", createdAt: at } }),
    ]).toEqual([true, false, false, true, true, false, false, false, true]);
  });

  it("folds active rows into a folder per open project, pinned first and archived last", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const project = (id: string, title: string, extra: object = {}) => ({
      id,
      title,
      workspaceRoot: `/${id}`,
      ...extra,
    });
    const projects = {
      zed: project("zed", "Zed", { pinnedAt: "2026-01-02T00:00:00.000Z" }),
      apple: project("apple", "Apple", { pinnedAt: at }),
      mango: project("mango", "Mango"),
      banana: project("banana", "Banana"),
      idle: project("idle", "Idle"),
      old: project("old", "Old", { archivedAt: at }),
    };
    const active = [row("m1", "mango", at), row("o1", "old", at), row("b1", "banana", at)];
    active.push(row("m2", "mango", at), row("gone", "missing", at));
    const folders = orderFolders(
      projectFolders(active as never, projects as never),
      "manual",
      [],
      [],
    );
    expect(folders.map((folder) => [folder.ProjectId, folder.Threads.map((t) => t.id)])).toEqual([
      ["apple", []],
      ["zed", []],
      ["missing", ["gone"]],
      ["banana", ["b1"]],
      ["idle", []],
      ["mango", ["m1", "m2"]],
      ["old", ["o1"]],
    ]);
  });

  it("leaves a hidden project out of every section and its folder, except the selected thread", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const later = "2099-01-01T00:00:00.000Z";
    const threads = [
      row("shown", "kept", at),
      row("pinned", "gone", at, { pinnedAt: at }),
      row("active", "gone", at),
      row("snoozed", "gone", at, { snoozedUntil: later, snoozedAt: at }),
      row("settled", "gone", at, { settledOverride: "settled", settledAt: at }),
      row("open", "gone", at),
    ];
    const projects = {
      kept: { id: "kept", title: "Kept", workspaceRoot: "/kept" },
      gone: { id: "gone", title: "Gone", workspaceRoot: "/gone" },
      quiet: { id: "quiet", title: "Quiet", workspaceRoot: "/quiet" },
    };
    const hidden = new Set(["gone", "quiet"]);
    const ids = (list: { id: string }[]) => list.map((thread) => thread.id);
    const sections = (selected: string | null) =>
      sidebarSections(unhiddenThreads(threads as never, hidden, selected), Date.parse(at), {});
    const none = sections(null);
    expect([none.Pinned, none.Active, none.Snoozed, none.Settled].map(ids)).toEqual([
      [],
      ["shown"],
      [],
      [],
    ]);
    const folders = (selected: string | null) =>
      projectFolders(sections(selected).Active, projects as never, hidden).map((folder) => [
        folder.ProjectId,
        ids(folder.Threads),
      ]);
    expect(folders(null)).toEqual([["kept", ["shown"]]]);
    expect(folders("open")).toEqual([
      ["kept", ["shown"]],
      ["gone", ["open"]],
    ]);
    expect(ids(sections("settled").Settled)).toEqual(["settled"]);
    expect(unhiddenThreads(threads as never, new Set(), null)).toBe(threads);
  });

  it("lists threads in the sidebar's order, from this device's choices", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const later = "2099-01-01T00:00:00.000Z";
    const project = (id: string, title: string) => ({ id, title, workspaceRoot: `/${id}` });
    const projects = {
      a: project("a", "Alpha"),
      b: project("b", "Beta"),
      h: project("h", "Hidden"),
    };
    const threads = [
      row("a1", "a", at, { createdAt: at }),
      row("pin", "a", at, { pinnedAt: at, pinOrderKey: "n" }),
      row("b1", "b", at, { createdAt: "2026-01-03T00:00:00.000Z" }),
      row("first", "a", at, { pinnedAt: at, pinOrderKey: "c", createdAt: at }),
      row("h1", "h", at),
      row("nap", "b", at, { snoozedUntil: later, snoozedAt: at }),
      row("done", "a", at, { settledOverride: "settled", settledAt: at }),
    ];
    const layout = (
      preferences: Partial<IPreferences> = {},
      selectedId: string | null = null,
      shelves: Partial<IShelves> = {},
      projectSort: IProjectSort = "manual",
    ) =>
      layoutSidebar({
        Threads: threads as never,
        Projects: projects as never,
        SelectedId: selectedId,
        Now: Date.parse(at),
        Subagents: {},
        Preferences: { ...storedPreferences, HiddenProjects: ["h"], ...preferences },
        ProjectSort: projectSort,
        Inbox: null,
        Held: null,
        Shelves: {
          WorkingOpen: false,
          SnoozedOpen: false,
          SettledOpen: false,
          SettledShown: 25,
          SettledFailed: false,
          ...shelves,
        },
        Older: null,
        Grouped: false,
        Boring: false,
      });
    const order = (...args: Parameters<typeof layout>) => layout(...args).Order;

    const ids = (list: { id: string }[]) => list.map((thread) => thread.id);
    expect(order()).toEqual(["first", "pin", "a1", "b1"]);
    expect(layout().Folders.map((folder) => [folder.ProjectId, ids(folder.Threads)])).toEqual([
      ["a", ["first", "pin", "a1"]],
      ["b", ["b1"]],
    ]);
    expect(layout().Sections.Pinned).toEqual([]);
    expect(order({ GroupByProject: false })).toEqual(["first", "pin", "a1", "b1"]);
    expect(ids(layout({ GroupByProject: false }).Sections.Pinned)).toEqual(["first", "pin"]);
    expect(layout({ GroupByProject: false }).Folders).toEqual([]);
    expect(order({ ProjectOrder: ["b", "a"] })).toEqual(["b1", "first", "pin", "a1"]);
    expect(order({}, null, {}, "created_at")).toEqual(["b1", "first", "pin", "a1"]);
    expect(order({ ClosedFolders: ["a"] })).toEqual(["b1"]);
    expect(order({ ClosedFolders: ["a"] }, "a1")).toEqual(["a1", "b1"]);
    expect(order({}, "h1")).toEqual(["first", "pin", "a1", "b1", "h1"]);
    expect(order({ HiddenProjects: [] })).toEqual(["first", "pin", "a1", "b1", "h1"]);

    expect(order({ ProjectScope: ["b"] })).toEqual(["b1"]);
    expect(layout({ ProjectScope: ["b"] }).Visible.map((thread) => thread.id)).toEqual([
      "b1",
      "nap",
    ]);
    expect(layout({ ProjectScope: ["h"] }).Scope).toEqual([]);
    expect(order({ ProjectScope: ["h"] })).toEqual(order());

    expect(order({}, null, { SnoozedOpen: true })).toEqual(["first", "pin", "a1", "b1", "nap"]);
    expect(order({}, "nap")).toEqual(["first", "pin", "a1", "b1", "nap"]);
    expect(order({}, null, { SettledOpen: true })).toEqual(["first", "pin", "a1", "b1", "done"]);
    expect(order({}, null, { SettledOpen: true, SettledShown: 0 })).toEqual(order());
  });

  it("reorders a pinned thread with a key between its new neighbours, clear of other folders' keys", async () => {
    const commands: { ThreadId: string; Command: IThreadCommand }[] = [];
    const server = await connect({
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: IThreadCommand }) => {
          commands.push({ ThreadId: effect.ThreadId, Command: effect.Command });
        },
      },
    });
    const at = "2026-01-01T00:00:00.000Z";
    const pinned = (id: string, projectId: string, pinOrderKey: string) =>
      row(id, projectId, at, { pinnedAt: at, pinOrderKey, createdAt: at });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [
          { id: "a", title: "Alpha", workspaceRoot: "/a" },
          { id: "b", title: "Beta", workspaceRoot: "/b" },
        ],
        threads: [
          pinned("x", "a", "b"),
          pinned("y", "a", "d"),
          pinned("z", "a", "f"),
          pinned("other", "b", "c"),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await server.runtime.dispatch(reorderPin, server.envId(), "z", ["x", "z", "y"]);
    const key = pinOrderKeyBetween("c", "d")!;
    expect(commands).toEqual([{ ThreadId: "z", Command: { Kind: "reorderPin", OrderKey: key } }]);
    expect(key > "b" && key < "d" && key !== "c").toBe(true);
  });

  it("settles the open thread and moves to the sidebar's next unparked row, and the shortcut toggles", async () => {
    const commands: { ThreadId: string; Command: { Kind: string } }[] = [];
    let refusal: string | null = null;
    const server = await connect({
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: { Kind: string } }) => {
          if (effect.Command.Kind === "visit") return;
          if (refusal !== null) throw serverFailure(refusal);
          commands.push(effect);
        },
      },
      allowFailures: [toggleSettleOpenThread],
    });
    const at = "2026-01-01T00:00:00.000Z";
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [
          { id: "a", title: "Alpha", workspaceRoot: "/a" },
          { id: "b", title: "Beta", workspaceRoot: "/b" },
          { id: "lone", title: "Lone", workspaceRoot: "/lone" },
        ],
        threads: [
          row("a1", "a", "2026-01-03T00:00:00.000Z"),
          row("a2", "a", "2026-01-02T00:00:00.000Z"),
          row("b1", "b", at),
          row("nap", "b", at, { snoozedUntil: "2099-01-01T00:00:00.000Z", snoozedAt: at }),
          row("done", "a", at, { settledOverride: "settled", settledAt: at }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const envId = server.envId();
    const selected = () => server.environment().Local.SelectedThreadId;
    const order = () => server.runtime.select(sidebarLayout, server.environment()).Order;
    const take = () => commands.splice(0).map((sent) => [sent.ThreadId, sent.Command.Kind]);

    await server.runtime.dispatch(selectThread, envId, "a1");
    const next = adjacentThread(order(), "a1", "next");
    expect(next).toBe("a2");
    await server.runtime.dispatch(toggleSettleOpenThread, envId);
    expect(take()).toEqual([["a1", "settle"]]);
    expect(selected()).toBe(next);

    await server.runtime.dispatch(toggleShelf, envId, "Snoozed");
    await server.runtime.dispatch(toggleShelf, envId, "Settled");
    await server.runtime.dispatch(selectThread, envId, "b1");
    expect(order()).toEqual(["a1", "a2", "b1", "nap", "done"]);
    await server.runtime.dispatch(settleThread, envId, "b1");
    expect(take()).toEqual([["b1", "settle"]]);
    expect(selected()).toBe("a1");

    await server.runtime.dispatch(selectThread, envId, "done");
    await server.runtime.dispatch(toggleSettleOpenThread, envId);
    expect(take()).toEqual([["done", "unsettle"]]);
    expect(selected()).toBe("done");

    await server.runtime.dispatch(settleThread, envId, "a2");
    expect(take()).toEqual([["a2", "settle"]]);
    expect(selected()).toBe("done");

    await server.runtime.dispatch(selectThread, envId, "a1");
    refusal = "The thread received another run before settlement.";
    await server.runtime.dispatch(toggleSettleOpenThread, envId);
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to settle thread", Description: refusal },
    ]);
    expect(selected()).toBe("a1");
    refusal = null;

    await server.sendShell({
      kind: "thread.updated",
      sequence: 2,
      location: "active",
      thread: row("only", "lone", at),
    } as unknown as IWireShellItem);
    await server.runtime.dispatch(toggleProjectScope, envId, "lone");
    await server.runtime.dispatch(selectThread, envId, "only");
    await server.runtime.dispatch(toggleSettleOpenThread, envId);
    expect(take()).toEqual([["only", "settle"]]);
    expect(server.environment().Local.ThreadSessions[selected()!]?.NewThreadProjectId).toBe("lone");
  });

  it("settles several threads at once, moving the open one past the others being settled", async () => {
    const commands: { ThreadId: string; Command: { Kind: string } }[] = [];
    const server = await connect({
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: { Kind: string } }) => {
          if (effect.Command.Kind !== "visit") commands.push(effect);
        },
      },
    });
    const at = "2026-01-01T00:00:00.000Z";
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
        threads: [
          row("a1", "a", "2026-01-04T00:00:00.000Z"),
          row("a2", "a", "2026-01-03T00:00:00.000Z"),
          row("a3", "a", "2026-01-02T00:00:00.000Z"),
          row("done", "a", at, { settledOverride: "settled", settledAt: at }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const envId = server.envId();
    await server.runtime.dispatch(selectThread, envId, "a1");
    await server.runtime.dispatch(settleThreads, envId, ["a1", "a2", "done"]);
    expect(commands.map((sent) => [sent.ThreadId, sent.Command.Kind])).toEqual([
      ["a1", "settle"],
      ["a2", "settle"],
    ]);
    expect(server.environment().Local.SelectedThreadId).toBe("a3");
  });

  it("snoozes threads, moving on from the open one once it's snoozed, with one toast for a batch", async () => {
    const until = "2099-01-01T00:00:00.000Z";
    const at = "2026-01-01T00:00:00.000Z";
    const refused = new Set<string>();
    const sent: string[] = [];
    const server = await connect({
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: IThreadCommand }) => {
          if (effect.Command.Kind === "visit") return;
          if (refused.has(effect.ThreadId)) throw serverFailure(`${effect.ThreadId} is busy`);
          expect(effect.Command).toEqual({ Kind: "snooze", Until: until });
          sent.push(effect.ThreadId);
        },
      },
    });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
        threads: [
          row("a1", "a", "2026-01-05T00:00:00.000Z"),
          row("a2", "a", "2026-01-04T00:00:00.000Z"),
          row("a3", "a", "2026-01-03T00:00:00.000Z"),
          row("done", "a", at, { settledOverride: "settled", settledAt: at }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const envId = server.envId();
    const selected = () => server.environment().Local.SelectedThreadId;
    const snooze = (...ids: string[]) => server.runtime.dispatch(snoozeThreads, envId, ids, until);
    const toasts = () => server.takeToasts().map((toast) => [toast.Title, toast.Description]);

    await server.runtime.dispatch(selectThread, envId, "a1");
    await snooze("a3");
    expect(selected()).toBe("a1");
    await snooze("a1", "a2");
    expect(sent).toEqual(["a3", "a1", "a2"]);
    expect(selected()).toBe("a3");
    expect(toasts()).toEqual([]);

    refused.add("a3").add("a2");
    await snooze("a3");
    expect(selected()).toBe("a3");
    await snooze("a3", "a2");
    await snooze("a3", "a1", "a2");
    await snooze("a1", "a2");
    expect(toasts()).toEqual([
      ["Failed to snooze thread", "a3 is busy"],
      ["Failed to snooze threads", "a3 is busy"],
      ["Failed to snooze 2 threads", "a3 is busy"],
      ["Failed to snooze 1 thread", "a2 is busy"],
    ]);
    expect(selected()).toBe("a3");
  });

  it("moves past a next thread that another client settled, snoozed or deleted while the settle was pending", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    const later = (id: string, sequence: number, fields: Record<string, unknown>): IWireShellItem =>
      ({
        kind: "thread.updated",
        sequence,
        location: "active",
        thread: row(id, "a", `2026-01-0${7 - sequence}T00:00:00.000Z`, fields),
      }) as unknown as IWireShellItem;
    const server: ITestServer = await connect({
      commands: {
        threadCommand: async (effect: { ThreadId: string; Command: { Kind: string } }) => {
          if (effect.Command.Kind !== "settle" || effect.ThreadId !== "a1") return;
          await server.sendShell(later("a2", 2, { settledOverride: "settled", settledAt: at }));
          await server.sendShell(
            later("a3", 3, { snoozedUntil: "2099-01-01T00:00:00.000Z", snoozedAt: at }),
          );
          await server.sendShell({
            kind: "thread.removed",
            sequence: 4,
            threadId: "a4",
          } as unknown as IWireShellItem);
        },
      },
    });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
        threads: [
          row("a1", "a", "2026-01-06T00:00:00.000Z"),
          row("a2", "a", "2026-01-05T00:00:00.000Z"),
          row("a3", "a", "2026-01-04T00:00:00.000Z"),
          row("a4", "a", "2026-01-03T00:00:00.000Z"),
          row("a5", "a", "2026-01-02T00:00:00.000Z"),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const envId = server.envId();
    await server.runtime.dispatch(selectThread, envId, "a1");
    await server.runtime.dispatch(settleThread, envId, "a1");
    expect(server.environment().Local.SelectedThreadId).toBe("a5");
  });

  it("archives a thread, opening a new thread in its project when it was the open one", async () => {
    const commands: { ThreadId: string; Command: { Kind: string } }[] = [];
    let refusal: string | null = null;
    const server = await connect({
      commands: {
        threadCommand: (effect: { ThreadId: string; Command: { Kind: string } }) => {
          if (effect.Command.Kind === "visit") return;
          if (refusal !== null) throw serverFailure(refusal);
          commands.push(effect);
        },
      },
    });
    const at = "2026-01-01T00:00:00.000Z";
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
        threads: [row("a1", "a", at), row("a2", "a", at)],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const envId = server.envId();
    const selected = () => server.environment().Local.SelectedThreadId;
    await server.runtime.dispatch(selectThread, envId, "a1");

    await server.runtime.dispatch(archiveThread, envId, "a2");
    expect(selected()).toBe("a1");
    await server.runtime.dispatch(archiveThread, envId, "a1");
    expect(commands.map((sent) => [sent.ThreadId, sent.Command.Kind])).toEqual([
      ["a2", "archive"],
      ["a1", "archive"],
    ]);
    expect(server.environment().Local.ThreadSessions[selected()!]?.NewThreadProjectId).toBe("a");

    await server.runtime.dispatch(selectThread, envId, "a2");
    refusal = "Cannot archive while the provider is active.";
    await server.runtime.dispatch(archiveThread, envId, "a2");
    expect(selected()).toBe("a2");
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to archive thread", Description: refusal },
    ]);
  });

  it("settling, archiving, deleting or snoozing the thread under a page stays on the page", async () => {
    const server = await connect();
    const at = "2026-01-01T00:00:00.000Z";
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
        threads: [
          row("a1", "a", "2026-01-04T00:00:00.000Z"),
          row("a2", "a", "2026-01-03T00:00:00.000Z"),
          row("a3", "a", at),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const envId = server.envId();
    const local = () => server.environment().Local;
    const page = { Kind: "usage" } as const;
    await server.runtime.dispatch(selectThread, envId, "a1");
    await server.runtime.dispatch(openView, envId, page);
    const entries = server.address.history.entries.length;
    server.device.Opened.length = 0;

    await server.runtime.dispatch(threadCommand, envId, "a1", { Kind: "snooze", Until: at });
    expect(local()).toMatchObject({ View: page, SelectedThreadId: "a1" });

    await server.runtime.dispatch(settleThread, envId, "a1");
    expect(local()).toMatchObject({ View: page, SelectedThreadId: "a2" });
    expect(server.address).toMatchObject({ view: page, thread: "a2" });

    await server.runtime.dispatch(archiveThread, envId, "a2");
    expect(local().View).toEqual(page);
    expect(local().ThreadSessions[local().SelectedThreadId!]?.NewThreadProjectId).toBe("a");
    expect(server.address).toMatchObject({ view: page, newThreadIn: "a" });
    expect(server.address.history.entries).toHaveLength(entries);
    expect(server.device.Opened).toEqual([]);

    await server.runtime.dispatch(selectThread, envId, "a3");
    await server.runtime.dispatch(openView, envId, page);
    await server.runtime.dispatch(threadCommand, envId, "a3", { Kind: "delete" });
    expect(local()).toMatchObject({ View: page, SelectedThreadId: null });
  });

  it("regenerates titles under their own request ids, and toasts once the rows report them all", async () => {
    const sent: { ThreadId: string; CommandId: string; Command: IThreadCommand }[] = [];
    let refusal: string | null = null;
    const server = await connect({
      commands: {
        threadCommand: (effect: {
          ThreadId: string;
          CommandId: string;
          Command: IThreadCommand;
        }) => {
          if (effect.Command.Kind === "visit") return;
          if (refusal !== null && effect.ThreadId === "c") throw serverFailure(refusal);
          sent.push(effect);
        },
      },
    });
    const at = "2026-01-01T00:00:00.000Z";
    const busy = { requestId: "earlier", startedAt: at };
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "a", title: "Alpha", workspaceRoot: "/a" }],
        threads: [
          row("a", "a", at),
          row("b", "a", at),
          row("c", "a", at),
          row("busy", "a", at, { titleRegeneration: busy }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    refusal = "server said no";
    await server.runtime.dispatch(regenerateTitles, server.envId(), ["a", "b", "c", "busy"]);
    expect(sent.map((held) => held.ThreadId)).toEqual(["a", "b"]);
    for (const held of sent) {
      expect(held.Command).toEqual({ Kind: "regenerateTitle", RequestId: expect.any(String) });
    }
    expect(server.takeToasts()).toEqual([]);
    const requestOf = (id: string) =>
      (sent.find((held) => held.ThreadId === id)!.Command as { RequestId: string }).RequestId;
    const report = (sequence: number, id: string, status: string) =>
      server.sendShell({
        kind: "thread.updated",
        sequence,
        location: "active",
        thread: row(id, "a", at, {
          titleRegeneration: null,
          lastTitleRegeneration: { requestId: requestOf(id), status, completedAt: at },
        }),
      } as unknown as IWireShellItem);
    await report(2, "a", "unchanged");
    expect(server.takeToasts()).toEqual([]);
    await report(3, "b", "renamed");
    expect(server.takeToasts()).toEqual([
      {
        Kind: "error",
        Title: "Failed to regenerate 1 of 3 thread titles",
        Description: refusal,
      },
    ]);

    await server.runtime.dispatch(regenerateTitles, server.envId(), ["c"]);
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to regenerate thread title", Description: refusal },
    ]);
  });

  it("deletes the selected threads it can, with one toast for those the server refuses", async () => {
    const deleted: string[] = [];
    const server = await connect({
      commands: {
        threadCommand: ({ ThreadId, Command }: { ThreadId: string; Command: IThreadCommand }) => {
          if (Command.Kind !== "delete") return;
          if (ThreadId !== "b") throw serverFailure(`${ThreadId} is busy`);
          deleted.push(ThreadId);
        },
      },
    });
    await server.runtime.dispatch(deleteThreads, server.envId(), ["a", "b", "c"]);
    expect(deleted).toEqual(["b"]);
    expect(server.takeToasts()).toEqual([
      { Kind: "error", Title: "Failed to delete threads", Description: "a is busy" },
    ]);
    await server.runtime.dispatch(deleteThreads, server.envId(), ["b"]);
    expect(server.takeToasts()).toEqual([]);
  });

  it("folds working threads into the Working section, which holds a finished one for two seconds", async () => {
    const server = await connect({
      commands: { storeClientSettings: () => undefined },
      preferences: { ...storedPreferences, GroupByProject: false },
    });
    const read = () => server.runtime.select(sidebarLayout, server.environment());
    const ids = (list: { id: string }[]) => list.map((thread) => thread.id);
    const at = "1970-01-01T00:00:00.000Z";
    const running = row("busy", "p-1", at, {
      createdAt: at,
      status: "running",
      latestRunId: "run-1",
      activeRunId: "run-1",
    });
    expect(rowWorking({ ...running, pendingGuestMessageCount: 1 } as never, undefined)).toBe(false);
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/1" }],
        threads: [row("idle", "p-1", at, { createdAt: at }), running],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
    expect(ids(read().Sections.Working)).toEqual(["busy"]);
    expect(ids(read().Sections.Active)).toEqual(["idle"]);
    expect(read().Order).toEqual(["idle"]);
    await server.runtime.dispatch(toggleShelf, server.envId(), "Working");
    expect(read().Order).toEqual(["idle", "busy"]);

    server.device.Now = 1_000;
    await server.sendShell({
      kind: "thread.updated",
      sequence: 2,
      location: "active",
      thread: { ...running, status: "completed", activeRunId: null, latestRunCompletedAt: at },
    } as unknown as IWireShellItem);
    expect(ids(read().Sections.Working)).toEqual(["busy"]);
    expect(server.runtime.timers(server.shellId())).toMatchObject([{ action: "Shell/InboxGrace" }]);
    server.device.Now = 3_000;
    await fireTimer(server.runtime, server.shellId(), InboxGrace);
    expect(read().Sections.Working).toEqual([]);
    expect(ids(read().Sections.Active)).toEqual(["busy", "idle"]);
    expect(server.runtime.timers(server.shellId())).toEqual([]);

    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { sidebarWorkingShelfEnabled: false },
    });
    await server.sendShell({
      kind: "thread.updated",
      sequence: 3,
      location: "active",
      thread: { ...running, latestRunId: "run-2", activeRunId: "run-2" },
    } as unknown as IWireShellItem);
    expect(read().Sections.Working).toEqual([]);
    expect(ids(read().Sections.Active)).toEqual(["busy", "idle"]);
  });

  it("keeps this device's choices, restores them in a fresh client, and wakes snoozed rows on the clock", async () => {
    const first = await connect({ commands: { storeClientSettings: () => undefined } });
    const read = () => first.runtime.select(sidebarLayout, first.environment());
    await first.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [
          { id: "p-1", title: "One", workspaceRoot: "/1" },
          { id: "p-2", title: "Two", workspaceRoot: "/2" },
        ],
        threads: [
          row("t-1", "p-1", "2026-01-01T00:00:00.000Z"),
          row("t-2", "p-2", "2026-01-01T00:00:00.000Z"),
          row("nap", "p-2", "2026-01-01T00:00:00.000Z", {
            snoozedUntil: "1970-01-01T00:01:00.000Z",
            snoozedAt: "1970-01-01T00:00:00.000Z",
          }),
        ],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    expect(read().Order).toEqual(["t-1", "t-2"]);

    const envId = first.envId();
    await first.runtime.dispatch(setProjectHidden, envId, "p-1", true);
    await first.runtime.dispatch(toggleFolder, envId, "p-2");
    await first.runtime.dispatch(toggleProjectScope, envId, "p-2");
    await first.runtime.dispatch(writeSetting, envId, {
      Store: "client",
      Patch: { sidebarProjectSortOrder: "created_at" },
    });
    await first.runtime.dispatch(setPreferences, envId, { ProjectOrder: ["p-2", "p-1"] });
    await first.runtime.dispatch(setPreferences, envId, { SidebarCollapsed: true });
    await first.runtime.dispatch(setPreferences, envId, { SidebarWidth: 320 });
    await first.runtime.dispatch(setAppearanceMode, envId, "dark");
    const chosen: IPreferences = {
      ...storedPreferences,
      HiddenProjects: ["p-1"],
      ClosedFolders: ["p-2"],
      ProjectScope: ["p-2"],
      ProjectOrder: ["p-2", "p-1"],
      SidebarCollapsed: true,
      SidebarWidth: 320,
      AppearanceMode: "dark",
    };
    expect(first.device.Preferences).toEqual(chosen);
    expect(first.environment().Local.Preferences).toEqual(chosen);
    expect(read().Order).toEqual([]);
    await first.runtime.dispatch(toggleFolder, envId, "p-2");
    expect(read().Order).toEqual(["t-2"]);
    await first.runtime.dispatch(toggleProjectScope, envId, null);
    await first.runtime.dispatch(setProjectHidden, envId, "p-1", false);
    expect(read().Order).toEqual(["t-1", "t-2"]);
    await first.runtime.dispatch(writeSetting, envId, {
      Store: "client",
      Patch: { sidebarProjectSortOrder: "manual" },
    });
    expect(read().Order).toEqual(["t-2", "t-1"]);

    first.device.Now = 120_000;
    await first.runtime.dispatch(toggleShelf, envId, "Snoozed");
    expect(read().Order).toEqual(["t-2", "t-1", "nap"]);
    expect(read().Sections.Snoozed.map((thread) => thread.id)).toEqual(["nap"]);
    first.clock.changed();
    expect(read().Sections.Snoozed).toEqual([]);
    expect(read().Order).toEqual(["nap", "t-2", "t-1"]);

    const second = await connect({ preferences: chosen });
    expect(second.environment().Local.Preferences).toEqual(chosen);
    expect(second.environment().Local.Shelves.SnoozedOpen).toBe(false);
  });

  it("applies the color scheme from the mode and the system, and passes it to an open terminal", async () => {
    const server = await connect();
    const appearance = (SystemDark: boolean, Mode: IAppearanceMode | null = null) =>
      fireResource(server.runtime, server.envId(), "Device/Appearance", {
        SystemDark,
        Mode,
        Themes: null,
      });
    const scheme = () => server.runtime.select(colorScheme, server.environment());
    await appearance(true);
    await settled();
    expect(scheme()).toBe("dark");
    expect(server.device.Applied).toEqual(["dark"]);

    await server.runtime.dispatch(setAppearanceMode, server.envId(), "light");
    expect(scheme()).toBe("light");
    expect(server.device.Preferences.AppearanceMode).toBe("light");

    await server.runtime.dispatch(selectThread, server.envId(), THREAD_ID);
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "p-1", title: "One", workspaceRoot: "/1" }],
        threads: [],
        archivedThreads: [],
      },
    } as unknown as IWireShellItem);
    const projection = emptyProjection();
    await server.sendThread(
      snapshotOf({ ...projection, thread: { ...projection.thread, projectId: "p-1" } } as never, 1),
    );
    await server.runtime.dispatch(openTerminal, server.terminalId());
    expect(server.device.Schemes).toEqual(["light"]);

    // Another tab set the mode, so it's applied without being stored again.
    server.device.Preferences = { ...server.device.Preferences, AppearanceMode: "system" };
    await appearance(true, "dark");
    await settled();
    expect(server.environment().Local.Preferences.AppearanceMode).toBe("dark");
    expect(server.device.Preferences.AppearanceMode).toBe("system");
    expect(server.device.Applied.at(-1)).toBe("dark");
    expect(server.device.Schemes).toEqual(["light", "dark"]);
  });

  it("derives a row's status and how long it has been working", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const status = (extra: object, subagent?: "approval" | "user_input") =>
      sidebarStatus(row("t", "p", at, { latestRunId: "r", ...extra }) as never, subagent);
    expect(status({ status: "running" })).toBe("working");
    const holding = { pendingBackgroundTasks: [{ kind: "subagent", awaited: true }] };
    const unseen = { latestRunCompletedAt: at, lastVisitedAt: "2025-01-01" };
    expect(status({ status: "completed", ...unseen, ...holding })).toBe("done");
    expect(status({ status: "running", ...holding })).toBe("waiting");
    expect(status({ status: "running", blockedOnThreadWait: true })).toBe("waiting");
    expect(
      status({ status: "failed", pendingBackgroundTasks: [{ kind: "subagent", awaited: true }] }),
    ).toBe("failed");
    expect(status({ status: "running", latestRunId: null })).toBe("ready");
    expect(status({ status: "idle", latestRunId: null, activityRunStatus: "running" })).toBe(
      "working",
    );
    expect(status({ status: "running" }, "approval")).toBe("approval");
    expect(status({ status: "running" }, "user_input")).toBe("input");
    expect(
      status(
        { status: "running", pendingRuntimeRequest: { id: "r", kind: "user_input" } },
        "approval",
      ),
    ).toBe("approval");
    expect(status({ status: "completed", latestRunId: "r", lastVisitedAt: "2025-01-01" })).toBe(
      "done",
    );
    expect(status({ status: "running", pendingRuntimeRequest: { id: "r", kind: "command" } })).toBe(
      "approval",
    );
    expect(
      status({ status: "running", pendingRuntimeRequest: { id: "r", kind: "user_input" } }),
    ).toBe("input");
    expect(status({ status: "failed" })).toBe("failed");
    expect(
      status({ status: "failed", latestRunCompletedAt: at, lastVisitedAt: "2025-01-01" }),
    ).toBe("failed");
    expect(status({ status: "failed", latestRunCompletedAt: at, lastVisitedAt: at })).toBe("ready");
    expect(status({ status: "running", latestRunId: null, activeProviderThreadId: "pt" })).toBe(
      "ready",
    );
    expect(status({ status: "preparing" })).toBe("preparing");
    expect(
      activityAt(
        row("t", "p", at, {
          latestRunId: "r",
          latestUserMessageAt: "2026-01-01T10:00:00.000Z",
          latestRunCompletedAt: "2026-01-01T10:40:00.000Z",
        }) as never,
      ),
    ).toBe("2026-01-01T10:40:00.000Z");
    expect(
      status({ status: "completed", latestRunCompletedAt: at, lastVisitedAt: "2025-01-01" }),
    ).toBe("done");
    expect(status({ status: "completed", latestRunCompletedAt: at, lastVisitedAt: at })).toBe(
      "ready",
    );
    expect(status({ status: "completed", ...unseen, latestRunQuiet: true })).toBe("ready");
    for (const stopped of ["interrupted", "cancelled"]) {
      expect(status({ status: stopped, ...unseen })).toBe("ready");
    }

    const started = (extra: object) => workingStartedAt(row("t", "p", at, extra) as never);
    const run = "2026-01-01T01:00:00.000Z";
    expect(started({ latestRunId: "a", activityRunStartedAt: run })).toBe(run);
    expect(started({ latestRunId: "a", activityRunStartedAt: "not a time" })).toBeNull();
    expect(started({ activityRunStartedAt: run })).toBeNull();
    const live = { status: "running", activeRunId: "a", latestRunId: "a", latestRunStartedAt: run };
    expect(started(live)).toBe(run);
    expect(started({ ...live, latestRunId: "b" })).toBeNull();
    expect(started({ ...live, status: "completed" })).toBeNull();
  });
});

describe("work started by events", () => {
  it("asks for each project's favicon as its row arrives or its favicon source changes", async () => {
    const server = await connect();
    const project = (extra: Record<string, unknown> = {}) => ({
      id: "p-1",
      title: "One",
      workspaceRoot: "/root",
      ...extra,
    });
    const snapshot = (sequence: number, projects: unknown[]) =>
      ({
        kind: "snapshot",
        snapshot: { snapshotSequence: sequence, projects, threads: [], archivedThreads: [] },
      }) as unknown as IWireShellItem;
    const asked = () => server.device.Favicons.map((target) => [target.Cwd, target.FaviconPath]);

    await server.sendShell(
      snapshot(1, [
        project(),
        project({ id: "p-2", workspaceRoot: "/emoji", projectIcon: { kind: "emoji", emoji: "x" } }),
      ]),
    );
    expect(asked()).toEqual([["/root", null]]);
    await server.sendShell(snapshot(2, [project({ title: "Renamed" })]));
    expect(asked()).toEqual([["/root", null]]);
    await server.sendShell({
      kind: "project.updated",
      sequence: 3,
      project: project({ faviconPath: "icon.png" }),
    } as unknown as IWireShellItem);
    expect(asked()).toEqual([
      ["/root", null],
      ["/root", "icon.png"],
    ]);
  });
});
