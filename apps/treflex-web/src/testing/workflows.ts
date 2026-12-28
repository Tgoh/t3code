import type {
  PullRequestDetail,
  WorkflowDefinitionChangeResult,
  WorkflowDefinitionProblem,
  WorkflowQuestion,
  WorkflowRun,
  WorkflowRunDetail,
  WorkflowRunsAbout,
  WorkflowRunSubject,
  WorkflowRunsUpdate,
} from "@t3tools/contracts";
import { fireResource, settled } from "treflex";

import { loadInbox } from "../inboxLoader";
import { definitionsView, workflowsView } from "../Infrastructure/address";
import type { IIssueReference } from "../Infrastructure/issues";
import type { IPullRequestReference } from "../Infrastructure/pullRequests";
import { serverFailure } from "../Infrastructure/serverError";
import type { IWorkflowAnswer } from "../Infrastructure/workflows";
import { openView } from "../Settings";
import type { IWorkflowsPage } from "../WorkflowsPage";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  replayProvider,
  WIRE_SETTINGS,
} from "./server";

export const minuteAt = (minute: number) =>
  new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();

export const workflowRun = (
  runId: string,
  title: string,
  more: Partial<WorkflowRun> = {},
): WorkflowRun => ({
  runId,
  workflow: "issue-triage",
  version: 1,
  title,
  status: "waiting",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: minuteAt(0),
  updatedAt: minuteAt(0),
  endedAt: null,
  ...more,
});

export const workflowQuestion = (
  runId: string,
  minute: number,
  more: Partial<WorkflowQuestion> = {},
): WorkflowQuestion => ({
  runId,
  name: "triage",
  request: { title: `${runId}: bug or intended?`, choices: ["Bug", "Intended"] },
  askedAt: minuteAt(minute),
  thread: null,
  ...more,
});

export const pullRequestSubject = (number: number): WorkflowRunSubject => ({
  kind: "pullRequest",
  key: JSON.stringify(["github.com", "o/r", number]),
  address: { projectId: "project-1", host: "github.com", repository: "o/r", number },
  title: `Fix ${number}`,
  url: `https://github.com/o/r/pull/${number}`,
});

export const issueSubject = (number: number): WorkflowRunSubject => ({
  kind: "issue",
  key: JSON.stringify(["github", "github.com", "o/r", String(number)]),
  address: {
    projectId: "project-1",
    tracker: "github",
    host: "github.com",
    scope: "o/r",
    key: String(number),
  },
  title: `Crash ${number}`,
  url: `https://github.com/o/r/issues/${number}`,
});

/** The app with workflows on in Labs, whose server answers from `server`. */
export async function workflowsApp(on = true, commands: IEffectStubs = {}) {
  await loadInbox();
  const server = {
    Details: {} as Record<string, Partial<WorkflowRunDetail>>,
    Answers: [] as IWorkflowAnswer[],
    /** Why it refuses the next answers, or null to take them. */
    Refusal: null as string | null,
    /** Holds each answer's reply until it settles. */
    Reply: null as Promise<void> | null,
    Cancelled: [] as string[],
    Resumed: [] as string[],
    Reads: [] as string[],
    /** What the host answers for a pull request, or null for having none. */
    PullRequest: null as object | null,
    PullRequestReads: [] as number[],
    IssueReads: [] as string[],
    /** The runs about any pull request. */
    About: { runs: [], questions: [] } as WorkflowRunsAbout,
    /** The workflow files' text, by name. */
    Files: {} as Record<string, string>,
    Broken: {} as Record<string, WorkflowDefinitionProblem[]>,
    Revision: 1,
    FileReads: 0,
    /** Holds each read of the files, made before it settles. */
    Reading: null as Promise<void> | null,
    /** What the next saves and deletes come to. */
    Change: { changed: true, problems: [] } as WorkflowDefinitionChangeResult,
  };
  const app = await connect({
    commands: {
      workflowRun: ({ RunId }: { RunId: string }) => {
        server.Reads.push(RunId);
        const held = server.Details[RunId];
        if (held !== undefined) return { questions: [], steps: [], references: [], ...held };
        const listed = page()?.Runs?.runs.find((run) => run.runId === RunId);
        return listed === undefined
          ? null
          : { run: JSON.parse(JSON.stringify(listed)), questions: [], steps: [], references: [] };
      },
      answerWorkflow: async ({ RunId, Name, Choice, Reason }: IWorkflowAnswer) => {
        server.Answers.push({ RunId, Name, Choice, Reason });
        await server.Reply;
        if (server.Refusal !== null) throw serverFailure(server.Refusal);
      },
      pullRequestDetail: ({ Reference }: { Reference: IPullRequestReference }) => {
        server.PullRequestReads.push(Reference.Number);
        return server.PullRequest as PullRequestDetail | null;
      },
      listBranches: () => ({ Refs: [], NextCursor: null, Total: 0 }),
      issueDetail: ({ Reference }: { Reference: IIssueReference }) => {
        server.IssueReads.push(Reference.Key);
        return { displayKey: `#${Reference.Key}`, comments: [], commentsCursor: null } as never;
      },
      pullRequestActivity: () => ({
        comments: [
          {
            id: "1",
            kind: "issue-comment",
            author: { login: "ana", avatarUrl: null },
            body: "First remark",
            createdAt: minuteAt(0),
            url: null,
            path: null,
            reviewState: null,
          },
        ],
        commentCount: 1,
        commentsTruncated: false,
        reviewThreads: [],
        commits: [],
      }),
      workflowRunsAbout: () => server.About,
      cancelWorkflow: ({ RunId }: { RunId: string }) => {
        if (server.Refusal !== null) throw serverFailure(server.Refusal);
        server.Cancelled.push(RunId);
      },
      resumeWorkflow: ({ RunId }: { RunId: string }) => void server.Resumed.push(RunId),
      workflowFiles: async () => {
        server.FileReads += 1;
        const files = Object.entries(server.Files);
        await server.Reading;
        if (server.Refusal !== null) throw serverFailure(server.Refusal);
        return {
          directory: "/state/workflows",
          single: false,
          files: files.map(([name, source]) => ({
            name,
            source,
            workflows: [`${name.replace(/\.\w+$/, "")}@1`],
            problems: server.Broken[name] ?? [],
          })),
          problems: [],
          revision: server.Revision,
          problem: null,
        };
      },
      saveWorkflowFile: async ({ Name, Source }: { Name: string; Source: string }) => {
        await server.Reply;
        if (server.Refusal !== null) throw serverFailure(server.Refusal);
        if (server.Change.changed) server.Files[Name] = Source;
        return server.Change;
      },
      deleteWorkflowFile: async ({ Name }: { Name: string }) => {
        await server.Reply;
        if (server.Refusal !== null) throw serverFailure(server.Refusal);
        if (server.Change.changed) delete server.Files[Name];
        return server.Change;
      },
      ...commands,
    },
  });
  const page = (): IWorkflowsPage | null => app.environment().Local.WorkflowsPage;
  const turn = async (enabled: boolean) => {
    const snapshot = configSnapshot([replayProvider()], {
      ...WIRE_SETTINGS,
      favorites: [],
      workflowsEnabled: enabled,
    });
    await app.sendConfig({
      ...snapshot,
      config: { ...snapshot.config, environment: { capabilities: {} } },
    });
    await settled();
  };
  await turn(on);
  return {
    ...app,
    server,
    page: () => page()!,
    turn,
    show: async (queue: boolean, run: string | null = null, detail = false) => {
      await app.runtime.dispatch(
        openView,
        app.envId(),
        workflowsView({ Queue: queue, Run: run, Detail: detail }),
      );
      await settled();
    },
    /** Opens the workflow files, or `file`, and takes in the server's list of runs. */
    showFiles: async (file: string | null = null) => {
      await app.runtime.dispatch(
        openView,
        app.envId(),
        definitionsView({ Run: null, Env: null }, file),
      );
      if (page()!.Runs === null)
        await fireResource(app.runtime, page()!, "Workflows/Runs", {
          Update: { workflows: [], runs: [], questions: [] },
        });
      await settled();
    },
    sendRuns: async (Update: WorkflowRunsUpdate) => {
      await fireResource(app.runtime, page()!, "Workflows/Runs", { Update });
      await settled();
    },
  };
}
