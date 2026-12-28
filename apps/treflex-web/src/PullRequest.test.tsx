import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { fireResource, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import { openPullRequest, openPullRequests } from "./LinkedPullRequests";
import OpenThread from "./OpenThread";
import { type IPullRequestPanel, refreshPullRequest } from "./PullRequest";
import { PullRequestPanel } from "./PullRequestPanel";
import { pullRequestsOf } from "./RightPanel";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations ??= () => [];
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
window.matchMedia ??= (() => ({ matches: false })) as never;

const AT = "2026-01-01T00:00:00.000Z";
const URL = "https://github.com/acme/app/pull/7";
const REFERENCE = {
  ProjectId: thread().projectId,
  Host: "github.com",
  Repository: "acme/app",
  Number: 7,
};

const DETAIL = {
  provider: "github",
  capabilities: {},
  viewerPermissions: {},
  projectId: REFERENCE.ProjectId,
  projectTitle: "App",
  workspaceRoot: "/app",
  repository: "acme/app",
  number: 7,
  title: "Add a panel",
  body: "What it does.",
  url: URL,
  author: { login: "sam", avatarUrl: null },
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  additions: 3,
  deletions: 1,
  changedFiles: 2,
  headBranch: "panel",
  baseBranch: "main",
  createdAt: AT,
  updatedAt: AT,
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [{ name: "Unit tests", status: "failure", description: null, url: null }],
  mergeCapabilities: {},
};

const comment = (id: string, body: string, extra: object = {}) => ({
  id,
  kind: "issue-comment",
  author: { login: "ana", avatarUrl: null },
  body,
  createdAt: AT,
  url: `${URL}#issuecomment-${id}`,
  path: null,
  reviewState: null,
  ...extra,
});

const ACTIVITY = {
  comments: [comment("1", "First remark")],
  commentCount: 1,
  commentsTruncated: false,
  reviewThreads: [],
  commits: [{ oid: "abcdef1234", messageHeadline: "Drew the panel", committedDate: AT }],
};

async function shown({
  detail = () => DETAIL,
  activity = () => ACTIVITY,
  checks = () => null,
}: {
  detail?: () => object | null;
  activity?: () => object;
  checks?: () => object | null;
} = {}) {
  const reads = {
    pullRequestDetail: vi.fn(detail),
    pullRequestActivity: vi.fn(activity),
    pullRequestChecks: vi.fn(checks),
    forgetPullRequest: vi.fn(() => {}),
  };
  const server = await connect({ address: THREAD_ID, commands: reads as never });
  const open = async (number = 7, place: string | null = null) => {
    await server.runtime.dispatch(
      openPullRequest,
      server.sessionId(),
      { ...REFERENCE, Number: number },
      URL,
      true,
      place,
    );
    await settled();
    flush();
  };
  await open();
  const panels = () => pullRequestsOf(server.session().Panels.Right);
  const panel = () => panels()[0] as IPullRequestPanel;
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <PullRequestPanel panel={panel()} />
            </OpenThread>
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    document.body.innerHTML = "";
  });
  flush();
  const press = async (name: string) => {
    const button = [
      ...document.querySelectorAll<HTMLElement>("button, [role=tab], [role^=menuitem]"),
    ].find((held) => held.textContent?.trim() === name || held.getAttribute("aria-label") === name);
    expect(button, name).toBeDefined();
    button!.click();
    flush();
    await settled();
    flush();
  };
  const changed = async (Read: "all" | "checks") => {
    await fireResource(server.runtime, panel(), "PullRequest/Changes", { Read });
    await settled();
    flush();
  };
  return { server, host, reads, open, panels, panel, press, changed };
}

describe("the pull request tab", () => {
  it("shows the description, checks and comments", async () => {
    const app = await shown();
    await app.press("Checks");
    for (const words of ["Add a panel", "What it does.", "Unit tests", "First remark"])
      expect(app.host.textContent).toContain(words);
  });

  it("reads the checks on their own while it's open", async () => {
    let passed = { state: "open", checks: [{ ...DETAIL.checks[0], status: "success" }] };
    const app = await shown({ checks: () => passed });
    const { config, ...rest } = configSnapshot([replayProvider()]);
    await app.server.sendConfig({
      ...rest,
      config: { ...config, environment: { capabilities: { pullRequestChecks: true } } },
    });
    expect(app.host.textContent).toContain("1 of 1 failing");
    await app.changed("checks");
    expect(app.host.textContent).toContain("All checks passed");
    expect(app.panel().Detail).toMatchObject({ title: "Add a panel", headBranch: "panel" });
    passed = { state: "merged", checks: [] };
    await app.changed("checks");
    expect(app.panel().Detail).toMatchObject({ state: "merged" });
    await app.changed("checks");
    expect(app.reads.pullRequestChecks).toHaveBeenCalledTimes(2);
    expect(app.reads.pullRequestDetail).toHaveBeenCalledOnce();
  });

  it("keeps one tab for each pull request", async () => {
    const app = await shown();
    await app.open(8);
    await app.open(7);
    expect(app.panels().map((panel) => panel.Reference.Number)).toEqual([7, 8]);
    expect(app.server.session().Panels.Right.FrontId).toContain("#7");
  });

  it("says why it couldn't be read, and reads it again when asked", async () => {
    let refuse = true;
    const app = await shown({
      detail: () => {
        if (refuse) throw serverFailure("Sign in to GitHub.");
        return DETAIL;
      },
    });
    expect(app.host.textContent).toContain("Sign in to GitHub.");
    refuse = false;
    await app.server.runtime.dispatch(refreshPullRequest, app.panel().$Id);
    await settled();
    flush();
    expect(app.reads.forgetPullRequest).toHaveBeenCalledOnce();
    expect(app.host.textContent).toContain("Add a panel");
    expect(app.host.textContent).not.toContain("Sign in to GitHub.");
  });

  it("keeps the description when only the conversation couldn't be read", async () => {
    const app = await shown({
      activity: () => {
        throw serverFailure("Rate limited.");
      },
    });
    expect(app.host.textContent).toContain("What it does.");
    expect(app.panel()).toMatchObject({ ActivityError: "Rate limited.", Activity: null });
  });

  it("reads again as the server says it changed, but only while it's on screen", async () => {
    let title = "Add a panel";
    const app = await shown({ detail: () => ({ ...DETAIL, title }) });
    title = "Add two panels";
    await app.changed("all");
    expect(app.host.textContent).toContain("Add two panels");
    const follows = () =>
      app.server.runtime.resources().some((row) => row.key === "PullRequest/Changes");
    expect(follows()).toBe(true);
    await app.server.runtime.dispatch(openPullRequests, app.server.sessionId());
    await settled();
    expect(follows()).toBe(false);
    const read = app.reads.pullRequestDetail.mock.calls.length;
    await app.open();
    expect(follows()).toBe(true);
    expect(app.reads.pullRequestDetail.mock.calls.length).toBe(read + 1);
  });

  it("adds a comment to the draft after the pull request, which goes in once", async () => {
    const app = await shown({
      activity: () => ({
        ...ACTIVITY,
        comments: [comment("1", "First remark")],
      }),
    });
    const texts = () =>
      Object.values(app.server.session().Contexts).map((held) => (held as { text: string }).text);
    await app.press("Add to chat");
    expect(texts()).toHaveLength(2);
    expect(texts()[0]).toContain("is #7, titled `Add a panel`");
    expect(texts()[1]).toBe("ana: First remark");
    const draft = app.server.session().Draft;
    await app.press("Add to chat");
    expect(texts()).toHaveLength(2);
    expect(draft).not.toBe("");
  });

  it("goes to the comment a link names, opening its fold each time it's followed", async () => {
    const app = await shown({
      activity: () => ({ ...ACTIVITY, comments: [comment("1", "First"), comment("2", "Second")] }),
    });
    const marked = () => app.host.querySelector("[data-linked]")?.textContent;
    await app.open(7, `${URL}#issuecomment-2`);
    expect(app.panel().Tab).toBe("timeline");
    expect(marked()).toContain("Second");
    const fold = app.host.querySelector<HTMLElement>(
      "[data-tab-scroller] button[aria-expanded=true]",
    )!;
    fold.click();
    await settled();
    flush();
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    await app.open(7, `${URL}#issuecomment-2`);
    expect(app.host.querySelector("button[aria-expanded=true]")).not.toBeNull();
    expect(app.reads.forgetPullRequest).not.toHaveBeenCalled();
  });

  it("asks the host again, once, for a linked comment the server doesn't have", async () => {
    let comments = [comment("1", "First")];
    const app = await shown({ activity: () => ({ ...ACTIVITY, comments }) });
    app.reads.forgetPullRequest.mockImplementation(() => {
      comments = [comment("1", "First"), comment("2", "Just posted")];
    });
    await app.open(7, `${URL}#issuecomment-2`);
    expect(app.host.querySelector("[data-linked]")?.textContent).toContain("Just posted");
    expect(app.reads.forgetPullRequest).toHaveBeenCalledOnce();
    expect(app.host.textContent).not.toContain("The linked item is not");
    await app.open(7, `${URL}#issuecomment-3`);
    expect(app.host.textContent).toContain("The linked item is not in the loaded activity.");
    expect(app.reads.forgetPullRequest).toHaveBeenCalledTimes(2);
  });

  it("opens the checks for a link to them", async () => {
    const app = await shown();
    await app.press("Timeline");
    await app.open(7, `${URL}/checks`);
    expect(app.panel().Tab).toBe("summary");
    expect(app.host.textContent).toContain("Unit tests");
  });

  it("lists commits on the timeline, and comes back to that view after a reload", async () => {
    const app = await shown();
    await app.press("Timeline");
    expect(app.host.textContent).toContain("Drew the panel");
    const { runtime } = await app.server.restore();
    await settled();
    const session = runtime.state.Environments[0]!.Local.ThreadSessions[THREAD_ID]!;
    expect(pullRequestsOf(session.Panels.Right)[0]).toMatchObject({
      Tab: "timeline",
      Reference: REFERENCE,
    });
  });
});
