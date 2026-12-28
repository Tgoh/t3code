import {
  request,
  requestGuarded,
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
  RpcPermissionGuard,
  subscribe,
} from "@t3tools/client-runtime/rpc";
import { WorkflowRequestError, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { implementation, type ResourceImplementation } from "treflex";

import { errorText } from "../errorText";
import { loadInbox } from "../inboxLoader";
import { inEnvironment } from "./commandsImpl";
import { failureText, followLive } from "./followItems";
import { isServerError } from "./serverError";
import {
  answerWorkflowEffect,
  cancelWorkflowEffect,
  deleteWorkflowFileEffect,
  resumeWorkflowEffect,
  saveWorkflowFileEffect,
  workflowFilesEffect,
  workflowRunEffect,
  workflowRunsAboutEffect,
} from "./workflows";

const allowAll = { authorize: () => Effect.void };
const isWorkflowRequestError = Schema.is(WorkflowRequestError);

export const workflowRuns: ResourceImplementation<"workflowRuns"> = async (params, r) => {
  try {
    await loadInbox();
  } catch (error) {
    await r.emit({ Error: errorText(error) });
    return;
  }
  await followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.workflowsSubscribe,
      { changes: true },
      {
        onExpectedFailure: (cause) => Effect.promise(() => r.emit({ Error: failureText(cause) })),
      },
    ),
    (update) => Effect.promise(() => r.emit({ Update: update })),
  );
};

export const workflowImplementations = [
  implementation(workflowRunEffect, async (input) => {
    try {
      return await inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.workflowsGet, { runId: input.RunId }),
      );
    } catch (error) {
      if (isServerError(error) && isWorkflowRequestError(error.cause)) return null;
      throw error;
    }
  }),
  implementation(workflowRunsAboutEffect, (input) =>
    inEnvironment(input.EnvironmentId, request(WS_METHODS.workflowsAbout, input.Item)),
  ),
  implementation(answerWorkflowEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.workflowsAnswer, {
        runId: input.RunId,
        name: input.Name,
        choice: input.Choice,
        ...(input.Reason === "" ? {} : { reason: input.Reason }),
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
  implementation(resumeWorkflowEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.workflowsResume, { runId: input.RunId }).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(cancelWorkflowEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.workflowsCancel, { runId: input.RunId }).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(workflowFilesEffect, (input) =>
    inEnvironment(input.EnvironmentId, request(WS_METHODS.workflowsGetDefinition, {})),
  ),
  implementation(saveWorkflowFileEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.workflowsSaveDefinition, {
        name: input.Name,
        source: input.Source,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    ),
  ),
  implementation(deleteWorkflowFileEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.workflowsDeleteDefinition, { name: input.Name }).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    ),
  ),
];
