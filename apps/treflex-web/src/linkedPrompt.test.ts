import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type { IStartClone } from "./Infrastructure/commandEffects";
import type { IWireShellItem } from "./Infrastructure/wire";
import {
  acceptLinkQuestion,
  dropLinkQuestion,
  openPromptLink,
  startLinkWithoutProject,
} from "./linkedPrompt";
import { replyRecord } from "./reply";
import { configSnapshot, connect, copy, ENV, replayProvider } from "./testing/server";
import { THREAD_ID } from "./testing/threadFixture";
import { setDraft, setReplyTo } from "./ThreadSession";
import { threadLinkTarget } from "./userMessage";

const row = (id: string, extra: object = {}) => ({
  id,
  projectId: "p-shop",
  title: id,
  status: "idle",
  pendingRuntimeRequest: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  modelSelection: { instanceId: "devReplay", model: "showcase" },
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  ...extra,
});

const project = (id: string, remote: string | null = null) => ({
  id,
  title: id,
  workspaceRoot: `/${id}`,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
  ...(remote === null
    ? {}
    : { repositoryIdentity: { canonicalKey: remote, locator: { source: "git-remote" } } }),
});

const PULL = {
  host: "github.com",
  repository: "acme/shop",
  number: 7,
  url: "https://github.com/acme/shop/pull/7",
  source: "manual",
};

async function opened(options: { threads?: object[]; refusal?: string; early?: string } = {}) {
  const clones: IStartClone[] = [];
  const checkouts: { Reference: string }[] = [];
  const server = await connect({
    commands: {
      scratchProject: () => "p-scratch",
      startClone: (effect: IStartClone) => {
        clones.push(copy(effect));
        return options.refusal ?? null;
      },
      checkoutPullRequest: (effect: { Reference: string }) => {
        checkouts.push(effect);
        return { Url: PULL.url, Branch: "fix", WorktreePath: "/trees/fix", IsOnHead: true };
      },
      threadCommand: () => {},
      unapprovedLayout: () => [],
    } as never,
  });
  const { runtime } = server;
  const early =
    options.early === undefined
      ? null
      : runtime.dispatch(openPromptLink, server.envId(), options.early);
  const before = server.environment().Local.SelectedThreadId;
  const snapshot = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      environment: { capabilities: {} },
      newProjectsRoot: "/code",
      scratchWorkspaceRoot: "/scratch",
    },
  });
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [project("p-shop", "github.com/acme/shop"), project("p-other")],
      threads: options.threads ?? [row(THREAD_ID)],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await server.sendShell({ kind: "synchronized" } as unknown as IWireShellItem);
  await early;
  await settled();
  const selected = () => server.environment().Local.SelectedThreadId;
  const then = async (work: Promise<unknown>) => {
    await work;
    await settled();
  };
  return {
    server,
    before,
    clones,
    checkouts,
    selected,
    shown: () => server.session(selected() ?? ""),
    question: () => server.environment().Local.LinkQuestion,
    link: (path: string) => then(runtime.dispatch(openPromptLink, server.envId(), path)),
    accept: () => then(runtime.dispatch(acceptLinkQuestion, server.envId())),
    drop: () => then(runtime.dispatch(dropLinkQuestion, server.envId())),
    alone: () => then(runtime.dispatch(startLinkWithoutProject, server.envId())),
    titles: () => server.takeToasts().map((toast) => toast.Title),
  };
}

describe("a new thread's link", () => {
  it("waits for the server's projects, then drafts the prompt without a project", async () => {
    const at = await opened({ early: "/new?prompt=fix%20it" });
    expect(at.before).toBeNull();
    expect(at.shown()).toMatchObject({ Draft: "fix it", NewThreadProjectId: "p-scratch" });
    expect(at.titles()).toContain("Prompt added from a link");
  });

  it("drafts it in the repository's project, on the provider asked for when it's here", async () => {
    const at = await opened();
    await at.link("/new?prompt=one&repo=acme/shop&provider=devReplay");
    expect(at.shown()).toMatchObject({
      Draft: "one",
      NewThreadProjectId: "p-shop",
      ModelSelection: { instanceId: "devReplay", model: "showcase" },
    });
    at.server.takeToasts();
    await at.link("/new?prompt=two&repo=acme/shop&provider=codex");
    expect(at.shown().Draft).toBe("two");
    expect(at.server.takeToasts()[0]?.Description).toContain("codex, which is not set up here");
  });

  it("asks before cloning a repository that isn't here, and says why a clone was refused", async () => {
    const at = await opened({ refusal: "destination exists" });
    await at.link("/new?prompt=one&repo=acme/new");
    expect(at.question()).toMatchObject({ Kind: "clone", Repository: "acme/new", Problem: null });
    expect(at.clones).toEqual([]);
    await at.accept();
    expect(at.clones).toMatchObject([
      { RemoteUrl: "https://github.com/acme/new", DestinationPath: "/code/new" },
    ]);
    expect(at.question()).toMatchObject({ Problem: "destination exists" });
    await at.alone();
    expect(at.question()).toBeNull();
    expect(at.shown()).toMatchObject({ Draft: "one", NewThreadProjectId: "p-scratch" });
  });

  it("drafts the prompt in the project it cloned", async () => {
    const at = await opened();
    await at.link("/new?prompt=one&repo=acme/new");
    await at.accept();
    expect(at.shown()).toMatchObject({
      Draft: "one",
      NewThreadProjectId: at.clones[0]!.ProjectId,
    });
  });

  it("says what's wrong with one it can't read", async () => {
    const at = await opened();
    const landed = at.selected();
    await at.link("/new");
    await at.link("/new?prompt=x&repo=nonsense");
    expect(at.server.takeToasts()).toMatchObject([
      { Title: "Could not open the link", Description: "This link has no prompt." },
      { Title: "Could not open the link" },
    ]);
    expect(at.selected()).toBe(landed);
    expect(at.shown().Draft).toBe("");
  });

  it("strips hidden characters and warns of them", async () => {
    const at = await opened();
    await at.link(`/new?prompt=${encodeURIComponent("run\u200B this")}`);
    expect(at.shown().Draft).toBe("run this");
    expect(at.server.takeToasts()[0]).toMatchObject({ Kind: "warning", Sticky: true });
  });
});

describe("a pull request's link", () => {
  it("opens the thread it's linked to", async () => {
    const at = await opened({ threads: [row(THREAD_ID), row("linked", { pullRequests: [PULL] })] });
    await at.link("/new?pr=acme/shop/7&prompt=review");
    expect(at.selected()).toBe("linked");
    expect(at.shown().Draft).toBe("review");
    expect(at.question()).toBeNull();
  });

  it("asks before running its code in a new worktree", async () => {
    const at = await opened();
    await at.link("/new?pr=acme/shop/7&prompt=review");
    expect(at.question()).toMatchObject({ Kind: "checkout", Name: "acme/shop#7" });
    expect(at.checkouts).toEqual([]);
    await at.accept();
    expect(at.checkouts).toHaveLength(1);
    expect(at.shown().Draft.trim()).toBe("review");
  });
});

describe("a thread's link", () => {
  it("adds its prompt to an empty message box", async () => {
    const at = await opened();
    await at.link(`/${ENV}/${THREAD_ID}?prompt=carry%20on`);
    expect(at.selected()).toBe(THREAD_ID);
    expect(at.shown().Draft).toBe("carry on");
  });

  it("asks before replacing a draft, and takes its reply with it", async () => {
    const at = await opened();
    await at.link(`/${ENV}/${THREAD_ID}`);
    const reply = replyRecord({
      EnvironmentId: ENV,
      ThreadId: THREAD_ID,
      MessageId: "m-1",
      ItemId: "i-1",
      Opening: { text: "Done", start: 0, end: 4, prefix: "", suffix: "" },
      Subagents: [],
    });
    const { runtime } = at.server;
    await runtime.dispatch(setDraft, at.server.sessionId(), "mine");
    await runtime.dispatch(setReplyTo, at.server.sessionId(), reply);
    await at.link(`/${ENV}/${THREAD_ID}?prompt=theirs`);
    expect(at.shown().Draft).toBe("mine");
    await at.drop();
    expect(at.shown().ReplyTo).toBeDefined();
    await at.link(`/${ENV}/${THREAD_ID}?prompt=theirs`);
    await at.accept();
    expect(at.shown().Draft).toBe("theirs");
    expect(at.shown().ReplyTo).toBeUndefined();
  });

  it("opens nothing for a thread on another machine", async () => {
    const at = await opened();
    const landed = at.selected();
    await at.link(`/env-far/${THREAD_ID}?prompt=x`);
    expect(at.selected()).toBe(landed);
    expect(at.shown().Draft).toBe("");
    expect(at.titles()).toEqual(["Could not open the link"]);
  });

  it("is a thread chip with the desktop app's scheme", () => {
    const title = (id: string) => (id === THREAD_ID ? "Known" : undefined);
    expect(threadLinkTarget(`t3code://threads/${ENV}/${THREAD_ID}`, null, ENV, title)).toEqual({
      Ref: { environmentId: ENV, threadId: THREAD_ID },
      Title: "Known",
      Openable: true,
    });
    expect(threadLinkTarget("t3code://new?prompt=x", null, ENV, title)).toBeNull();
  });
});
