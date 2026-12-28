import type { ThreadIssueLink } from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import type { IWireShellItem } from "./Infrastructure/wire";
import { DetailsIssueRows, IssueLines } from "./LinkedIssueRows";
import { LinkedPullRequestsPanel } from "./LinkedPullRequestsPanel";
import { issuesOf } from "./RightPanel";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { THREAD_ID, thread } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const AT = "2026-01-01T00:00:00.000Z";

const issue = (number: number) =>
  ({
    projectId: thread().projectId,
    tracker: "github",
    host: "github.com",
    scope: "acme/app",
    key: String(number),
    displayKey: `#${number}`,
    title: `Saved title ${number}`,
    url: `https://github.com/acme/app/issues/${number}`,
    source: "manual",
    linkedAt: AT,
  }) as unknown as ThreadIssueLink;

const pullRequest = {
  host: "github.com",
  repository: "acme/app",
  number: 9,
  url: "https://github.com/acme/app/pull/9",
  source: "manual",
  linkedAt: AT,
  stack: null,
  snapshot: null,
};

const LOOK = {
  title: "Title on the tracker",
  state: { name: "Closed", category: "closed", closeReason: "completed" },
  author: { login: "octo" },
  assignees: ["ana", "ben", "cat", "dan", "eve"].map((login) => ({ login })),
  commentCount: 3,
  updatedAt: AT,
};

async function shown(
  issues: ThreadIssueLink[],
  { reads = true, pullRequests = [] }: { reads?: boolean; pullRequests?: object[] } = {},
) {
  const server = await connect({
    address: THREAD_ID,
    commands: { delay: () => {}, issueDetail: () => LOOK } as never,
    resources: { exposes: { "LinkedIssue/Look": LOOK } },
  });
  const { config, ...rest } = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...rest,
    config: { ...config, environment: { capabilities: { issues: reads } } },
  });
  let sequence = 10;
  const send = async (next: ThreadIssueLink[]) => {
    await server.sendShell({
      kind: "thread.updated",
      sequence: (sequence += 1),
      location: "active",
      thread: { ...thread(), archivedAt: null, settledAt: null, pullRequests, issues: next },
    } as unknown as IWireShellItem);
    await settled();
    flush();
  };
  await send(issues);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <div data-panel>
              <LinkedPullRequestsPanel />
            </div>
            <div data-details>
              <DetailsIssueRows />
            </div>
            <div data-hover>
              <IssueLines links={issues} />
            </div>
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
  const part = (name: string) => host.querySelector<HTMLElement>(`[data-${name}]`)!;
  const labels = (name: string) =>
    [...part(name).querySelectorAll("a")].map((row) => row.getAttribute("aria-label"));
  const press = async (name: string) => {
    const button = [...host.querySelectorAll("button")].find(
      (held) => held.textContent?.trim() === name,
    );
    expect(button, name).toBeDefined();
    button!.click();
    await settle();
  };
  return { part, labels, press, send, settle, session: server.session };
}

describe("linked issues", () => {
  it("say what the tracker says now, above the thread's pull requests", async () => {
    const app = await shown([issue(1)], { pullRequests: [pullRequest] });
    expect(app.labels("panel")[0]).toBe("Issue #1: Title on the tracker");
    const row = app.part("panel").querySelector("a")!;
    expect(row.getAttribute("href")).toBe("https://github.com/acme/app/issues/1");
    expect(row.querySelector('[aria-label="Closed"]')).not.toBeNull();
    expect(row.querySelector('[aria-label="3 comments"]')).not.toBeNull();
    expect(row.textContent).toContain("+2");
    expect([...app.part("panel").querySelectorAll("h2")].map((held) => held.textContent)).toEqual([
      "Issues",
      expect.stringContaining("Pull requests"),
    ]);
    expect(app.part("panel").textContent).toContain("1 linked");
  });

  it("keep their saved title on a server that can't read issues", async () => {
    const app = await shown([issue(1)], { reads: false });
    expect(app.labels("panel")).toEqual(["Issue #1: Saved title 1"]);
    expect(app.part("panel").textContent).not.toContain("0 linked");
    await app.send([]);
    expect(app.part("panel").textContent).toContain("No linked pull requests");
  });

  it("show one in the details card until the rest are asked for", async () => {
    const app = await shown([issue(1), issue(2), issue(3)], { reads: false });
    expect(app.labels("details")).toEqual(["Issue #1: Saved title 1"]);
    await app.press("Show 2 more");
    expect(app.labels("details")).toHaveLength(3);
    await app.press("Show less");
    expect(app.labels("details")).toHaveLength(1);
  });

  it("open beside the thread on a plain click, and leave other clicks to the browser", async () => {
    const app = await shown([issue(1)]);
    const click = async (name: string, ctrlKey: boolean) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey });
      // jsdom can't follow the link.
      window.addEventListener("click", (held) => held.preventDefault(), { once: true });
      const before = issuesOf(app.session().Panels.Right).length;
      app.part(name).querySelector("a")!.dispatchEvent(event);
      await app.settle();
      return issuesOf(app.session().Panels.Right).length - before;
    };
    expect(await click("panel", true)).toBe(0);
    expect(await click("panel", false)).toBe(1);
    expect(await click("details", false)).toBe(0);
    expect(issuesOf(app.session().Panels.Right)[0]?.DisplayKey).toBe("#1");
  });

  it("stop at eight in the hover card", async () => {
    const app = await shown(Array.from({ length: 10 }, (_, at) => issue(at + 1)));
    expect(app.part("hover").querySelectorAll("li")).toHaveLength(8);
    expect(app.part("hover").textContent).toContain("+2 more");
  });
});
