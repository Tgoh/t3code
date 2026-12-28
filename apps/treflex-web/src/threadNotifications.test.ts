import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { selectThread } from "./Environment";
import type { IWireShellItem, IWireThreadShell } from "./Infrastructure/wire";
import { toggleProjectScope } from "./Preferences";
import { chooseNotificationMode, writeSetting } from "./Settings";
import { connect, ENV } from "./testing/server";
import {
  alertMode,
  emptyNotifyGate,
  nextRelease,
  notificationStatus,
  notificationTitle,
  observeNotifications,
  observeVisits,
  pauseNotifications,
  releaseNotifications,
  threadNotificationTag,
} from "./threadNotifications";

const AT = "2026-01-01T00:00:00.000Z";
const DONE_AT = "2026-01-01T00:05:00.000Z";

const thread = (overrides: Record<string, unknown> = {}) =>
  ({
    id: "t-1",
    projectId: "p-1",
    title: "Fix the build",
    status: "running",
    latestRunId: "run-1",
    activeRunId: "run-1",
    latestRunCompletedAt: null,
    updatedAt: AT,
    archivedAt: null,
    pendingRuntimeRequest: null,
    lineage: { rootThreadId: "t-1", parentThreadId: null, relationshipToParent: null },
    ...overrides,
  }) as unknown as IWireThreadShell;

const completed = (overrides: Record<string, unknown> = {}) =>
  thread({ status: "completed", activeRunId: null, latestRunCompletedAt: DONE_AT, ...overrides });

const request = (id: string, kind = "command_approval") => ({
  pendingRuntimeRequest: { id, kind, createdAt: AT },
});

function track() {
  const gate = emptyNotifyGate();
  return {
    gate,
    see: (threads: IWireThreadShell[], now = 0, subagents = {}) =>
      observeNotifications(gate, threads, subagents, now).map((note) => [note.ThreadId, note.Kind]),
  };
}

describe("which thread transitions notify", () => {
  it("stays quiet on the first sighting, then notifies a run that completes", () => {
    const { see } = track();
    expect(see([completed()])).toEqual([]);
    expect(see([thread({ latestRunId: "run-2", activeRunId: "run-2" })])).toEqual([]);
    expect(
      see([completed({ latestRunId: "run-2", latestRunCompletedAt: "2026-01-01T00:09:00.000Z" })]),
    ).toEqual([["t-1", "completion"]]);
  });

  it("notifies each completion once", () => {
    const { see } = track();
    see([thread()]);
    expect(see([completed()])).toEqual([["t-1", "completion"]]);
    expect(see([completed({ title: "Renamed" })])).toEqual([]);
  });

  it("notifies an approval, a question and a failure as needing input", () => {
    const { see } = track();
    see([thread()]);
    expect(see([thread(request("req-1"))])).toEqual([["t-1", "input"]]);
    expect(see([thread(request("req-2", "user_input"))])).toEqual([["t-1", "input"]]);
    expect(see([thread({ status: "failed", activeRunId: null })])).toEqual([["t-1", "input"]]);
  });

  it("notifies a wait on work only the user can finish as needing input", () => {
    const { see } = track();
    see([thread()]);
    const waiting = thread({
      pendingBackgroundTasks: [
        { taskId: "login", kind: "command", awaited: true, needsUserAction: true },
      ],
    });
    expect(see([waiting])).toEqual([["t-1", "input"]]);
    expect(see([waiting])).toEqual([]);
    expect(notificationTitle(notificationStatus("input", waiting, undefined))).toBe("Input needed");
  });

  it("announces a request once by its id, even when queued runs move the latest run", () => {
    const { see } = track();
    see([thread()]);
    expect(see([thread(request("req-1"))])).toEqual([["t-1", "input"]]);
    expect(see([thread({ ...request("req-1"), latestRunId: "run-2" })])).toEqual([]);
  });

  it("notifies a subagent's approval on its listed parent, and nothing for the subagent", () => {
    const { see } = track();
    const child = thread({
      id: "child",
      lineage: { rootThreadId: "t-1", parentThreadId: "t-1", relationshipToParent: "subagent" },
    });
    see([thread(), child]);
    expect(see([thread(), child], 0, { "t-1": "approval" })).toEqual([["t-1", "input"]]);
  });

  it.each([
    ["an archived thread", { archivedAt: AT }],
    ["a stopped run", { latestRunStopRequested: true }],
    ["a scheduled check that said nothing", { latestRunQuiet: true }],
    ["a snoozed thread", { snoozedUntil: "2099-01-01T00:00:00.000Z", snoozedAt: AT }],
  ])("stays quiet when %s completes", (_label, change) => {
    const { see } = track();
    see([thread(change)], Date.parse(DONE_AT));
    expect(see([completed(change)], Date.parse(DONE_AT))).toEqual([]);
  });

  it("waits out the grace after a background wake before announcing it", () => {
    const { gate, see } = track();
    see([thread()], 0);
    expect(see([completed({ latestRunBackgroundWake: true })], 1_000)).toEqual([]);
    expect(nextRelease(gate)).toBe(6_000);
    expect(releaseNotifications(gate, 5_999)).toEqual([]);
    expect(releaseNotifications(gate, 6_000).map((note) => note.Kind)).toEqual(["completion"]);
    expect(nextRelease(gate)).toBeNull();
  });

  it("drops a held background wake when a new run starts", () => {
    const { gate, see } = track();
    see([thread()], 0);
    see([completed({ latestRunBackgroundWake: true })], 1_000);
    see([thread({ latestRunId: "run-2", activeRunId: "run-2" })], 2_000);
    expect(nextRelease(gate)).toBeNull();
  });

  it("restarts a paused grace on the next sighting", () => {
    const { gate, see } = track();
    see([thread()], 0);
    see([completed({ latestRunBackgroundWake: true })], 1_000);
    pauseNotifications(gate);
    expect(nextRelease(gate)).toBeNull();
    see([completed({ latestRunBackgroundWake: true })], 10_000);
    expect(nextRelease(gate)).toBe(15_000);
  });

  it("forgets threads that leave the shell", () => {
    const { gate, see } = track();
    see([thread()]);
    observeVisits(gate, [thread({ lastVisitedAt: AT })]);
    see([]);
    expect(gate).toEqual(emptyNotifyGate());
  });

  it("stays quiet for threads outside the sidebar's project filter, even once it's cleared", () => {
    const gate = emptyNotifyGate();
    const see = (threads: IWireThreadShell[], scope: ReadonlySet<string>) =>
      observeNotifications(gate, threads, {}, 0, scope).map((note) => note.Kind);
    see([thread()], new Set(["p-2"]));
    expect(see([completed()], new Set(["p-2"]))).toEqual([]);
    expect(see([thread(request("req-1"))], new Set(["p-2"]))).toEqual([]);
    expect(see([thread(request("req-1"))], new Set())).toEqual([]);
    expect(see([thread(request("req-2"))], new Set(["p-1"]))).toEqual(["input"]);
  });
});

describe("Only when needed", () => {
  it("silences sounds and system notifications for finished turns only", () => {
    expect(alertMode("notifications-and-sound", "completion", true)).toBe("off");
    expect(alertMode("notifications-and-sound", "input", true)).toBe("notifications-and-sound");
    expect(alertMode("sound", "completion", false)).toBe("sound");
  });
});

describe("visits on another client", () => {
  it("reports a thread whose visit moved on since it was last seen", () => {
    const gate = emptyNotifyGate();
    expect(observeVisits(gate, [thread({ lastVisitedAt: AT })])).toEqual([]);
    expect(observeVisits(gate, [thread({ lastVisitedAt: AT })])).toEqual([]);
    expect(observeVisits(gate, [thread({ lastVisitedAt: DONE_AT })])).toEqual(["t-1"]);
    expect(observeVisits(gate, [thread({ lastVisitedAt: DONE_AT })])).toEqual([]);
  });

  it("reports a first visit to a thread it already knew", () => {
    const gate = emptyNotifyGate();
    observeVisits(gate, [thread()]);
    expect(observeVisits(gate, [thread({ lastVisitedAt: AT })])).toEqual(["t-1"]);
  });
});

describe("what a notification says", () => {
  it.each([
    ["completion", completed(), "Thread completed"],
    ["input", thread(request("req-1")), "Approval needed"],
    ["input", thread(request("req-1", "user_input")), "Input needed"],
    ["input", thread({ status: "failed" }), "Thread failed"],
    ["input", thread({ status: "failed", lastErrorClass: "usage_limit" }), "Usage limit reached"],
    ["input", thread({ pendingGuestMessageCount: 1 }), "Guest request"],
  ] as const)("titles %s for %s", (kind, shell, title) => {
    expect(notificationTitle(notificationStatus(kind, shell, undefined))).toBe(title);
  });

  it("tags a thread with a short hash Windows keeps", () => {
    expect(threadNotificationTag("env-1", "t-1")).toMatch(/^[0-9a-f]{16}$/);
    expect(threadNotificationTag("env-1", "t-1")).not.toBe(threadNotificationTag("env-1", "t-2"));
  });
});

describe("thread notifications", () => {
  const at = "2026-01-01T00:00:00.000Z";
  const shellRow = (status: string, extra: object = {}) => ({
    id: "t-1",
    projectId: "p-1",
    updatedAt: at,
    createdAt: at,
    title: "Fix the build",
    status,
    latestRunId: "run-1",
    activeRunId: status === "running" ? "run-1" : null,
    latestRunCompletedAt: status === "running" ? null : "2026-01-01T00:05:00.000Z",
    activeProviderThreadId: null,
    pendingRuntimeRequest: null,
    lineage: { rootThreadId: "t-1", parentThreadId: null, relationshipToParent: null },
    ...extra,
  });
  const update = (sequence: number, thread: object) =>
    ({ kind: "thread.updated", sequence, location: "active", thread }) as unknown as IWireShellItem;

  it("announce a finished run from the shell's status events, skip what a reconnect replays, and open the thread on a click", async () => {
    const server = await connect({
      commands: {
        storeClientSettings: () => undefined,
        chooseNotificationMode: () => "granted",
      },
    });
    expect(server.device.NotifyModes).toEqual(["off"]);
    await server.sendShell(update(1, shellRow("running")));
    await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
    await server.sendShell(update(2, shellRow("completed")));
    expect(server.device.Notified).toEqual([]);
    await server.sendShell(update(3, shellRow("running", { latestRunId: "run-2" })));

    expect(
      await server.runtime.dispatch(chooseNotificationMode, server.envId(), "notifications"),
    ).toBeNull();
    expect(server.environment().Local.ClientSettings?.notificationMode).toBe("notifications");
    expect(server.device.NotifyModes).toEqual(["off", "notifications"]);
    await server.sendShell(
      update(4, shellRow("completed", { latestRunCompletedAt: "2026-01-01T00:09:00.000Z" })),
    );
    expect(server.device.Notified).toEqual([
      {
        ThreadId: "t-1",
        Kind: "completion",
        Status: "completion",
        Title: "Thread completed",
        Body: "Fix the build",
        Tag: threadNotificationTag(ENV, "t-1"),
        InApp: false,
        Viewing: false,
      },
    ]);

    await server.dropShell();
    const done = shellRow("completed", { latestRunCompletedAt: "2026-01-01T00:09:00.000Z" });
    await server.sendShell(
      update(5, {
        ...done,
        pendingRuntimeRequest: { id: "req-1", kind: "command_approval", createdAt: at },
      }),
    );
    await server.sendShell(update(6, done));
    await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
    expect(server.device.Notified).toHaveLength(1);

    await fireResource(server.runtime, server.envId(), "Notify/Device", { Opened: "t-1" });
    expect(server.environment().Local.SelectedThreadId).toBe("t-1");
  });

  it("announce with In-app notifications on alone, saying the status and whether the thread is on screen", async () => {
    const server = await connect({ commands: { storeClientSettings: () => undefined } });
    await server.sendShell(update(1, shellRow("running")));
    await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { inAppNotificationsEnabled: true },
    });
    expect(server.device.InApp).toEqual([false, true]);
    await server.sendShell(update(2, shellRow("failed")));
    await server.runtime.dispatch(selectThread, server.envId(), "t-1");
    await server.sendShell(update(3, shellRow("completed", { latestRunId: "run-2" })));
    expect(
      server.device.Notified.map((note) => [note.Title, note.Status, note.InApp, note.Viewing]),
    ).toEqual([
      ["Thread failed", "failed", true, false],
      ["Thread completed", "completion", true, true],
    ]);
    expect(server.device.Opened).toEqual(["t-1"]);
  });

  it("close a visited thread's notifications, skip threads outside the project filter, and pass Only when needed on", async () => {
    const server = await connect({ commands: { storeClientSettings: () => undefined } });
    const project = (id: string) => ({ id, title: id, workspaceRoot: `/${id}` });
    await server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [project("p-1"), project("p-2")],
        threads: [shellRow("running")],
      },
    } as unknown as IWireShellItem);
    await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { inAppNotificationsEnabled: true },
    });
    await server.sendShell(update(2, shellRow("running", { lastVisitedAt: at })));
    expect(server.device.Visited).toEqual(["t-1"]);

    await server.runtime.dispatch(toggleProjectScope, server.envId(), "p-1");
    expect(server.device.Filtered).toEqual([["t-1"]]);
    await server.runtime.dispatch(toggleProjectScope, server.envId(), null);
    await server.runtime.dispatch(toggleProjectScope, server.envId(), "p-2");
    expect(server.device.Filtered).toEqual([["t-1"], []]);
    await server.sendShell(update(3, shellRow("failed", { lastVisitedAt: at })));
    expect(server.device.Notified).toEqual([]);
    await server.runtime.dispatch(toggleProjectScope, server.envId(), null);
    await server.sendShell(update(4, shellRow("running", { latestRunId: "run-2" })));
    await server.sendShell(update(5, shellRow("failed", { latestRunId: "run-2" })));
    expect(server.device.Notified.map((note) => note.Title)).toEqual(["Thread failed"]);

    await server.runtime.dispatch(writeSetting, server.envId(), {
      Store: "client",
      Patch: { notificationsOnlyWhenNeeded: true },
    });
    expect(server.device.OnlyWhenNeeded.at(-1)).toBe(true);
  });

  it("keep a mode picked while the browser is still asking about another", async () => {
    let allow!: () => void;
    const server = await connect({
      commands: {
        storeClientSettings: () => undefined,
        chooseNotificationMode: (effect: { Mode: string }) =>
          effect.Mode === "sound"
            ? "granted"
            : new Promise((resolve) => {
                allow = () => resolve("granted");
              }),
      },
    });
    const asked = server.runtime.dispatch(chooseNotificationMode, server.envId(), "notifications");
    await settled();
    await server.runtime.dispatch(chooseNotificationMode, server.envId(), "sound");
    allow();
    await asked;
    await settled();
    expect(server.environment().Local.ClientSettings?.notificationMode).toBe("sound");
    expect(server.device.NotifyModes).toEqual(["off", "sound"]);
  });

  it("keep the mode when the browser refuses to notify, and say why", async () => {
    const server = await connect({
      commands: {
        storeClientSettings: () => undefined,
        chooseNotificationMode: () => "denied",
      },
    });
    expect(
      await server.runtime.dispatch(chooseNotificationMode, server.envId(), "notifications"),
    ).toMatch(/^Allow notifications in your browser/);
    expect(server.environment().Local.ClientSettings?.notificationMode).toBeUndefined();
    expect(server.device.NotifyModes).toEqual(["off"]);
  });
});
