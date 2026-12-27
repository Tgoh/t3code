import { describe, expect, it } from "vite-plus/test";

import type { IWireProjection, IWireThreadShell } from "./Infrastructure/wire";
import {
  compactElapsed,
  type ILineageInput,
  phaseStatus,
  sideAgent,
  threadLineage,
} from "./lineage";
import { thread } from "./testing/threadFixture";

type ISubagent = IWireProjection["subagents"][number];

function shell(
  id: string,
  parentThreadId: string | null,
  createdAt: string,
  options: {
    Relationship?: "fork" | "subagent";
    SideChat?: boolean;
    Run?: boolean;
    Status?: string;
    Extra?: Record<string, unknown>;
  } = {},
): IWireThreadShell {
  return {
    ...thread(id),
    title: `Thread ${id}`,
    createdAt,
    status: options.Status ?? "completed",
    activityRunStatus: null,
    lineage: {
      rootThreadId: parentThreadId ?? id,
      parentThreadId,
      relationshipToParent: parentThreadId === null ? null : (options.Relationship ?? "fork"),
      ...(options.SideChat ? { sideChat: true } : {}),
    },
    forkedFrom:
      options.Run && parentThreadId !== null
        ? { type: "run", threadId: parentThreadId, runId: "run-1" }
        : null,
    ...options.Extra,
  } as unknown as IWireThreadShell;
}

function subagent(
  id: string,
  childThreadId: string | null,
  status: string,
  extra: Record<string, unknown> = {},
): ISubagent {
  return {
    id,
    threadId: "current",
    childThreadId,
    status,
    title: null,
    prompt: `Prompt ${id}`,
    startedAt: "2026-06-20T00:00:00.000Z",
    completedAt: status === "running" ? null : "2026-06-20T00:01:30.000Z",
    updatedAt: "2026-06-20T00:01:30.000Z",
    ...extra,
  } as unknown as ISubagent;
}

function lineage(input: Partial<ILineageInput> & { thread: ILineageInput["thread"] }) {
  return threadLineage({ subagents: [], contextTransfers: [], shells: [], titles: null, ...input });
}

const rowsOf = (
  rows: ReadonlyArray<{ ThreadId: string; Relation: string; Title: string | null }>,
) => rows.map((row) => [row.ThreadId, row.Relation, row.Title]);

describe("threadLineage", () => {
  it("lists the parent first, then forks newest first, with side chats in their own group", () => {
    const current = shell("current", "parent", "2026-06-20T00:00:00.000Z", { Run: true });
    const result = lineage({
      thread: current as never,
      shells: [
        shell("parent", null, "2026-06-19T00:00:00.000Z"),
        current,
        shell("older-fork", "current", "2026-06-21T00:00:00.000Z"),
        shell("newer-fork", "current", "2026-06-22T00:00:00.000Z"),
        shell("side", "current", "2026-06-24T00:00:00.000Z", { SideChat: true }),
      ],
    });
    expect(rowsOf(result.Related)).toEqual([
      ["parent", "parent", "Thread parent"],
      ["newer-fork", "fork", "Thread newer-fork"],
      ["older-fork", "fork", "Thread older-fork"],
    ]);
    expect(rowsOf(result.SideChats)).toEqual([["side", "sideChat", "Thread side"]]);
    expect(result.Related[0]?.MergeTarget).toBe(true);
    expect(result.Related[1]?.MergeTarget).toBe(false);
  });

  it("keeps a parent the shell has dropped, untitled, and asks for its title", () => {
    const current = shell("current", "gone", "2026-06-20T00:00:00.000Z", { Run: true });
    const result = lineage({ thread: current as never, shells: [current] });
    expect(result.Related).toMatchObject([{ ThreadId: "gone", Relation: "parent", Title: null }]);
    expect(result.Lookup).toEqual(["gone"]);
  });

  it("titles a dropped parent from the lookup, and drops it once the lookup says it's deleted", () => {
    const current = shell("current", "gone", "2026-06-20T00:00:00.000Z", { Run: true });
    expect(
      lineage({ thread: current as never, shells: [current], titles: { gone: "Old parent" } })
        .Related,
    ).toMatchObject([{ ThreadId: "gone", Title: "Old parent" }]);
    expect(lineage({ thread: current as never, shells: [current], titles: {} }).Related).toEqual(
      [],
    );
  });

  it("splits subagents into running and previous, and counts the running ones", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      subagents: [
        subagent("a-run", "child-run", "running"),
        subagent("a-done", "child-done", "completed", { title: "Subagent: Review" }),
        subagent("a-failed", "child-failed", "failed"),
        subagent("a-inline", null, "running"),
      ],
      shells: [
        current,
        shell("child-run", "current", "2026-06-20T00:02:00.000Z", {
          Relationship: "subagent",
          Status: "running",
          Extra: { activityRunStatus: "running" },
        }),
        shell("child-done", "current", "2026-06-20T00:03:00.000Z", { Relationship: "subagent" }),
      ],
    });
    expect(rowsOf(result.Active)).toEqual([["child-run", "subagent", "Thread child-run"]]);
    expect(rowsOf(result.Previous)).toEqual([
      ["child-done", "subagent", "Thread child-done"],
      // The idle child the shell left out takes the task's own title.
      ["child-failed", "subagent", "Prompt a-failed"],
    ]);
    expect(result.Previous.map((row) => row.Status)).toEqual(["completed", "failed"]);
    // One child thread running, plus one task running inline with no thread.
    expect(result.Running).toBe(2);
    expect(result.Related).toEqual([]);
    expect(result.Lookup).toEqual([]);
  });

  it("cuts an untitled task's long prompt at a grapheme", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const prompt = `${"a".repeat(75)}👍🏽 and more words after the cut`;
    const result = lineage({
      thread: current as never,
      subagents: [subagent("a", "child", "completed", { prompt })],
      shells: [current],
    });
    expect(result.Previous[0]?.Title).toBe(`${"a".repeat(75)}...`);
  });

  it("strips the subagent prefix from a subagent's title", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      subagents: [subagent("a", "child", "completed", { title: "Subagent: Review the diff" })],
      shells: [current],
    });
    expect(result.Previous[0]?.Title).toBe("Review the diff");
  });

  it("times a finished task, and follows a newer run in its child thread", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      subagents: [subagent("a", "child", "completed")],
      shells: [
        current,
        shell("child", "current", "2026-06-20T00:00:00.000Z", {
          Relationship: "subagent",
          Status: "running",
          Extra: {
            activityRunStatus: "running",
            activityRunStartedAt: "2026-06-20T01:00:00.000Z",
            latestRunRequestedAt: "2026-06-20T01:00:00.000Z",
          },
        }),
      ],
    });
    expect(result.Active[0]?.Agent).toEqual({
      Status: "running",
      StartedAt: "2026-06-20T01:00:00.000Z",
      CompletedAt: null,
    });
  });

  it("follows a child run that started after the task finished, though it was requested before", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      subagents: [subagent("a", "child", "completed")],
      shells: [
        current,
        shell("child", "current", "2026-06-20T00:00:00.000Z", {
          Relationship: "subagent",
          Extra: {
            latestRunId: "run-2",
            latestRunRequestedAt: "2026-06-20T00:01:00.000Z",
            latestRunStartedAt: "2026-06-20T00:02:00.000Z",
            latestRunCompletedAt: "2026-06-20T00:03:00.000Z",
          },
        }),
      ],
    });
    expect(result.Previous[0]?.Agent).toEqual({
      Status: "completed",
      StartedAt: "2026-06-20T00:02:00.000Z",
      CompletedAt: "2026-06-20T00:03:00.000Z",
    });
  });

  it("normalises a child run's status", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      subagents: [subagent("a", "child", "completed")],
      shells: [
        current,
        shell("child", "current", "2026-06-20T00:00:00.000Z", {
          Relationship: "subagent",
          Extra: {
            activityRunStatus: "in_progress",
            activityRunStartedAt: "2026-06-20T01:00:00.000Z",
          },
        }),
      ],
    });
    expect(result.Active[0]?.Agent?.Status).toBe("running");
  });

  it("shows a parked agent as waiting, with no elapsed time", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      subagents: [subagent("a", "child", "idle", { parked: true })],
      shells: [current],
    });
    const row = [...result.Active, ...result.Previous][0];
    expect(row?.Status).toBe("waiting");
    expect(row?.Agent).toBeNull();
  });

  it("takes a child's newest task when several ran in it", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      subagents: [
        subagent("newer", "child", "completed", {
          startedAt: "2026-06-20T02:00:00.000Z",
          completedAt: "2026-06-20T02:05:00.000Z",
          updatedAt: "2026-06-20T02:05:00.000Z",
        }),
        subagent("older", "child", "completed"),
      ],
      shells: [current],
    });
    expect(result.Previous[0]?.Agent).toMatchObject({
      StartedAt: "2026-06-20T02:00:00.000Z",
      CompletedAt: "2026-06-20T02:05:00.000Z",
    });
  });

  it("lists a current subagent thread's parent as its parent agent", () => {
    const current = shell("current", "owner", "2026-06-20T00:00:00.000Z", {
      Relationship: "subagent",
    });
    const result = lineage({
      thread: current as never,
      shells: [shell("owner", null, "2026-06-19T00:00:00.000Z"), current],
    });
    expect(rowsOf(result.Related)).toEqual([["owner", "parentAgent", "Thread owner"]]);
    expect(result.Related[0]?.MergeTarget).toBe(false);
  });

  it("lists context transfers with the related threads", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const result = lineage({
      thread: current as never,
      contextTransfers: [
        { sourceThreadId: "current", targetThreadId: "elsewhere", status: "completed" } as never,
      ],
      shells: [current, shell("elsewhere", null, "2026-06-21T00:00:00.000Z")],
    });
    expect(rowsOf(result.Related)).toEqual([["elsewhere", "transfer", "Thread elsewhere"]]);
  });

  it("hides a transfer to a thread the shell lacks until the lookup answers or fails", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const input = {
      thread: current as never,
      contextTransfers: [
        { sourceThreadId: "current", targetThreadId: "gone", status: "completed" } as never,
      ],
      shells: [current],
    };
    expect(lineage({ ...input, titles: null }).Related).toEqual([]);
    expect(lineage({ ...input, titles: null }).Lookup).toEqual(["gone"]);
    expect(rowsOf(lineage({ ...input, titles: "failed" }).Related)).toEqual([
      ["gone", "transfer", null],
    ]);
    expect(rowsOf(lineage({ ...input, titles: { gone: "Gone" } }).Related)).toEqual([
      ["gone", "transfer", "Gone"],
    ]);
  });

  it("lists a task delegated to a linked environment by its status", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const remoteChild = { environmentId: "env-2", threadId: "there", label: "Laptop" };
    const result = lineage({
      thread: current as never,
      subagents: [
        subagent("r-run", null, "running", { remoteChild, title: "Remote task" }),
        subagent("r-done", null, "completed", { remoteChild: { ...remoteChild, threadId: "x" } }),
      ],
      shells: [current],
    });
    expect(result.Active).toMatchObject([
      { ThreadId: "there", Relation: "remote", Title: "Remote task", Remote: "Laptop" },
    ]);
    expect(result.Previous).toMatchObject([{ ThreadId: "x", Relation: "remote" }]);
    expect(result.Running).toBe(1);
  });

  it("names a workflow's row after the workflow, takes its status and groups its agents", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const task = (status: string) =>
      subagent("flow", "child", status, {
        origin: "provider_native",
        driver: "claudeAgent",
        workflow: {
          name: "Audit",
          phases: [{ index: 0, title: "Scan" }],
          agents: [
            { index: 0, label: "One", state: "completed", phaseIndex: 0 },
            { index: 1, label: "Two", state: "running", phaseIndex: 0 },
          ],
        },
      });
    const child = shell("child", "current", "2026-06-20T00:01:00.000Z", {
      Relationship: "subagent",
    });
    const input = { thread: current as never, shells: [current, child] };
    const running = lineage({ ...input, subagents: [task("running")] });
    expect(running.Active).toMatchObject([{ Title: "Audit", Status: "running", Stop: "workflow" }]);
    const phase = running.Active[0]!.Workflow!.phases[0]!;
    expect(phase.members.map((member) => member.title)).toEqual(["One", "Two"]);
    expect(phaseStatus(phase)).toBe("running");
    const done = lineage({ ...input, subagents: [task("completed")] });
    expect(done.Previous).toMatchObject([{ Title: "Audit", Stop: null }]);
  });

  it("offers a stop only for a live task the server can stop by itself", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const stopOf = (status: string, extra: Record<string, unknown>) =>
      lineage({
        thread: current as never,
        shells: [current],
        subagents: [subagent("task", "child", status, { title: "Task", ...extra })],
      });
    const native = {
      origin: "provider_native",
      driver: "claudeAgent",
      runId: "run-1",
      nativeTaskRef: { strength: "strong", nativeId: "native" },
    };
    const active = (extra: Record<string, unknown>) => stopOf("running", extra).Active[0]!.Stop;
    expect(active({ origin: "app_owned" })).toBe("subagent");
    expect(active({ origin: "app_owned", startedAt: null })).toBeNull();
    expect(active(native)).toBe("subagent");
    expect(active({ ...native, driver: "codex" })).toBeNull();
    expect(active({ ...native, runId: null })).toBeNull();
    expect(
      active({ ...native, nativeTaskRef: { strength: "weak", nativeId: "native" } }),
    ).toBeNull();
    expect(stopOf("completed", { origin: "app_owned" }).Previous[0]!.Stop).toBeNull();
  });

  it("names the linked thread that delegated this one", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z", {
      Extra: {
        delegatedFrom: { environmentId: "env-2", threadId: "there", title: "Plan" },
        linkOrigin: { label: "Laptop" },
      },
    });
    expect(lineage({ thread: current as never, shells: [current] }).DelegatedFrom).toEqual({
      Title: "Plan",
      Label: "Laptop",
    });
  });

  it("collapses follow-ups to one linked thread into one row, where the live task wins", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const remoteChild = { environmentId: "env-2", threadId: "there", label: "Laptop" };
    const result = lineage({
      thread: current as never,
      subagents: [
        subagent("first", null, "completed", { remoteChild, title: "First" }),
        subagent("follow-up", null, "running", {
          remoteChild,
          title: "Follow-up",
          startedAt: "2026-06-20T00:05:00.000Z",
        }),
        subagent("newest-done", null, "completed", {
          remoteChild,
          title: "Newest done",
          startedAt: "2026-06-20T00:09:00.000Z",
          updatedAt: "2026-06-20T00:10:00.000Z",
        }),
      ],
      shells: [current],
    });
    expect(result.Active).toMatchObject([{ ThreadId: "there", Title: "Follow-up" }]);
    expect(result.Previous).toEqual([]);
    expect(result.Running).toBe(1);
    expect(result.Active[0]?.Agent).toEqual({
      Status: "running",
      StartedAt: "2026-06-20T00:05:00.000Z",
      CompletedAt: null,
    });
  });

  it("shows the newest of finished follow-ups to one linked thread", () => {
    const current = shell("current", null, "2026-06-20T00:00:00.000Z");
    const remoteChild = { environmentId: "env-2", threadId: "there", label: "Laptop" };
    const result = lineage({
      thread: current as never,
      subagents: [
        subagent("newer", null, "completed", {
          remoteChild,
          title: "Newer",
          startedAt: "2026-06-20T00:09:00.000Z",
        }),
        subagent("older", null, "completed", { remoteChild, title: "Older" }),
      ],
      shells: [current],
    });
    expect(result.Previous).toMatchObject([{ ThreadId: "there", Title: "Newer" }]);
  });
});

describe("sideAgent", () => {
  const child = (status: string, activityRunStatus: string | null, creationSource = "mcp") =>
    shell("child", "current", "2026-06-20T00:00:00.000Z", {
      Relationship: "subagent",
      Status: status,
      Extra: {
        creationSource,
        activityRunStatus,
        activityRunStartedAt: activityRunStatus === null ? null : "2026-06-20T00:10:00.000Z",
        latestRunRequestedAt: "2026-06-20T00:10:00.000Z",
        latestRunStartedAt: "2026-06-20T00:10:00.000Z",
        latestRunCompletedAt: activityRunStatus === null ? "2026-06-20T00:11:00.000Z" : null,
      },
    });
  const read = (held: IWireThreadShell, siblings: ISubagent[], shown = true) =>
    sideAgent({
      thread: held as never,
      shell: shown ? held : undefined,
      runs: [],
      siblings,
    });

  it("stops a running task through the thread that started it", () => {
    const held = read(child("running", "running"), [
      subagent("task", "child", "running", { origin: "app_owned" }),
    ]);
    expect(held.Agent.Status).toBe("running");
    expect(held.Stop).toEqual({ Kind: "subagent", ThreadId: "current", SubagentId: "task" });
  });

  it("follows a finished task's thread into a newer run, and stops that run itself", () => {
    const held = read(child("running", "running"), [
      subagent("task", "child", "completed", { origin: "app_owned" }),
    ]);
    expect(held.Agent).toEqual({
      Status: "running",
      StartedAt: "2026-06-20T00:10:00.000Z",
      CompletedAt: null,
    });
    expect(held.Stop).toEqual({ Kind: "subagent", ThreadId: "child", SubagentId: null });
  });

  it("reads the thread's own run when its parent isn't open, and offers no stop once it's done", () => {
    expect(read(child("completed", null), [])).toEqual({
      Task: null,
      Agent: {
        Status: "completed",
        StartedAt: "2026-06-20T00:10:00.000Z",
        CompletedAt: "2026-06-20T00:11:00.000Z",
      },
      Stop: null,
    });
  });

  it("offers no stop for a provider's own subagent the server can't stop", () => {
    const held = read(
      child("idle", null, "provider"),
      [subagent("task", "child", "running", { origin: "provider_native", driver: "codex" })],
      false,
    );
    expect(held.Agent.Status).toBe("running");
    expect(held.Stop).toBeNull();
  });
});

describe("compactElapsed", () => {
  it("reads seconds, minutes, then hours and minutes, then whole hours", () => {
    expect(compactElapsed(59_000)).toBe("59s");
    expect(compactElapsed(59 * 60_000)).toBe("59m");
    expect(compactElapsed(65 * 60_000)).toBe("1h 05m");
    expect(compactElapsed(599 * 60_000)).toBe("9h 59m");
    expect(compactElapsed(600 * 60_000)).toBe("10h");
  });
});
