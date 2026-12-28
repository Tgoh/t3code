import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { openSideThread } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openPullRequest, openPullRequests } from "./LinkedPullRequests";
import { subagentsOffered } from "./ProactivePanels";
import { shownSurface } from "./RightPanel";
import { openView } from "./Settings";
import { configSnapshot, connect, type IStoredDrafts, replayProvider } from "./testing/server";
import { emptyProjection, run, snapshotOf, THREAD_ID, thread } from "./testing/threadFixture";
import { openSubagents, toggleRightPanel } from "./ThreadSession";

const AT = "2026-01-01T00:00:00.000Z";

const link = (number: number) => ({
  host: "github.com",
  repository: "acme/app",
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  source: "manual",
  linkedAt: AT,
  stack: null,
  snapshot: null,
});

const agent = (id: string, status = "running") => ({
  id,
  threadId: THREAD_ID,
  runId: "run-1",
  childThreadId: `child-${id}`,
  origin: "app_owned",
  driver: "claudeAgent",
  providerInstanceId: "claudeAgent",
  status,
  title: null,
  prompt: "Look",
  model: null,
  result: null,
  progress: null,
  startedAt: AT,
  completedAt: status === "running" ? null : AT,
  updatedAt: AT,
});

const file = (path: string, additions = 1) => ({ path, kind: "modified", additions, deletions: 0 });

const checkpoint = (runId: string, files: object[], status = "ready") => ({
  id: `checkpoint-${runId}`,
  threadId: THREAD_ID,
  runId,
  appRunOrdinal: 1,
  status,
  files,
});

const THREE_FILES = [file("a"), file("b"), file("c")];

interface IWork {
  runs?: object[];
  subagents?: object[];
  checkpoints?: object[];
}

async function opened(
  work: IWork,
  {
    enabled = true,
    sheet = false,
    repo = true,
    row = {},
    stored,
  }: {
    enabled?: boolean;
    sheet?: boolean;
    repo?: boolean | null;
    row?: object;
    stored?: IStoredDrafts;
  } = {},
) {
  const unread = () => {
    throw serverFailure("Not read here.");
  };
  const server = await connect({
    ...(stored === undefined ? {} : { stored }),
    commands: {
      storedClientSettings: () => ({
        ...DEFAULT_CLIENT_SETTINGS,
        proactivePanelsEnabled: enabled,
      }),
      panelIsSheet: () => sheet,
      threadCommand: () => {},
      threadFamily: () => ({ SnapshotSequence: 1, Threads: [] }),
      threadDiff: () => ({ Diff: "patch", Repositories: [] }),
      branchDiff: unread,
      pullRequestSummary: unread,
      pullRequestDetail: unread,
      pullRequestActivity: unread,
      listBranches: () => ({ Refs: [], NextCursor: null, Total: 0 }),
      delay: () => {},
    } as never,
  });
  let sequence = 0;
  const sendRow = async (extra: object) => {
    await server.sendShell({
      kind: "thread.updated",
      sequence: (sequence += 1),
      location: "active",
      thread: { ...thread(), pullRequests: [], ...extra },
    } as unknown as IWireShellItem);
    await settled();
  };
  const send = async (next: IWork) => {
    await server.sendThread(
      snapshotOf({ ...emptyProjection(), ...next } as never, (sequence += 1)),
    );
    await settled();
  };
  const sendStatus = async (isRepo: boolean) => {
    await fireResource(server.runtime, server.session().Details!, "Details/Status", {
      WorkingTree: "a",
      BranchChanges: null,
      IsRepo: isRepo,
      RefName: isRepo ? "main" : null,
    });
    await settled();
  };
  const then = async (sent: Promise<unknown>) => {
    await sent;
    await settled();
  };
  await server.sendConfig(configSnapshot([replayProvider()]));
  await server.sendShell({
    kind: "project.updated",
    sequence: (sequence += 1),
    project: { id: thread().projectId, title: "App", workspaceRoot: "/app" },
  } as unknown as IWireShellItem);
  await sendRow(row);
  await then(server.open());
  await send(work);
  if (repo !== null) await sendStatus(repo);
  const { runtime } = server;
  const right = () => server.session().Panels.Right;
  return {
    server,
    send,
    sendRow,
    sendStatus,
    shown: () => shownSurface(right())?.Kind ?? null,
    tabs: () => right().Surfaces.map((surface) => surface.Kind),
    closeFront: () => then(server.closeFront()),
    openSide: (threadId: string) =>
      then(runtime.dispatch(openSideThread, server.envId(), threadId, "primary")),
    toggle: () => then(runtime.dispatch(toggleRightPanel, server.sessionId())),
    openSubagents: () => then(runtime.dispatch(openSubagents, server.sessionId())),
    openPullRequests: () => then(runtime.dispatch(openPullRequests, server.sessionId())),
    view: (view: Parameters<typeof openView>[1]) =>
      then(runtime.dispatch(openView, server.environment().$Id, view)),
  };
}

const RUNNING = [run("run-1", 1, "running")];
const DONE = [run("run-1", 1)];

describe("opening the panel for a turn's changes", () => {
  const finished = { runs: DONE, checkpoints: [checkpoint("run-1", THREE_FILES)] };

  it("opens nothing with the setting off", async () => {
    const app = await opened(finished, { enabled: false });
    expect(app.tabs()).toEqual([]);
    await app.send({ ...finished, subagents: [agent("a")] });
    await app.sendRow({ pullRequests: [link(1)] });
    expect(app.tabs()).toEqual([]);
  });

  it.each([
    ["three files", THREE_FILES, "diff"],
    ["fifty lines", [file("a", 50)], "diff"],
    ["two small files", [file("a"), file("b", 48)], null],
  ])("weighs %s", async (_name, files, shown) => {
    const app = await opened({ runs: RUNNING });
    expect(app.shown()).toBeNull();
    await app.send({ runs: DONE, checkpoints: [checkpoint("run-1", files)] });
    expect(app.shown()).toBe(shown);
  });

  it("waits for the turn's checkpoint, and for whether the folder is a repository", async () => {
    const app = await opened({ runs: RUNNING }, { repo: null });
    await app.send({ runs: DONE });
    expect(app.shown()).toBeNull();
    await app.send(finished);
    expect(app.shown()).toBeNull();
    await app.sendStatus(true);
    expect(app.shown()).toBe("diff");
  });

  it("leaves the panel alone once the person chose a tab during the turn", async () => {
    const app = await opened({ runs: RUNNING });
    await app.toggle();
    await app.toggle();
    await app.send(finished);
    expect(app.shown()).toBeNull();
  });

  it("offers the next turn again after a choice in the last one", async () => {
    const app = await opened({ runs: RUNNING });
    await app.openSubagents();
    await app.closeFront();
    await app.send({ runs: DONE });
    const next = [...DONE, run("run-2", 2, "running")];
    await app.send({ runs: next });
    await app.send({
      runs: [...DONE, run("run-2", 2)],
      checkpoints: [checkpoint("run-2", THREE_FILES)],
    });
    expect(app.shown()).toBe("diff");
  });

  it("doesn't offer the same turn again after it's closed, revisited or reloaded", async () => {
    const app = await opened(finished);
    expect(app.shown()).toBe("diff");
    await app.closeFront();
    await app.view({ Kind: "settings", Page: "general" });
    await app.view(null);
    expect(app.shown()).toBeNull();
    const reloaded = await opened(finished, { stored: app.server.stored });
    expect(reloaded.shown()).toBeNull();
  });

  it("opens nothing where the panel would cover the chat", async () => {
    const app = await opened(finished, { sheet: true });
    expect(app.tabs()).toEqual([]);
  });

  it("stays shut for a folder that isn't a repository", async () => {
    const app = await opened(finished, { repo: false });
    expect(app.shown()).toBeNull();
  });
});

describe("opening the panel for pull requests", () => {
  it("opens the list for several, and not the turn's changes", async () => {
    const app = await opened(
      { runs: DONE, checkpoints: [checkpoint("run-1", THREE_FILES)] },
      { row: { pullRequests: [link(1), link(2)] } },
    );
    expect(app.tabs()).toEqual(["pullRequests"]);
  });

  it("opens one linked pull request in its own tab", async () => {
    const app = await opened(
      { runs: RUNNING },
      {
        row: {
          pullRequests: [link(1)],
          linkedPullRequest: {
            projectId: thread().projectId,
            repository: "acme/app",
            number: 1,
            url: link(1).url,
          },
        },
      },
    );
    expect(app.tabs()).toEqual(["pullRequest"]);
    await app.closeFront();
    await app.sendRow({ pullRequests: [link(1)], title: "Renamed" });
    expect(app.tabs()).toEqual([]);
  });
});

describe("a pull request tab on the thread's linked pull request", () => {
  const linkedTo = (number: number) => ({
    pullRequests: [link(number)],
    linkedPullRequest: {
      projectId: thread().projectId,
      repository: "acme/app",
      number,
      url: link(number).url,
    },
  });
  const linkedTab = async (opens: number) => {
    const app = await opened({ runs: DONE }, { enabled: false, row: linkedTo(1) });
    const { runtime } = app.server;
    const { Url, Reference } = placed(opens);
    await runtime.dispatch(openPullRequest, app.server.sessionId(), Reference, Url, false);
    await settled();
    return app;
  };
  const placed = (number: number) => ({
    Url: link(number).url,
    Reference: {
      ProjectId: thread().projectId,
      Host: "github.com",
      Repository: "acme/app",
      Number: number,
    },
  });
  const front = (app: Awaited<ReturnType<typeof opened>>) => {
    const shown = shownSurface(app.server.session().Panels.Right);
    return shown?.Kind === "pullRequest" ? shown.Panel.Reference.Number : null;
  };
  const NEXT = [...DONE, run("run-2", 2, "running")];

  it("moves to the one that replaces it in a later turn, with the setting off", async () => {
    const app = await linkedTab(1);
    await app.send({ runs: NEXT });
    await app.sendRow(linkedTo(2));
    expect(front(app)).toBe(2);
  });

  it("stays where the person put it since the turn began", async () => {
    const app = await linkedTab(1);
    await app.sendRow(linkedTo(2));
    expect(front(app)).toBe(1);
  });

  it("stays on a pull request the thread wasn't linked to", async () => {
    const app = await linkedTab(7);
    await app.send({ runs: NEXT });
    await app.sendRow(linkedTo(2));
    expect(front(app)).toBe(7);
  });
});

describe("opening the panel for subagents", () => {
  it("puts working subagents ahead of pull requests, which follow once they finish", async () => {
    const app = await opened(
      { runs: RUNNING, subagents: [agent("a")] },
      { row: { pullRequests: [link(1), link(2)] } },
    );
    expect(app.tabs()).toEqual(["subagents"]);
    await app.send({ runs: RUNNING, subagents: [agent("a", "completed")] });
    expect(app.tabs()).toEqual(["subagents", "pullRequests"]);
  });

  it("opens a closed panel again only for a subagent that has just started", async () => {
    const app = await opened({ runs: RUNNING, subagents: [agent("a")] });
    await app.closeFront();
    await app.send({ runs: RUNNING, subagents: [agent("a", "completed")] });
    expect(app.shown()).toBeNull();
    await app.send({ runs: RUNNING, subagents: [agent("a", "completed"), agent("b")] });
    expect(app.shown()).toBe("subagents");
  });

  it.each([
    ["behind a side thread with a message box", "agent", "thread"],
    ["over one that can only be read", "provider", "subagents"],
  ])("opens %s", async (_name, creationSource, shown) => {
    const app = await opened({ runs: DONE });
    await app.sendRow({
      ...thread("side"),
      creationSource,
      lineage: {
        rootThreadId: THREAD_ID,
        parentThreadId: THREAD_ID,
        relationshipToParent: "subagent",
      },
    });
    await app.openSide("side");
    expect(app.shown()).toBe("thread");
    await app.send({ runs: [...DONE, run("run-2", 2, "running")], subagents: [agent("a")] });
    expect(app.tabs()).toEqual(["thread", "subagents"]);
    expect(app.shown()).toBe(shown);
  });

  it("doesn't cover a tab the person opened during the turn", async () => {
    const app = await opened({ runs: RUNNING }, { row: { pullRequests: [] } });
    await app.openPullRequests();
    await app.send({ runs: RUNNING, subagents: [agent("a")] });
    expect(app.tabs()).toEqual(["pullRequests"]);
  });

  it("knows a subagent by any of its records", () => {
    expect(subagentsOffered("one,thread:a", "one|thread:a")).toBe(true);
    expect(subagentsOffered("one", "one|thread:a")).toBe(true);
    expect(subagentsOffered("one", "one|thread:a,two")).toBe(false);
    expect(subagentsOffered(undefined, "one")).toBe(false);
  });
});
