import { settled } from "treflex";
import { expect, it } from "vite-plus/test";

import type { IEnvironment } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";
import { canDropOnFolder, moveDestinations, moveThread } from "./moveThread";
import { connect } from "./testing/server";

const config = {
  environment: { capabilities: { threadWorkspaceMoves: true } },
  scratchWorkspaceRoot: "/scratch",
} as unknown as IEnvironment["Replica"]["Config"];

const project = (id: string, more: object = {}) =>
  ({
    id,
    title: id,
    workspaceRoot: `/code/${id}`,
    archivedAt: null,
    ...more,
  }) as unknown as IWireProject;

const row = (more: object = {}) =>
  ({
    id: "thread",
    projectId: "alpha",
    status: "idle",
    latestRunId: null,
    activeRunId: null,
    worktreePath: null,
    lineage: { rootThreadId: "thread", parentThreadId: null, relationshipToParent: null },
    ...more,
  }) as unknown as IWireThreadShell;

it("a folder takes one idle thread from another project", () => {
  const beta = project("beta");
  const takes = (held: IWireThreadShell[], onto: IWireProject | undefined = beta, by = config) =>
    canDropOnFolder(by, held, onto);
  expect(takes([row()])).toBe(true);
  expect(takes([row(), row({ id: "other" })])).toBe(false);
  expect(takes([row({ projectId: "beta" })])).toBe(false);
  expect(takes([row({ status: "running", latestRunId: "run", activeRunId: "run" })])).toBe(false);
  expect(takes([row({ lineage: { relationshipToParent: "subagent" } })])).toBe(false);
  expect(takes([row()], project("beta", { archivedAt: "2026-01-01T00:00:00.000Z" }))).toBe(false);
  expect(takes([row()], project("chats", { workspaceRoot: "/scratch" }))).toBe(false);
  expect(takes([row()], beta, null)).toBe(false);
});

it("offers the matching projects, and a thread's own only while it works in a worktree", () => {
  const projects = {
    alpha: project("alpha"),
    beta: project("beta"),
    old: project("old", { archivedAt: "2026-01-01T00:00:00.000Z" }),
    chats: project("chats", { workspaceRoot: "/scratch" }),
  };
  const offered = (thread: IWireThreadShell, search = "") =>
    moveDestinations(config, projects, thread, search).map(({ id }) => id);
  expect(offered(row())).toEqual(["beta"]);
  expect(offered(row({ worktreePath: "/trees/one" }))).toEqual(["alpha", "beta"]);
  expect(offered(row(), " CODE/be ")).toEqual(["beta"]);
  expect(offered(row(), "alpha")).toEqual([]);
});

it("answers why the server refused a move, and null once it has moved", async () => {
  const sent: unknown[] = [];
  const server = await connect({
    commands: {
      moveThread: ({ ThreadId, Destination }) => {
        if (sent.length === 1) throw serverFailure("Wait for the turn to finish.");
        sent.push([ThreadId, Destination]);
      },
    },
  });
  const move = () =>
    server.runtime.dispatch(moveThread, server.envId(), "thread", { ProjectId: "beta" });
  expect(await move()).toBeNull();
  expect(await move()).toBe("Wait for the turn to finish.");
  await settled();
  expect(sent).toEqual([["thread", { ProjectId: "beta" }]]);
});
