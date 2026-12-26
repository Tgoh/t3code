import { action, type ActionGenerator, createTestRuntime } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IWireThreadShell } from "./Infrastructure/wire";
import {
  canMarkUnread,
  heldRows,
  holdRows,
  type IShell,
  isSnoozed,
  rowConnection,
  sidebarStatus,
  splitsWorking,
  subagentRequests,
  threadWorking,
} from "./Shell";

const AT = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-01T01:00:00.000Z";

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
  const plan = { interactionMode: "plan", hasActionableProposedPlan: true };
  const asked = (kind: string) => ({ pendingRuntimeRequest: { id: "q", kind, createdAt: AT } });
  const AGENTS = ["preparing", "working", "waiting", "reconnecting", "offline"];

  it.each([
    ["setting up", { status: "preparing" }, true],
    ["running", {}, true],
    ["waiting on another thread", { blockedOnThreadWait: true }, true],
    ["waiting on its background work", background, true],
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
