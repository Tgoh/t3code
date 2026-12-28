import { fireResource, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { commandThreadId, openSideThread } from "./Environment";
import { closeRunDetail, openRunDetail, showPane } from "./Settings";
import { THREAD_ID } from "./testing/threadFixture";
import {
  minuteAt,
  issueSubject,
  pullRequestSubject,
  workflowQuestion,
  workflowRun,
  workflowsApp,
} from "./testing/workflows";
import {
  answerQuestion,
  cancelRun,
  chooseWorkflow,
  pickRow,
  stepPick,
  workflowInbox,
  writeReason,
} from "./WorkflowsPage";

const two = {
  workflows: [],
  runs: [workflowRun("a", "#1 Crash"), workflowRun("b", "#2 Slow")],
  questions: [workflowQuestion("a", 1), workflowQuestion("b", 2)],
};

type IApp = Awaited<ReturnType<typeof workflowsApp>>;

const inbox = (app: IApp) => app.runtime.select(workflowInbox, app.page());
const picked = (app: IApp) => inbox(app).Selected?.runId ?? null;
const askKey = (app: IApp) => inbox(app).Selected!.ask!.key;
const following = (app: IApp) =>
  app.runtime.resources().some((row) => row.key === "Workflows/Runs");
const threadStreams = (app: IApp) =>
  app.runtime
    .resources()
    .filter((row) => row.key === "Thread/Stream")
    .map((row) => (row.params as unknown as { ThreadId: string }).ThreadId);
const answer = async (app: IApp, choice: string) => {
  await app.runtime.dispatch(answerQuestion, app.envId(), askKey(app), choice);
  await settled();
};

describe("the Workflows page", () => {
  it("follows the server's runs only while the page is open and workflows are on in Labs", async () => {
    const app = await workflowsApp(false);
    expect(following(app)).toBe(false);
    await app.show(false);
    expect(following(app)).toBe(false);
    await app.turn(true);
    expect(following(app)).toBe(true);
    await app.sendRuns(two);
    await app.turn(false);
    expect(following(app)).toBe(false);
    expect(app.page().Runs).toBeNull();
    await app.turn(true);
    expect(following(app)).toBe(true);
    await app.go(-1);
    expect(app.page()).toBeNull();
    expect(following(app)).toBe(false);
  });

  it("moves on once an answer is taken, and stays put with the reason when it isn't", async () => {
    const app = await workflowsApp();
    await app.show(true);
    await app.sendRuns(two);
    expect(picked(app)).toBe("a");

    app.server.Refusal = "This question is no longer open";
    await app.runtime.dispatch(writeReason, app.envId(), askKey(app), " Seen before ");
    await answer(app, "Bug");
    expect(picked(app)).toBe("a");
    expect(app.page().Failures[askKey(app)]).toContain("no longer open");

    app.server.Refusal = null;
    await answer(app, "Bug");
    expect(picked(app)).toBe("b");
    expect(app.page().Failures).toEqual({});
    expect(app.environment().Local.WorkflowReasons).toEqual({});

    await answer(app, "Intended");
    expect(inbox(app).Selected).toBeNull();
    expect(inbox(app).Waiting).toBe(0);
    expect(inbox(app).Queue.map((row) => row.runId)).toEqual(["a", "b"]);
    expect(app.server.Answers).toEqual([
      { RunId: "a", Name: "triage", Choice: "Bug", Reason: "Seen before" },
      { RunId: "a", Name: "triage", Choice: "Bug", Reason: "Seen before" },
      { RunId: "b", Name: "triage", Choice: "Intended", Reason: "" },
    ]);
  });

  it("asks for a required reason before it sends", async () => {
    const app = await workflowsApp();
    await app.show(true);
    await app.sendRuns({
      ...two,
      questions: [
        workflowQuestion("a", 1, {
          request: {
            title: "Ship?",
            choices: ["No"],
            choiceDetails: [{ value: "No", requireReason: true }],
          },
        }),
      ],
    });
    await answer(app, "No");
    expect(app.server.Answers).toEqual([]);
    expect(app.page().Armed).toEqual({ Key: askKey(app), Choice: "No" });
  });

  it("leaves someone who moved on while an answer was sending where they are", async () => {
    const app = await workflowsApp();
    await app.show(true);
    await app.sendRuns({
      workflows: [],
      runs: [...two.runs, workflowRun("c", "#3 Typo")],
      questions: [...two.questions, workflowQuestion("c", 3)],
    });
    let reply = () => {};
    app.server.Reply = new Promise((resolve) => (reply = resolve));
    const sent = app.runtime.dispatch(answerQuestion, app.envId(), askKey(app), "Bug");
    await app.runtime.dispatch(stepPick, app.page().$Id, 1);
    await app.runtime.dispatch(stepPick, app.page().$Id, 1);
    expect(picked(app)).toBe("c");
    reply();
    await sent;
    expect(picked(app)).toBe("c");
  });

  it("keeps a question closed elsewhere on screen until another is picked", async () => {
    const app = await workflowsApp();
    await app.show(true);
    await app.sendRuns(two);
    const key = askKey(app);
    await app.sendRuns({ ...two, questions: [two.questions[1]!] });
    expect(picked(app)).toBe("a");
    expect(inbox(app).ClosedElsewhere).toBe(key);
    await app.runtime.dispatch(stepPick, app.page().$Id, 1);
    expect(picked(app)).toBe("b");
    expect(inbox(app).Queue.map((row) => row.runId)).toEqual(["b"]);
  });

  it("shows a run its link names though the list leaves it out, and says when there's none", async () => {
    const app = await workflowsApp();
    app.server.Details.old = {
      run: workflowRun("old", "Last month", { status: "completed", endedAt: minuteAt(5) }),
    };
    await app.show(false, "old");
    await app.sendRuns(two);
    expect(picked(app)).toBe("old");
    await app.show(false, "gone");
    expect(inbox(app).NamedMissing).toBe(true);
  });

  it("reads the shown run again whenever the list moves on, and not once it has ended", async () => {
    const app = await workflowsApp();
    await app.show(false);
    await app.sendRuns({ ...two, questions: [] });
    expect(app.server.Reads).toEqual(["a"]);
    await app.sendRuns({ ...two, questions: [] });
    expect(app.server.Reads).toEqual(["a", "a"]);
    const ended = [
      workflowRun("a", "#1 Crash", { status: "completed", endedAt: minuteAt(9) }),
      two.runs[1]!,
    ];
    await app.sendRuns({ ...two, runs: ended, questions: [] });
    await app.sendRuns({ ...two, runs: ended, questions: [] });
    expect(app.server.Reads).toEqual(["a", "a", "a"]);
  });

  it("goes back from a question's run to the question, by the button and by the browser", async () => {
    const app = await workflowsApp();
    await app.show(true);
    await app.sendRuns(two);
    await app.runtime.dispatch(pickRow, app.page().$Id, inbox(app).Queue[1]!.key);
    const entries = app.address.history.entries.length;
    await app.runtime.dispatch(openRunDetail, app.envId(), "b");
    expect(app.page().RunOpen).toBe(true);
    expect(app.address.history.entries).toHaveLength(entries + 1);
    await app.runtime.dispatch(closeRunDetail, app.envId());
    await settled();
    expect(app.page().RunOpen).toBe(false);
    expect(picked(app)).toBe("b");
    expect(app.address.view).toMatchObject({ Queue: true, Run: "b", Detail: false });
    await app.go(1);
    expect(app.page().RunOpen).toBe(true);
    await app.go(-1);
    expect(picked(app)).toBe("b");
  });

  it("keeps the pick across the two views and a filter that hides it", async () => {
    const app = await workflowsApp();
    await app.show(true);
    await app.sendRuns({
      ...two,
      workflows: [],
      runs: [two.runs[0]!, workflowRun("b", "#2 Slow", { workflow: "pr-review" })],
    });
    await app.runtime.dispatch(stepPick, app.page().$Id, 1);
    await app.show(false);
    expect(picked(app)).toBe("b");
    await app.runtime.dispatch(chooseWorkflow, app.page().$Id, "issue-triage");
    expect(inbox(app).Queue.map((row) => row.runId)).toEqual(["a"]);
  });

  it("follows an agent's thread while it's shown, and leaves it with its run", async () => {
    const app = await workflowsApp();
    await app.open();
    await app.show(false);
    await app.sendRuns(two);
    const entries = app.address.history.entries.length;
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", ThreadId: "agent-1" });
    await settled();
    expect(threadStreams(app)).toEqual([THREAD_ID, "agent-1"]);
    expect(app.environment().Local.SelectedThreadId).toBe(THREAD_ID);
    expect(app.address.view).toMatchObject({ Run: "a", Pane: "agent-1" });
    expect(app.address.history.entries).toHaveLength(entries);

    const row = (runId: string) => inbox(app).Queue.find((held) => held.runId === runId)!.key;
    await app.runtime.dispatch(pickRow, app.page().$Id, row("a"));
    await settled();
    expect(app.address.view).toMatchObject({ Pane: "agent-1" });
    await app.runtime.dispatch(pickRow, app.page().$Id, row("b"));
    await settled();
    expect(app.address.view).toMatchObject({ Pane: null });
    expect(threadStreams(app)).toEqual([THREAD_ID]);

    await app.runtime.dispatch(showPane, app.envId(), { RunId: "b", ThreadId: "agent-2" });
    await app.go(-1);
    expect(app.page()).toBeNull();
    expect(threadStreams(app)).toEqual([THREAD_ID]);
  });

  it("follows a run's pull request while it's shown, and moves to the next row's own", async () => {
    const app = await workflowsApp();
    const [first, second] = [pullRequestSubject(1), pullRequestSubject(2)];
    app.server.Details.a = {
      run: workflowRun("a", "#1 Crash"),
      references: [{ ...first, state: "open", steps: ["fix"], origin: "step" }],
    };
    await app.show(false);
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", PullRequest: first.key });
    await app.sendRuns({
      workflows: [],
      runs: [
        workflowRun("a", "#1 Crash"),
        workflowRun("b", "#2 Slow", { subject: second }),
        workflowRun("c", "#3 Odd"),
      ],
      questions: [],
    });
    const changes = () =>
      app.runtime.resources().filter((row) => row.key === "PullRequest/Changes").length;
    expect(app.address.view).toMatchObject({ Run: "a", Pane: null, PullRequest: first.key });
    expect(app.page().PullRequest).toMatchObject({ Reference: { Number: 1 }, Missing: true });
    expect(changes()).toBe(1);

    const pick = async (runId: string) => {
      const row = inbox(app).Queue.find((held) => held.runId === runId)!.key;
      await app.runtime.dispatch(pickRow, app.page().$Id, row);
      await settled();
    };
    await pick("b");
    expect(app.address.view).toMatchObject({ Run: "b", PullRequest: second.key });
    expect(app.server.PullRequestReads).toEqual([1, 2]);
    expect(changes()).toBe(1);
    await pick("c");
    expect(app.address.view).toMatchObject({ PullRequest: null });
    expect(app.page().PullRequest).toBeNull();
    expect(changes()).toBe(0);
  });

  it("reads a run's issue once while it's shown, and leaves it for the next row's pull request", async () => {
    const app = await workflowsApp();
    const [issue, pullRequest] = [issueSubject(7), pullRequestSubject(2)];
    await app.show(false);
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", Issue: issue.key });
    const runs = {
      workflows: [],
      runs: [
        workflowRun("a", "#1 Crash", { subject: issue }),
        workflowRun("b", "#2 Slow", { subject: pullRequest }),
      ],
      questions: [],
    };
    await app.sendRuns(runs);
    await app.sendRuns(runs);
    expect(app.address.view).toMatchObject({ Run: "a", PullRequest: null, Issue: issue.key });
    expect(app.page().Issue).toMatchObject({ Url: issue.url, Detail: { displayKey: "#7" } });
    expect(app.server.IssueReads).toEqual(["7"]);

    const next = inbox(app).Queue.find((held) => held.runId === "b")!.key;
    await app.runtime.dispatch(pickRow, app.page().$Id, next);
    await settled();
    expect(app.address.view).toMatchObject({ Issue: null, PullRequest: pullRequest.key });
    expect(app.page().Issue).toBeNull();
  });

  it("opens a subagent of an agent's thread in the main view, not beside the thread the page covers", async () => {
    const app = await workflowsApp();
    await app.open();
    await app.show(false);
    await app.sendRuns(two);
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", ThreadId: "agent-1" });
    await app.runtime.dispatch(openSideThread, app.envId(), "sub", "primary");
    await settled();
    expect(app.page()).toBeNull();
    expect(app.environment().Local.SelectedThreadId).toBe("sub");
    expect(app.environment().Local.ThreadSessions[THREAD_ID]!.Panels.Right.Surfaces).toEqual([]);
    expect(threadStreams(app)).toEqual(["sub"]);
  });

  it("gives the palette and the thread shortcuts no thread to act on while it covers one", async () => {
    const app = await workflowsApp();
    await app.open();
    const target = () => app.runtime.select(commandThreadId, app.environment());
    expect(target()).toBe(THREAD_ID);
    await app.show(false);
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", ThreadId: "agent-1" });
    expect(target()).toBeNull();
    await app.go(-1);
    expect(target()).toBe(THREAD_ID);
  });

  it("says a run's thread is gone once, without asking the server for it again", async () => {
    const app = await workflowsApp();
    await app.show(false);
    await app.sendRuns(two);
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", ThreadId: "gone" });
    await settled();
    const thread = app.environment().Replica.OpenThreads["gone"]!;
    await fireResource(app.runtime, thread, "Thread/Stream", { Missing: true });
    await settled();
    expect(app.page().LostPane).toBe("gone");
    expect(threadStreams(app)).toEqual([]);
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", ThreadId: "agent-1" });
    await settled();
    expect(app.page().LostPane).toBeNull();
    expect(threadStreams(app)).toEqual(["agent-1"]);
  });

  it("goes back from a thread opened over a question's run to the run, then the question", async () => {
    const app = await workflowsApp();
    await app.show(true);
    await app.sendRuns(two);
    const entries = app.address.history.entries.length;
    await app.runtime.dispatch(openRunDetail, app.envId(), "a");
    await app.runtime.dispatch(showPane, app.envId(), { RunId: "a", ThreadId: "agent-1" });
    await app.runtime.dispatch(showPane, app.envId(), null);
    expect(app.page().RunOpen).toBe(true);
    await app.runtime.dispatch(closeRunDetail, app.envId());
    await settled();
    expect(app.page().RunOpen).toBe(false);
    expect(app.address.view).toMatchObject({ Run: "a", Detail: false, Pane: null });
    expect(app.address.history.entries).toHaveLength(entries + 1);
  });

  it("says why a run couldn't be cancelled", async () => {
    const app = await workflowsApp();
    await app.show(false);
    await app.sendRuns(two);
    await app.runtime.dispatch(cancelRun, app.envId(), "a");
    expect(app.server.Cancelled).toEqual(["a"]);
    expect(app.takeToasts()).toEqual([]);
    app.server.Refusal = "It has already ended";
    await app.runtime.dispatch(cancelRun, app.envId(), "a");
    expect(JSON.stringify(app.takeToasts())).toContain("It has already ended");
  });
});
