import type {
  WorkflowQuestion,
  WorkflowRun,
  WorkflowRunDetail,
  WorkflowRunsUpdate,
} from "@t3tools/contracts";
import { fireResource, settled } from "treflex";

import { loadInbox } from "../inboxLoader";
import { workflowsView } from "../Infrastructure/address";
import { serverFailure } from "../Infrastructure/serverError";
import type { IWorkflowAnswer } from "../Infrastructure/workflows";
import { openView } from "../Settings";
import type { IWorkflowsPage } from "../WorkflowsPage";
import { configSnapshot, connect, replayProvider, WIRE_SETTINGS } from "./server";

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

/** The app with workflows on in Labs, whose server answers from `server`. */
export async function workflowsApp(on = true) {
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
      cancelWorkflow: ({ RunId }: { RunId: string }) => {
        if (server.Refusal !== null) throw serverFailure(server.Refusal);
        server.Cancelled.push(RunId);
      },
      resumeWorkflow: ({ RunId }: { RunId: string }) => void server.Resumed.push(RunId),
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
    sendRuns: async (Update: WorkflowRunsUpdate) => {
      await fireResource(app.runtime, page()!, "Workflows/Runs", { Update });
      await settled();
    },
  };
}
