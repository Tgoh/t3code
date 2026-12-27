import { describe, expect, it } from "vite-plus/test";

import { droppedThreadsText, mentionItems, mentionThreads } from "./composerMentions";
import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IWireProject, IWireThreadShell } from "./Infrastructure/wire";

const thread = (id: string, title: string, extra: object = {}) =>
  ({
    id,
    title,
    projectId: "p-1",
    branch: null,
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
    latestUserMessageAt: null,
    archivedAt: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ...extra,
  }) as unknown as IWireThreadShell;

const project = (id: string, title: string, workspaceRoot: string) =>
  ({ id, title, workspaceRoot, archivedAt: null }) as unknown as IWireProject;

const provider = (instanceId: string, status: string) =>
  ({
    instanceId,
    driver: "opencode",
    displayName: `Open ${instanceId}`,
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    status,
    models: [],
  }) as unknown as IWireServerConfig["providers"][number];

const OFFERED = ["main", "broken"].map((instanceId) => ({
  InstanceId: instanceId,
  Name: instanceId,
  Models: [
    { Slug: "login/one", Name: "Login One", SubProvider: "Login", IsDefault: true },
    { Slug: "login-old", Name: "Login Old", IsDefault: false, IsLegacy: true },
  ],
}));

const listed = (
  threads: IWireThreadShell[],
  query: string,
  projects: IWireProject[] = [],
  providers: IWireServerConfig["providers"] = [],
) =>
  mentionItems({
    threads: mentionThreads(threads, "env-1"),
    projects,
    providers,
    offered: OFFERED,
    environmentId: "env-1",
    threadId: "own",
    query,
    now: Date.parse("2026-06-01T00:00:00.000Z"),
  });

describe("mentionItems", () => {
  it("lists matching threads, usable models, then projects, and nothing for a bare @", () => {
    const threads = [thread("t-1", "Fix the login page"), thread("t-2", "Unrelated")];
    const projects = [project("p-1", "Login service", "C:\\code\\login")];
    const providers = [provider("main", "ready"), provider("broken", "error")];
    expect(listed(threads, "login", projects, providers)).toEqual([
      {
        Id: "thread:env-1:t-1",
        Kind: "thread",
        Label: "Fix the login page",
        Description: "Thread",
        Insert: "[Fix the login page](t3-thread://v2/env-1/t-1) ",
      },
      {
        Id: "model:main:login/one",
        Kind: "model",
        Label: "One",
        Description: "Login",
        Insert: "model:main/login/one ",
        Driver: "opencode",
      },
      {
        Id: "project:env-1:p-1",
        Kind: "directory",
        Label: "Login service",
        Description: "C:\\code\\login",
        Insert: expect.stringMatching(/^\[login\]\(.+\) $/),
      },
    ]);
    expect(listed(threads, "", projects, providers)).toEqual([]);
  });

  it("leaves out the composer's own thread, archived ones and subagents", () => {
    const threads = [
      thread("own", "login"),
      thread("gone", "login", { archivedAt: "2026-05-02T00:00:00.000Z" }),
      thread("agent", "login", {
        lineage: { rootThreadId: "own", parentThreadId: "own", relationshipToParent: "subagent" },
      }),
      thread("t-1", "login"),
    ];
    expect(listed(threads, "login").map((item) => item.Id)).toEqual(["thread:env-1:t-1"]);
  });

  it("offers its own side chats, but no other thread's, and follows a row archived in place", () => {
    const side = (id: string, parent: string) =>
      thread(id, "login", {
        latestUserMessageAt: "2026-05-02T00:00:00.000Z",
        lineage: { rootThreadId: parent, parentThreadId: parent, sideChat: true },
      });
    const mine = side("mine", "own");
    const threads = [mine, side("theirs", "t-9")];
    expect(listed(threads, "login")).toMatchObject([
      { Id: "thread:env-1:mine", Description: "Side chat" },
    ]);
    (mine as { archivedAt: string | null }).archivedAt = "2026-05-03T00:00:00.000Z";
    expect(listed(threads, "login")).toEqual([]);
  });
});

describe("dropped threads", () => {
  it("adds the links a pick would insert, apart from the text before them", () => {
    const threads = [
      { Id: "t-1", Title: "Fix the login page" },
      { Id: "t-2", Title: "Docs" },
    ];
    const links =
      "[Fix the login page](t3-thread://v2/env-1/t-1) [Docs](t3-thread://v2/env-1/t-2) ";
    expect(droppedThreadsText("env-1", "", threads)).toBe(links);
    expect(droppedThreadsText("env-1", "Compare", threads)).toBe(` ${links}`);
  });
});
