import type { ScheduledTask } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  changeProject,
  EMPTY_TASK_DRAFT,
  type ITaskDraft,
  type ITaskSaveContext,
  scheduledRelativeLabel,
  scheduleLabel,
  taskDraft,
  taskInput,
  toDateTimeLocal,
} from "./scheduledTaskDraft";

const MODEL = { instanceId: "replay", model: "showcase" } as ScheduledTask["modelSelection"];

const savedTask = (more: Record<string, unknown> = {}) =>
  ({
    id: "task-1",
    title: "Nightly",
    prompt: "Check it",
    enabled: true,
    projectId: "project-1",
    threadId: null,
    sendMode: "queue",
    schedule: { type: "interval", everyMs: 900_000 },
    workspaceStrategy: { type: "worktree", baseRef: "develop", startFromOrigin: false },
    modelSelection: MODEL,
    runtimeMode: "full-access",
    interactionMode: "default",
    ...more,
  }) as unknown as ScheduledTask;

const signed = savedTask({
  schedule: {
    type: "webhook",
    signature: { header: "x-sig", encoding: "hex", prefix: "" },
    filters: [{ path: "body.action", op: "equals", value: "opened" }],
  },
  webhook: { hasSecret: true },
});

const context = (task: ScheduledTask | null, more: Partial<ITaskSaveContext> = {}) => ({
  Task: task,
  LiveTask: task,
  ProjectId: "project-1",
  Selection: MODEL,
  BaseRef: "main",
  OffersOnce: true,
  OffersThreadModes: true,
  OffersGateScripts: true,
  ManagedPolicy: undefined,
  ...more,
});

const filled = (more: Partial<ITaskDraft> = {}): ITaskDraft => ({
  ...EMPTY_TASK_DRAFT,
  title: " Nightly ",
  prompt: "Check it",
  projectId: "project-1",
  ...more,
});

const problemOf = (draft: ITaskDraft, given: ITaskSaveContext = context(null)) =>
  taskInput(draft, given).Problems?.map((held) => held.Title);

describe("what saving a task sends", () => {
  it("sends a new task without an id, and all seven days as no weekdays", () => {
    const weekdays = taskInput(filled(), context(null)).Input;
    expect(weekdays).toMatchObject({
      title: "Nightly",
      schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
      threadMode: "new_thread",
      workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
    });
    expect(weekdays).not.toHaveProperty("id");
    expect(weekdays).not.toHaveProperty("sendMode");
    const daily = taskInput(filled({ weekdays: [0, 1, 2, 3, 4, 5, 6] }), context(null)).Input;
    expect(daily?.schedule).toEqual({ type: "fixed_time", timeOfDay: "09:00" });
  });

  it("leaves out webhook filters and the secret that weren't edited", () => {
    const schedule = taskInput(taskDraft(signed), context(signed)).Input?.schedule;
    expect(schedule).toMatchObject({ signature: { header: "x-sig" } });
    expect(schedule).not.toHaveProperty("filters");
    expect(schedule).not.toHaveProperty("dedupe");
    expect(schedule).not.toHaveProperty("signature.secret");
  });

  it("sends filters in full once the task stopped being a webhook elsewhere", () => {
    const live = context(signed, { LiveTask: savedTask() });
    const draft = { ...taskDraft(signed), signatureSecret: "abc" };
    expect(taskInput(draft, live).Input?.schedule).toHaveProperty("filters");
    expect(problemOf(taskDraft(signed), live)).toEqual(["Signing secret is required"]);
  });

  it("says when a bound thread is let go", () => {
    const bound = savedTask({ threadId: "thread-1", threadMode: "continue" });
    const kept = taskInput(taskDraft(bound), context(bound)).Input;
    expect(kept).toMatchObject({ threadId: "thread-1", threadMode: "continue" });
    expect(kept).not.toHaveProperty("unbindThread");
    const freed = { ...taskDraft(bound), threadId: "", threadMode: "new_thread" as const };
    expect(taskInput(freed, context(bound)).Input).toMatchObject({
      threadId: null,
      unbindThread: true,
    });
  });

  it("leaves out fields an older server doesn't know", () => {
    const old = context(null, { OffersThreadModes: false, OffersGateScripts: false });
    const input = taskInput(filled({ gateScript: "true" }), old).Input;
    expect(input).not.toHaveProperty("threadMode");
    expect(input).not.toHaveProperty("gateScript");
  });

  it("keeps an unedited run time to the second", () => {
    const runAt = "2026-11-02T15:00:42.000Z";
    const once = savedTask({ schedule: { type: "once", runAt } });
    expect(taskInput(taskDraft(once), context(once)).Input?.schedule).toEqual({
      type: "once",
      runAt,
    });
  });

  it("names what stops a save", () => {
    expect(problemOf(filled({ prompt: " " }))).toEqual(["Scheduled task is incomplete"]);
    expect(problemOf(filled(), context(null, { Selection: null }))).toEqual([
      "Scheduled task is incomplete",
    ]);
    expect(problemOf(filled({ scheduleMode: "interval", intervalMinutes: "0.5" }))).toEqual([
      "Invalid interval",
    ]);
    expect(problemOf(filled({ scheduleMode: "once" }))).toEqual(["Invalid run time"]);
    const once = filled({ scheduleMode: "once", runAt: toDateTimeLocal(new Date(2030, 0, 1)) });
    expect(problemOf(once, context(null, { OffersOnce: false }))).toEqual([
      "Once is not available here",
    ]);
    expect(problemOf(filled({ workspaceMode: "existing_worktree" }))).toEqual([
      "Checkout path is required",
    ]);
    expect(
      problemOf(
        filled({ scheduleMode: "webhook", replayKey: "fixed", coalesceWindowSeconds: "5" }),
      ),
    ).toEqual(["Invalid webhook settings", "Invalid webhook settings"]);
  });
});

describe("changing a task's project", () => {
  it("drops the thread and base, and brings the saved ones back", () => {
    const bound = savedTask({
      threadId: "thread-1",
      threadMode: "continue",
      workspaceStrategy: { type: "root" },
    });
    const away = changeProject(taskDraft(bound), "project-2", bound);
    expect(away).toMatchObject({ threadId: "", workspaceMode: "worktree", baseRef: "" });
    expect(changeProject(away, "project-1", bound)).toMatchObject({
      threadId: "thread-1",
      workspaceMode: "root",
    });
  });
});

describe("schedule labels", () => {
  it("names the days a fixed time runs on", () => {
    const at = (weekdays?: number[]) =>
      scheduleLabel(
        { type: "fixed_time", timeOfDay: "09:05", ...(weekdays ? { weekdays } : {}) } as Parameters<
          typeof scheduleLabel
        >[0],
        "24-hour",
      );
    expect(at()).toBe("Daily at 09:05");
    expect(at([5, 4, 3, 2, 1])).toBe("Weekdays at 09:05");
    expect(at([6, 0])).toBe("Sun, Sat at 09:05");
  });

  it("counts down to the next run", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    const after = (minutes: number) =>
      scheduledRelativeLabel(new Date(now + minutes * 60_000).toISOString(), now);
    expect(after(0.5)).toBe("in under a minute");
    expect(after(45)).toBe("in 45m");
    expect(after(180)).toBe("in 3h");
    expect(after(60 * 72)).toBe("in 3d");
    expect(scheduledRelativeLabel(null, now)).toBe("Not scheduled");
  });
});
