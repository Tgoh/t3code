import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { draftCards } from "./Drafts";
import { deleteThreads, projectCommand, selectThread, threadCommand } from "./Environment";
import { goHome, homeState, pickDraftProject, startWithoutProject } from "./homeDraft";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openPromptLink } from "./linkedPrompt";
import { openView } from "./Settings";
import { configSnapshot, connect, type IStoredDrafts, replayProvider } from "./testing/server";
import { send, setDraft, startingThread } from "./ThreadSession";

const project = (id: string) => ({ id, title: id, workspaceRoot: `/${id}`, scripts: [] });

const row = (id: string, projectId: string, day: number, extra: object = {}) => ({
  id,
  projectId,
  title: id,
  status: "completed",
  latestRunId: "run-1",
  pendingRuntimeRequest: null,
  createdAt: `2026-01-0${day}T00:00:00.000Z`,
  updatedAt: `2026-01-0${day}T00:00:00.000Z`,
  latestUserMessageAt: `2026-01-0${day}T00:00:00.000Z`,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  ...extra,
});

const THREADS = [row("a1", "a", 1), row("a2", "a", 2), row("b1", "b", 3), row("b2", "b", 4)];

const shellSnapshot = (projects: object[], threads: object[]) =>
  ({
    kind: "snapshot",
    snapshot: { snapshotSequence: 1, projects, threads, archivedThreads: [] },
  }) as unknown as IWireShellItem;

const SYNCHRONIZED = { kind: "synchronized" } as IWireShellItem;

async function open(
  options: {
    address?: string | null;
    projects?: object[];
    threads?: object[];
    stored?: IStoredDrafts;
    scratch?: () => string | Promise<string>;
    threadCommand?: () => void | Promise<void>;
    startTurn?: () => void | Promise<void>;
    /** Leaves the shell unsynchronized. */
    waits?: boolean;
  } = {},
) {
  const stored = options.stored ?? { Drafts: new Map(), Files: new Map() };
  const server = await connect({
    address: options.address ?? null,
    stored,
    commands: {
      projectCommand: () => {},
      threadCommand: options.threadCommand ?? (() => {}),
      startTurn: options.startTurn ?? (() => {}),
      scratchProject: options.scratch ?? (() => "scratch"),
    } as never,
  });
  const snapshot = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      environment: { capabilities: {} },
      scratchWorkspaceRoot: "/scratch",
    },
  } as never);
  await server.sendShell(
    shellSnapshot(options.projects ?? [project("a"), project("b")], options.threads ?? THREADS),
  );
  if (options.waits !== true) await server.sendShell(SYNCHRONIZED);
  await settled();
  const envId = server.envId();
  const local = () => server.environment().Local;
  const shown = () => local().SelectedThreadId;
  const { runtime } = server;
  const finish = async <T>(work: Promise<T>) => {
    const result = await work;
    await settled();
    return result;
  };
  return {
    server,
    stored,
    envId,
    local,
    shown,
    finish,
    runtime,
    draft: () => server.session(shown() ?? ""),
    state: () => runtime.select(homeState, server.environment()),
    cards: () => runtime.select(draftCards, server.environment()).map((card) => card.ThreadId),
    type: (text: string) => finish(runtime.dispatch(setDraft, server.sessionId(shown()!), text)),
    select: (id: string) => finish(runtime.dispatch(selectThread, envId, id)),
    pick: (id: string, holdsMore = false) =>
      finish(runtime.dispatch(pickDraftProject, envId, shown()!, id, holdsMore)),
  };
}

describe("landing", () => {
  it("opens a new thread in the project last written to, in place of the bare address", async () => {
    const app = await open();
    expect(app.draft()).toMatchObject({ Draft: "", NewThreadProjectId: "b" });
    expect(app.server.address.newThreadIn).toBe("b");
    expect(app.server.address.history.entries).toHaveLength(1);
    expect(app.cards()).toEqual([]);
  });

  it("waits for the server's own list of projects", async () => {
    const app = await open({ waits: true });
    expect(app.shown()).toBeNull();
    expect(app.state()).toBeNull();
    await app.finish(app.server.sendShell(SYNCHRONIZED));
    expect(app.draft().NewThreadProjectId).toBe("b");
  });

  it("leaves a thread or page opened while the projects were loading", async () => {
    const app = await open({ waits: true });
    await app.select("a1");
    await app.finish(app.server.sendShell(SYNCHRONIZED));
    expect(app.shown()).toBe("a1");

    const settings = await open({ waits: true });
    await settings.finish(
      settings.runtime.dispatch(openView, settings.envId, { Kind: "settings", Page: "general" }),
    );
    await settings.finish(settings.server.sendShell(SYNCHRONIZED));
    expect(settings.shown()).toBeNull();
    expect(settings.local().View).toMatchObject({ Kind: "settings" });
    await settings.finish(settings.runtime.dispatch(openView, settings.envId, null));
    expect(settings.draft().NewThreadProjectId).toBe("b");
  });

  it("leaves a prompt link's thread alone", async () => {
    const app = await open({ waits: true });
    const link = app.runtime.dispatch(openPromptLink, app.envId, "/new?prompt=hello");
    await app.finish(app.server.sendShell(SYNCHRONIZED));
    await app.finish(link);
    expect(app.draft().Draft).toBe("hello");
  });

  it("opens the same draft again after a reload", async () => {
    const first = await open();
    const again = await open({ address: first.shown(), stored: first.stored });
    expect(again.shown()).toBe(first.shown());
    expect(Object.keys(again.local().ThreadSessions)).toHaveLength(1);
  });

  it("offers a way to start with no projects, and lands once one arrives", async () => {
    const app = await open({ projects: [], threads: [] });
    expect(app.shown()).toBeNull();
    expect(app.state()).toBe("noProjects");
    await app.finish(app.server.sendShell(shellSnapshot([project("a")], [])));
    await app.finish(app.server.sendShell(SYNCHRONIZED));
    expect(app.draft().NewThreadProjectId).toBe("a");
  });

  it("falls to the no-projects page as the last project goes", async () => {
    const app = await open({ projects: [project("a")], threads: [] });
    await app.finish(app.runtime.dispatch(projectCommand, app.envId, "a", { Kind: "delete" }));
    expect(app.state()).toBe("noProjects");
    await app.finish(app.server.sendShell(shellSnapshot([], [])));
    await app.finish(app.server.sendShell(SYNCHRONIZED));
    expect(app.shown()).toBeNull();
    expect(app.state()).toBe("noProjects");
  });
});

describe("deleting the open thread", () => {
  const remove = (app: Awaited<ReturnType<typeof open>>, id: string) =>
    app.finish(app.runtime.dispatch(threadCommand, app.envId, id, { Kind: "delete" } as never));

  it("shows the newest thread left in its project, replacing the address", async () => {
    const app = await open();
    await app.select("a1");
    const before = app.server.address.history.entries.length;
    await remove(app, "a1");
    expect(app.shown()).toBe("a2");
    expect(app.server.address.thread).toBe("a2");
    expect(app.server.address.history.entries).toHaveLength(before);
  });

  it("passes over settled threads and the others going with it", async () => {
    const settledOne = row("a3", "a", 3, { settledOverride: "settled" });
    const app = await open({ threads: [...THREADS, settledOne] });
    await app.select("a1");
    await app.finish(app.runtime.dispatch(deleteThreads, app.envId, ["a1", "a2"]));
    expect(app.draft()).toMatchObject({ Draft: "", NewThreadProjectId: "b" });
  });

  it("leaves someone who has moved on where they are", async () => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const app = await open({ threadCommand: () => answered });
    await app.select("a1");
    const removing = remove(app, "a1");
    await app.runtime.dispatch(selectThread, app.envId, "b1");
    answer();
    await removing;
    expect(app.shown()).toBe("b1");
  });
});

describe("the home button", () => {
  it("opens the landing draft, and does nothing when that's open and empty", async () => {
    const app = await open();
    const home = app.shown();
    await app.finish(app.runtime.dispatch(goHome, app.envId));
    expect(app.shown()).toBe(home);
    expect(app.server.address.history.entries).toHaveLength(1);
    await app.select("a1");
    await app.finish(app.runtime.dispatch(goHome, app.envId));
    expect(app.shown()).toBe(home);
  });
});

describe("sending the new thread's message", () => {
  it("counts as starting until the server refuses it, which keeps the text", async () => {
    let refuse = (_error: Error) => {};
    const app = await open({
      startTurn: () => new Promise<void>((_resolve, reject) => (refuse = reject)),
    });
    await app.type("An idea");
    const id = app.shown()!;
    const starting = () => app.runtime.select(startingThread, app.server.session(id));
    expect(starting()).toBe(false);
    const sending = app.runtime.dispatch(send, app.server.sessionId(id));
    await expect.poll(starting).toBe(true);
    refuse(serverFailure("No"));
    await app.finish(sending);
    expect(starting()).toBe(false);
    expect(app.draft()).toMatchObject({ Draft: "An idea", NewThreadProjectId: "b" });
  });
});

describe("picking another project", () => {
  it("gives way to that project's own draft while empty", async () => {
    const app = await open();
    const first = app.shown();
    await app.pick("a");
    expect(app.shown()).not.toBe(first);
    expect(app.draft().NewThreadProjectId).toBe("a");
  });

  it("moves a draft that holds something, address and all", async () => {
    const app = await open();
    const first = app.shown();
    await app.type("An idea");
    const before = app.server.address.history.entries.length;
    await app.pick("a");
    expect(app.shown()).toBe(first);
    expect(app.draft()).toMatchObject({ Draft: "An idea", NewThreadProjectId: "a" });
    expect(app.server.address.newThreadIn).toBe("a");
    expect(app.server.address.history.entries).toHaveLength(before);
    expect(app.stored.Drafts.get(first!)).toMatchObject({ NewThreadProjectId: "a" });
  });

  it("moves one that only holds keys or images on their way in", async () => {
    const app = await open();
    const first = app.shown();
    await app.pick("a", true);
    expect(app.shown()).toBe(first);
    expect(app.draft().NewThreadProjectId).toBe("a");
  });
});

describe("starting without a project", () => {
  it("takes the open draft there, text and all", async () => {
    const app = await open();
    const first = app.shown();
    await app.type("An idea");
    const work = app.runtime.dispatch(startWithoutProject, app.envId, first, false);
    expect(await app.finish(work)).toBe(true);
    expect(app.shown()).toBe(first);
    expect(app.draft()).toMatchObject({ Draft: "An idea", NewThreadProjectId: "scratch" });
  });

  it("starts one where there are no projects", async () => {
    const app = await open({ projects: [], threads: [] });
    await app.finish(app.runtime.dispatch(startWithoutProject, app.envId, null, false));
    expect(app.draft().NewThreadProjectId).toBe("scratch");
  });

  it("says when it can't, and stays put", async () => {
    const app = await open({
      scratch: () => {
        throw serverFailure("No room");
      },
    });
    const first = app.shown();
    const work = app.runtime.dispatch(startWithoutProject, app.envId, first, false);
    expect(await app.finish(work)).toBe(false);
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Could not start without a project" }]);
    expect(app.draft().NewThreadProjectId).toBe("b");
  });

  it("leaves someone who has opened another thread since", async () => {
    let answer = (_id: string) => {};
    const app = await open({
      scratch: () => new Promise<string>((resolve) => (answer = resolve)),
    });
    const work = app.runtime.dispatch(startWithoutProject, app.envId, app.shown(), false);
    await app.select("a1");
    answer("scratch");
    expect(await app.finish(work)).toBe(false);
    expect(app.shown()).toBe("a1");
  });
});
