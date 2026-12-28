import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { fireResource, settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, onTestFinished, vi } from "vite-plus/test";

import Dictation from "../Dictation";
import Environment from "../Environment";
import { openPullRequest } from "../LinkedPullRequests";
import OpenThread from "../OpenThread";
import type { IPullRequestPanel } from "../PullRequest";
import { PullRequestPanel } from "../PullRequestPanel";
import { Threadless } from "../PullRequestParts";
import { pullRequestsOf } from "../RightPanel";
import ThreadSession from "../ThreadSession";
import { configSnapshot, connect, replayProvider, WIRE_SETTINGS } from "./server";
import { THREAD_ID, thread } from "./threadFixture";

HTMLDialogElement.prototype.show = HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close() {
  this.open = false;
};
Element.prototype.getAnimations ??= () => [];
Element.prototype.scrollIntoView ??= () => {};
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
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;

const realNow = performance.now.bind(performance);

export const AT = "2026-01-01T00:00:00.000Z";
export const URL = "https://github.com/acme/app/pull/7";
export const REFERENCE = {
  ProjectId: thread().projectId,
  Host: "github.com",
  Repository: "acme/app",
  Number: 7,
};

const ACTIONS = [
  "merge",
  "ready",
  "draft",
  "close",
  "reopen",
  "delete-branch",
  "update-branch",
  "enable-auto-merge",
  "disable-auto-merge",
  "revert",
  "approve-workflows",
];

export const CAPABILITIES = {
  comment: true,
  actions: ACTIONS,
  mergeMethods: ["merge", "squash", "rebase"],
  updateMethods: ["merge", "rebase"],
  deleteBranch: true,
  reactions: true,
  review: {
    inlineComment: true,
    reply: true,
    resolve: true,
    verdicts: ["comment", "approve", "request-changes"],
  },
  reviewers: { request: true, listCandidates: true },
  edit: { changeRequest: true, comment: true, maintainerEdits: true },
  labels: true,
};

export const PERMISSIONS = {
  actions: ACTIONS,
  comment: true,
  resolve: true,
  verdicts: ["comment", "approve", "request-changes"],
  requestReviewers: true,
  updateMethods: ["merge", "rebase"],
  labels: true,
};

/** A pull request someone else opened, that the viewer, `tam`, may do anything to. */
export const DETAIL = {
  provider: "github",
  capabilities: CAPABILITIES,
  viewerPermissions: PERMISSIONS,
  viewer: "tam",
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
  autoMergeEnabled: false,
  additions: 3,
  deletions: 1,
  changedFiles: 2,
  headBranch: "panel",
  headSha: "aaaaaaaa1",
  baseBranch: "main",
  createdAt: AT,
  updatedAt: AT,
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [{ name: "Unit tests", status: "failure", description: null, url: null }],
  mergeCapabilities: { merge: true, squash: true, rebase: true },
};

export const comment = (id: string, body: string, extra: object = {}) => ({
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

export const ACTIVITY = {
  comments: [comment("1", "First remark")],
  commentCount: 1,
  commentsTruncated: false,
  reviewThreads: [],
  commits: [{ oid: "abcdef1234", messageHeadline: "Drew the panel", committedDate: AT }],
};

/** The rendered tab over a thread, whose reads and writes are all stubs. */
export async function shownPullRequest({
  detail = () => DETAIL,
  activity = () => ACTIVITY,
  checks = () => null,
  stack = () => null,
  writes = {},
  capabilities,
  threadless = false,
  guides = false,
  methods = {},
}: {
  detail?: () => object | null;
  activity?: () => object;
  checks?: () => object | null;
  stack?: () => object | null;
  /** The effects that change it on its host. One left out fails the test that runs it. */
  writes?: Record<string, (effect: never) => unknown>;
  /** What the server says it can do. */
  capabilities?: object;
  /** Whether it's shown as it is outside a thread. */
  threadless?: boolean;
  /** Whether the server's review guides setting is on. */
  guides?: boolean;
  /** Stand-in methods of open resources, by resource. */
  methods?: Record<string, Record<string, (...args: never[]) => unknown>>;
} = {}) {
  const reads = {
    pullRequestDetail: vi.fn(detail),
    pullRequestActivity: vi.fn(activity),
    pullRequestChecks: vi.fn(checks),
    pullRequestStack: vi.fn(stack),
    forgetPullRequest: vi.fn(() => {}),
    listBranches: vi.fn(() => ({
      Refs: [{ Name: "main", IsRemote: false, Current: true, IsDefault: true, WorktreePath: null }],
      NextCursor: null,
      Total: 1,
    })),
  };
  const server = await connect({
    address: THREAD_ID,
    commands: { ...reads, ...writes } as never,
    resources: { statuses: { "Shell/Stream": { state: "live" } }, methods: methods as never },
  });
  const sendCapabilities = (held: object) => {
    const { config, ...rest } = configSnapshot([replayProvider()]);
    return server.sendConfig({
      ...rest,
      config: { ...config, environment: { capabilities: held } },
    });
  };
  if (guides)
    await server.sendConfig(
      configSnapshot([replayProvider()], {
        ...WIRE_SETTINGS,
        favorites: [],
        reviewGuidesEnabled: true,
      }),
    );
  if (capabilities !== undefined) await sendCapabilities(capabilities);
  const open = async (number = 7, url = URL) => {
    await server.runtime.dispatch(
      openPullRequest,
      server.sessionId(),
      { ...REFERENCE, Number: number },
      url,
      !threadless,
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
          <Dictation value={server.environment().Local.Dictation}>
            {threadless ? (
              <Threadless value={true}>
                <PullRequestPanel panel={panel()} />
              </Threadless>
            ) : (
              <ThreadSession value={server.session()}>
                <OpenThread value={server.thread()}>
                  <PullRequestPanel panel={panel()} />
                </OpenThread>
              </ThreadSession>
            )}
          </Dictation>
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
  const spoken = (element: HTMLElement) => {
    const copy = element.cloneNode(true) as HTMLElement;
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return copy.textContent?.trim();
  };
  const control = (name: string) =>
    [...document.querySelectorAll<HTMLElement>("button, [role=tab], [role^=menuitem]")].find(
      (held) => (held.getAttribute("aria-label") ?? spoken(held)) === name,
    );
  let waited = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => realNow() + waited);
  onTestFinished(() => clock.mockRestore());
  /** Presses it, and lets a second go by: a button that asks first ignores a press sooner. */
  const press = async (name: string) => {
    const button = control(name);
    expect(button, name).toBeDefined();
    button!.click();
    waited += 1000;
    flush();
    await settled();
    flush();
  };
  const changed = async (Read: "all" | "checks") => {
    await fireResource(server.runtime, panel(), "PullRequest/Changes", { Read });
    await settled();
    flush();
  };
  return { server, host, reads, open, panels, panel, control, press, changed, sendCapabilities };
}
