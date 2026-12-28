import type { WorkflowRunDetail, WorkflowRunsUpdate } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** The server's recent runs and open questions: the whole list, then what changed in it. */
    workflowRuns: {
      params: { EnvironmentId: string };
      message: { Update: WorkflowRunsUpdate } | { Error: string };
    };
  }
}

interface IWorkflowRunEffect extends Effect {
  $Type: "workflowRun";
  EnvironmentId: string;
  RunId: string;
}

/** One run with its steps, or null when the server answers that it has no such run. */
export const workflowRunEffect = defineEffect<IWorkflowRunEffect, WorkflowRunDetail | null>(
  "workflowRun",
);

export interface IWorkflowAnswer {
  RunId: string;
  Name: string;
  Choice: string;
  /** Empty for an answer without one. */
  Reason: string;
}

interface IAnswerWorkflowEffect extends Effect, IWorkflowAnswer {
  $Type: "answerWorkflow";
  EnvironmentId: string;
}

export const answerWorkflowEffect = defineEffect<IAnswerWorkflowEffect, void>("answerWorkflow");

interface IResumeWorkflowEffect extends Effect {
  $Type: "resumeWorkflow";
  EnvironmentId: string;
  RunId: string;
}

export const resumeWorkflowEffect = defineEffect<IResumeWorkflowEffect, void>("resumeWorkflow");

interface ICancelWorkflowEffect extends Effect {
  $Type: "cancelWorkflow";
  EnvironmentId: string;
  RunId: string;
}

export const cancelWorkflowEffect = defineEffect<ICancelWorkflowEffect, void>("cancelWorkflow");
