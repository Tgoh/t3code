import type { ThreadPullRequestLink } from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { flush, Show } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { onTestFinished, describe, expect, it, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { LinkedPullRequestRows } from "./LinkedPullRequestRows";
import { openPullRequest, openPullRequests } from "./LinkedPullRequests";
import { LinkedPullRequestsPanel } from "./LinkedPullRequestsPanel";
import { LinkPullRequestDialogHost, openLinkDialog } from "./LinkPullRequestDialog";
import { PullRequestLines } from "./PullRequestLines";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";
import Shell from "./Shell";
import { ThreadCard } from "./ThreadCard";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations ??= () => [];
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= (() => ({ matches: false })) as never;
HTMLDialogElement.prototype.show ??= HTMLDialogElement.prototype.showModal ??= function open() {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function close() {
  this.open = false;
};

const AT = "2026-01-01T00:00:00.000Z";

const link = (number: number, extra: object = {}, snapshot: object | null = {}) => ({
  host: "github.com",
  repository: "acme/app",
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  source: "manual",
  linkedAt: AT,
  stack: null,
  snapshot: snapshot && {
    state: "open",
    title: `Change ${number}`,
    headBranch: `head-${number}`,
    baseBranch: "main",
    isDraft: false,
    updatedAt: `2026-01-0${number}T00:00:00.000Z`,
    syncedAt: AT,
    ...snapshot,
  },
  ...extra,
});

const WATCH = { startedAt: AT, headSha: null };

async function shown(
  links: object[],
  {
    refusal = null,
    pullRequestSummary = () => {
      throw serverFailure("Not found.");
    },
    pullRequestDetail = () => null,
  }: {
    refusal?: string | null;
    pullRequestSummary?: (effect: object) => object;
    pullRequestDetail?: () => object | null;
  } = {},
) {
  const threadCommand = vi.fn((effect: { Command: { Kind: string } }): void => {
    if (refusal !== null && effect.Command.Kind.endsWith("PullRequest"))
      throw serverFailure(refusal);
  });
  const server = await connect({
    address: THREAD_ID,
    commands: {
      threadCommand,
      delay: () => {},
      pullRequestSummary,
      pullRequestDetail,
      listBranches: () => ({ Refs: [], NextCursor: null, Total: 0 }),
      pullRequestActivity: () => {
        throw serverFailure("Not read here.");
      },
    } as never,
    resources: {
      exposes: { "IssueSum/State": { name: "Closed", category: "closed" } },
    },
  });
  const { config, ...rest } = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...rest,
    config: {
      ...config,
      environment: { capabilities: { threadPullRequestWatch: true, issues: true } },
    },
  });
  let sequence = 10;
  const send = async (pullRequests: object[], issues: object[] = []) => {
    await server.sendShell({
      kind: "thread.updated",
      sequence: (sequence += 1),
      location: "active",
      thread: {
        ...thread(),
        archivedAt: null,
        settledAt: null,
        pendingRuntimeRequest: null,
        pullRequests,
        issues,
      },
    } as unknown as IWireShellItem);
    await settled();
    flush();
  };
  await server.sendShell({
    kind: "project.updated",
    sequence: 10,
    project: {
      id: thread().projectId,
      title: "App",
      workspaceRoot: "/app",
      repositoryIdentity: {
        canonicalKey: "github.com/acme/app",
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/acme/app.git",
        },
        provider: "github",
        owner: "acme",
        name: "app",
      },
    },
  } as unknown as IWireShellItem);
  await send(links);
  threadCommand.mockClear();
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <div data-panel>
              <LinkedPullRequestsPanel />
            </div>
            <div data-details>
              <LinkedPullRequestRows branch={null} />
            </div>
            <div data-hover>
              <PullRequestLines
                links={
                  server.environment().Replica.Shell.Threads[THREAD_ID]!
                    .pullRequests as ThreadPullRequestLink[]
                }
              />
            </div>
            <div data-row>
              <Shell value={server.environment().Replica.Shell}>
                <Show when={server.environment().Replica.Shell.Threads[THREAD_ID]}>
                  {(held) => (
                    <ThreadCard
                      thread={held()}
                      section="active"
                      compact
                      showProvider
                      renaming={false}
                      second={0}
                      onMenu={() => {}}
                      onRenameEnd={() => {}}
                    />
                  )}
                </Show>
              </Shell>
            </div>
            <LinkPullRequestDialogHost />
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
  const numbers = (within: string) =>
    [...host.querySelectorAll(`${within} a`)].map((row) => row.textContent?.match(/#(\d+)/)?.[1]);
  const press = async (name: string) => {
    const button = [...document.querySelectorAll<HTMLElement>("button, [role^=menuitem]")].find(
      (held) => held.textContent?.trim() === name || held.getAttribute("aria-label") === name,
    );
    expect(button, name).toBeDefined();
    button!.click();
    flush();
    await settled();
    flush();
  };
  const type = async (text: string) => {
    const input = document.querySelector<HTMLInputElement>('[aria-label="Pull request"]')!;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    await settled();
    flush();
  };
  const sent = () => threadCommand.mock.calls.map(([effect]) => effect.Command);
  return { server, send, host, numbers, press, type, sent };
}

describe("linked pull requests", () => {
  it("follow the server's list, in the chosen order, without those dismissed", async () => {
    const app = await shown([link(1), link(2), link(3, { source: "stack-dismissed" })]);
    expect(app.numbers("[data-panel]")).toEqual(["2", "1"]);
    await app.send([link(1), link(2), link(4)]);
    expect(app.numbers("[data-panel]")).toEqual(["4", "2", "1"]);
    expect(app.host.textContent).toContain("3 linked");
    expect(app.host.querySelector("[data-hover]")!.textContent).toContain("Change 4");
    await app.send([link(1, {}, { state: "merged" }), link(2)]);
    expect(app.host.textContent).toContain("1 open");
    await app.press("Sort pull requests: Recently updated");
    await app.press("Number");
    expect(app.server.device.Preferences.LinkedPullRequestsSort).toBe("number");
    await app.send([]);
    expect(app.host.textContent).toContain("No linked pull requests");
  });

  it("shows what an open tab read, until the server's own is newer", async () => {
    const pullRequestDetail = () => ({
      ...link(1).snapshot,
      state: "closed",
      title: "Renamed since",
      updatedAt: "2026-01-05T00:00:00.000Z",
      author: null,
      checks: [],
      capabilities: {},
    });
    const app = await shown([link(1), link(2)], { pullRequestDetail });
    expect(app.host.textContent).toContain("2 open");
    await app.server.runtime.dispatch(
      openPullRequest,
      app.server.sessionId(),
      { ProjectId: thread().projectId, Host: "GitHub.com", Repository: "acme/app", Number: 1 },
      link(1).url,
      true,
    );
    await settled();
    flush();
    const panel = app.host.querySelector("[data-panel]")!;
    expect(panel.textContent).toContain("Renamed since");
    expect(panel.textContent).toContain("1 open");
    const updatedAt = "2026-01-06T00:00:00.000Z";
    await app.send([link(1, {}, { title: "Renamed again", updatedAt }), link(2)]);
    expect(panel.textContent).toContain("Renamed again");
    expect(panel.textContent).toContain("2 open");
  });

  it("unlinks one and reports a refusal", async () => {
    const app = await shown([link(1)], { refusal: "Not allowed." });
    app.server.takeToasts();
    await app.press("Actions for #1");
    await app.press("Unlink from thread");
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Failed to unlink pull request", Description: "Not allowed." },
    ]);
  });

  it("stops watching from the menu and from the details card, only while it's open", async () => {
    const app = await shown([link(1, { watch: WATCH })]);
    const stop = {
      Kind: "watchPullRequest",
      Host: "github.com",
      Repository: "acme/app",
      Number: 1,
      Watching: false,
    };
    await app.press("Stop watching #1");
    await app.press("Actions for #1");
    await app.press("Stop watching");
    expect(app.sent()).toEqual([stop, stop]);
    await app.send([link(1, { watch: WATCH }, { state: "merged" })]);
    expect(app.host.querySelector('[aria-label="Stop watching #1"]')).toBeNull();
  });

  it("folds the others below the current one in the details card", async () => {
    const app = await shown([link(1), link(2), link(3)]);
    expect(app.numbers("[data-details]")).toHaveLength(1);
    await app.press("Show 2 more");
    expect(new Set(app.numbers("[data-details]"))).toEqual(new Set(["1", "2", "3"]));
    await app.press("Show less");
    expect(app.numbers("[data-details]")).toHaveLength(1);
  });

  it("are summed up on the sidebar's row, which opens the one or lists several", async () => {
    const app = await shown([link(1)]);
    const badge = () => app.host.querySelector<HTMLElement>("[data-row] [data-tip-hoverable]")!;
    const face = () => [badge().textContent, badge().getAttribute("aria-label")];
    expect(face()).toEqual(["1", "PR #1 - Open: Change 1"]);
    expect(badge().getAttribute("href")).toBe("https://github.com/acme/app/pull/1");
    badge().click();
    await settled();
    expect(app.server.session().Panels.Right.FrontId).toContain("acme/app#1");
    await app.send([link(1, {}, null)]);
    expect(face()).toEqual(["1", "PR #1, status pending"]);
    await app.send([link(1, {}, { state: "merged" }), link(2)]);
    expect(face()).toEqual(["+2", "PR #2 - Open: Change 2, and 1 more linked; overall open"]);
    await app.send([link(1), link(2, {}, { baseBranch: "head-1" })]);
    expect(face()).toEqual(["2", "Stack of 2 pull requests, open"]);
    badge().click();
    await settled();
    const session = app.server.environment().Local.ThreadSessions[THREAD_ID]!;
    expect(session.Panels.Right).toMatchObject({ Open: true, FrontId: "pull-requests" });
    await app.send([]);
    expect(app.host.querySelector("[data-row] [data-tip-hoverable]")).toBeNull();
  });

  it("stand before the thread's issues on that row, whose badge opens the same list", async () => {
    const issue = (key: number) => ({
      projectId: thread().projectId,
      tracker: "github",
      host: "github.com",
      scope: "acme/app",
      key: String(key),
      displayKey: `#${key}`,
      title: `Issue ${key}`,
      url: `https://github.com/acme/app/issues/${key}`,
      source: "manual",
      linkedAt: "2026-01-01T00:00:00.000Z",
    });
    const app = await shown([link(1)]);
    const badges = () => [
      ...app.host.querySelectorAll<HTMLElement>("[data-row] [data-tip-hoverable]"),
    ];
    const faces = () => badges().map((held) => [held.textContent, held.getAttribute("aria-label")]);
    await app.send([link(1)], [issue(4)]);
    expect(faces()).toEqual([
      ["1", "PR #1 - Open: Change 1"],
      ["4", "Issue #4: Issue 4, Closed"],
    ]);
    await app.send([], [issue(4), issue(5)]);
    expect(faces()).toEqual([["+2", "2 linked issues"]]);
    badges()[0]!.click();
    await settled();
    const session = app.server.environment().Local.ThreadSessions[THREAD_ID]!;
    expect(session.Panels.Right).toMatchObject({ Open: true, FrontId: "pull-requests" });
  });

  it("keeps its tab in front across a reload", async () => {
    const app = await shown([link(1)]);
    await app.server.runtime.dispatch(openPullRequests, app.server.sessionId());
    const { runtime } = await app.server.restore();
    const session = runtime.state.Environments[0]!.Local.ThreadSessions[THREAD_ID]!;
    expect(session.Panels.Right).toMatchObject({ Open: true, FrontId: "pull-requests" });
  });
});

describe("the link dialog", () => {
  const SUMMARY = {
    number: 42,
    title: "Add a panel",
    state: "open",
    isDraft: false,
    baseBranch: "main",
    author: { login: "sam", avatarUrl: null },
  };

  it("reads a number in the thread's repository, links it and closes", async () => {
    const pullRequestSummary = vi.fn((_effect: object) => SUMMARY);
    const app = await shown([], { pullRequestSummary });
    openLinkDialog();
    flush();
    await app.type("#42");
    expect(pullRequestSummary.mock.calls[0]![0]).toMatchObject({
      Reference: { Host: "github.com", Repository: "acme/app", Number: 42 },
    });
    expect(document.body.textContent).toContain("sam wants to merge into main");
    await app.press("Link");
    expect(app.sent()).toEqual([
      {
        Kind: "linkPullRequest",
        Host: "github.com",
        Repository: "acme/app",
        Number: 42,
        Url: "https://github.com/acme/app/pull/42",
      },
    ]);
    await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  });

  it("links one it couldn't read, and stays open with the server's refusal", async () => {
    const app = await shown([], { refusal: "Already linked elsewhere." });
    openLinkDialog();
    flush();
    await app.type("nonsense");
    expect(document.body.textContent).toContain("Use a pull request URL, 123, or #123.");
    await app.type("https://github.com/acme/app/pull/7");
    expect(document.body.textContent).toContain("#7");
    await app.press("Link");
    expect(document.querySelector("dialog")?.textContent).toContain("Already linked elsewhere.");
  });
});
