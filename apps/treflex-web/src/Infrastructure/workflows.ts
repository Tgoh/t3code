import type {
  WorkflowDefinitionChangeResult,
  WorkflowDefinitionFiles,
  WorkflowRunDetail,
  WorkflowRunsAbout,
  WorkflowRunsAboutInput,
  WorkflowRunsUpdate,
} from "@t3tools/contracts";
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

interface IWorkflowRunsAboutEffect extends Effect {
  $Type: "workflowRunsAbout";
  EnvironmentId: string;
  Item: WorkflowRunsAboutInput;
}

/** The runs about a pull request or issue, older ones the list leaves out included. */
export const workflowRunsAboutEffect = defineEffect<IWorkflowRunsAboutEffect, WorkflowRunsAbout>(
  "workflowRunsAbout",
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

interface IWorkflowFilesEffect extends Effect {
  $Type: "workflowFiles";
  EnvironmentId: string;
}

/** The files that define the server's workflows, with their text. */
export const workflowFilesEffect = defineEffect<IWorkflowFilesEffect, WorkflowDefinitionFiles>(
  "workflowFiles",
);

interface ISaveWorkflowFileEffect extends Effect {
  $Type: "saveWorkflowFile";
  EnvironmentId: string;
  Name: string;
  Source: string;
}

/** Writes a file the server finds nothing wrong with; its answer says when it wasn't written. */
export const saveWorkflowFileEffect = defineEffect<
  ISaveWorkflowFileEffect,
  WorkflowDefinitionChangeResult
>("saveWorkflowFile");

interface IDeleteWorkflowFileEffect extends Effect {
  $Type: "deleteWorkflowFile";
  EnvironmentId: string;
  Name: string;
}

export const deleteWorkflowFileEffect = defineEffect<
  IDeleteWorkflowFileEffect,
  WorkflowDefinitionChangeResult
>("deleteWorkflowFile");
