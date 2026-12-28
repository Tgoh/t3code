import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished } from "vite-plus/test";

import Dictation from "./Dictation";
import Environment from "./Environment";
import { openPullRequest } from "./LinkedPullRequests";
import type { IPullRequestPanel } from "./PullRequest";
import { PullRequestPanel } from "./PullRequestPanel";
import { Threadless } from "./PullRequestParts";
import { pullRequestsOf } from "./RightPanel";
import { loadPulls } from "./pullsLoader";
import { showPane } from "./Settings";
import { CAPABILITIES, PERMISSIONS } from "./testing/pullRequest";
import { pullList } from "./testing/pulls";
import {
  minuteAt,
  pullRequestSubject,
  workflowQuestion,
  workflowRun,
  workflowsApp,
} from "./testing/workflows";
import { WorkflowItemPane } from "./WorkflowItemPane";
import WorkflowsPage from "./WorkflowsPage";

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

const URL = "https://github.com/acme/app/pull/7";

const DETAIL = {
  provider: "github",
  capabilities: CAPABILITIES,
  viewerPermissions: PERMISSIONS,
  projectId: "project-1",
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
  mergeability: "conflicting",
  additions: 3,
  deletions: 1,
  changedFiles: 2,
  headBranch: "panel",
  baseBranch: "main",
  createdAt: minuteAt(0),
  updatedAt: minuteAt(0),
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [],
  mergeCapabilities: {},
};

async function shownWithoutThread(workflowsOn: boolean) {
  const app = await workflowsApp(workflowsOn);
  app.server.PullRequest = DETAIL;
  app.server.About = {
    runs: [workflowRun("a", "Merge #7")],
    questions: [workflowQuestion("a", 1)],
  };
  await app.open();
  await app.runtime.dispatch(
    openPullRequest,
    app.sessionId(),
    { ProjectId: "project-1", Host: "github.com", Repository: "acme/app", Number: 7 },
    URL,
    false,
  );
  await settled();
  const panel = pullRequestsOf(app.session().Panels.Right)[0] as IPullRequestPanel;
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <TreflexProvider value={app.runtime}>
        <Environment value={app.environment()}>
          <Threadless value={true}>
            <Dictation value={app.environment().Local.Dictation}>
              <PullRequestPanel panel={panel} />
            </Dictation>
          </Threadless>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  await settled();
  flush();
  return { app, host };
}

it("lists a pull request's workflow runs, and opens one", async () => {
  const { app, host } = await shownWithoutThread(true);
  const link = host.querySelector<HTMLAnchorElement>('a[href*="run=a"]');
  expect(link?.textContent).toContain("Merge #7");
  expect(link?.textContent).toContain("a: bug or intended?");
  link!.click();
  await settled();
  expect(app.address.view).toMatchObject({ Kind: "workflows", Run: "a" });
});

it("opens a run's pull request on the Pull requests page", async () => {
  const app = await workflowsApp(true, {
    storedListPreferences: () => ({ involvement: "all", state: "open" }),
    storedPullRequestViews: () => [],
    pullRequestList: () => ({ Data: pullList([]), Error: null }),
  });
  await loadPulls();
  const subject = pullRequestSubject(7);
  app.server.Details.a = {
    run: workflowRun("a", "Merge #7"),
    references: [{ ...subject, state: "open", steps: ["fix"], origin: "step" }],
  };
  await app.show(false);
  await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", PullRequest: subject.key });
  await app.sendRuns({ workflows: [], runs: [workflowRun("a", "Merge #7")], questions: [] });
  const page = app.page();
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <TreflexProvider value={app.runtime}>
        <Environment value={app.environment()}>
          <WorkflowsPage value={page}>
            <WorkflowItemPane
              pane={{ PullRequest: subject.key }}
              backTo="run"
              scrollRef={() => {}}
              onBack={() => {}}
            />
          </WorkflowsPage>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  host.querySelector<HTMLElement>('[aria-label="Open on its own page"]')!.click();
  await settled();
  expect(app.address.view).toMatchObject({ Kind: "pulls", Selected: { Number: 7 } });
});

it("shows a pull request outside a thread, without a chat to add to or runs while workflows are off", async () => {
  const { host } = await shownWithoutThread(false);
  expect(host.textContent).toContain("What it does.");
  expect(host.textContent).toContain("First remark");
  expect(host.textContent).not.toContain("Add to chat");
  expect(host.textContent).toContain("Resolve conflicts");
  expect(host.textContent).toContain("Check out");
  expect(host.textContent).not.toContain("Workflow runs");
});
