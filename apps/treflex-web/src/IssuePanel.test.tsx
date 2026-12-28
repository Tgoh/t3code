import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import { IssuePanel } from "./IssuePanel";
import { openIssue } from "./LinkedIssues";
import OpenThread from "./OpenThread";
import { issuesOf, pullRequestsOf } from "./RightPanel";
import { connect } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations ??= () => [];
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= (() => ({ matches: false })) as never;

const AT = "2026-01-01T00:00:00.000Z";
const URL = "https://github.com/acme/app/issues/7";
const REFERENCE = {
  ProjectId: thread().projectId,
  Tracker: "github",
  Host: "github.com",
  Scope: "acme/app",
  Key: "7",
};

const DETAIL = {
  projectId: REFERENCE.ProjectId,
  tracker: "github",
  host: "github.com",
  scope: "acme/app",
  key: "7",
  displayKey: "#7",
  title: "Broken",
  body: "It breaks.",
  url: URL,
  state: { name: "Open", category: "open" },
  author: { login: "sam", avatarUrl: null },
  createdAt: AT,
  updatedAt: AT,
  closedAt: null,
  labels: [],
  assignees: [],
  linkedPullRequests: [],
  events: [],
  comments: [],
  commentCount: 0,
  commentsCursor: null,
  writable: true,
};

async function shown(issueDetail: () => object) {
  const server = await connect({
    address: THREAD_ID,
    commands: {
      delay: () => {},
      issueDetail,
      issueLinkedThreads: () => [],
      pullRequestDetail: () => null,
      pullRequestActivity: () => null,
      pullRequestChecks: () => null,
      pullRequestStack: () => null,
    } as never,
  });
  await server.runtime.dispatch(openIssue, server.sessionId(), REFERENCE, URL, "#7");
  await settled();
  const right = () => server.session().Panels.Right;
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <IssuePanel panel={issuesOf(right())[0]!} />
            </OpenThread>
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const settle = async () => {
    flush();
    await settled();
    flush();
  };
  await settle();
  return { host, right, settle };
}

describe("reading an issue", () => {
  it("lists comments and events in order, and marks an internal note", async () => {
    const at = (minute: number) => new Date(Date.parse(AT) + minute * 60_000).toISOString();
    const comment = (id: string, minute: number, more: object = {}) => ({
      id,
      author: { login: "ana", avatarUrl: null },
      body: `Remark ${id}`,
      createdAt: at(minute),
      url: null,
      ...more,
    });
    const app = await shown(() => ({
      ...DETAIL,
      comments: [comment("one", 1), comment("two", 3, { internal: true })],
      commentCount: 2,
      events: [{ id: "e", kind: "closed", actor: null, detail: null, createdAt: at(2) }],
    }));
    const text = app.host.textContent!;
    const places = ["Remark one", "closed", "Internal note", "Remark two"].map((held) =>
      text.indexOf(held, text.indexOf("Activity")),
    );
    expect(places).not.toContain(-1);
    expect(places).toEqual(places.toSorted((one, other) => one - other));
  });

  it("opens a linked pull request beside it, and leaves a modifier click to the browser", async () => {
    const url = "https://github.com/acme/app/pull/9";
    const app = await shown(() => ({
      ...DETAIL,
      linkedPullRequests: [
        {
          repository: "acme/app",
          number: 9,
          title: "Mend it",
          url,
          state: "open",
          isDraft: false,
          closesIssue: true,
        },
      ],
    }));
    const link = app.host.querySelector<HTMLAnchorElement>(`a[href="${url}"]`)!;
    link.addEventListener("click", (event) => event.ctrlKey && event.preventDefault());
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
    await app.settle();
    expect(pullRequestsOf(app.right())).toHaveLength(0);
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await app.settle();
    expect(pullRequestsOf(app.right())).toHaveLength(1);
  });

  it("says why it couldn't be read, and reads it on Retry", async () => {
    let fails = true;
    const app = await shown(() => {
      if (fails) throw serverFailure("Rate limited.");
      return DETAIL;
    });
    expect(app.host.textContent).toContain("Rate limited.");
    expect(app.host.querySelector(`a[href="${URL}"]`)).not.toBeNull();
    fails = false;
    [...app.host.querySelectorAll("button")]
      .find((held) => held.textContent?.includes("Retry"))!
      .click();
    await app.settle();
    expect(app.host.textContent).toContain("Broken");
    expect(app.host.textContent).not.toContain("Rate limited.");
  });
});
