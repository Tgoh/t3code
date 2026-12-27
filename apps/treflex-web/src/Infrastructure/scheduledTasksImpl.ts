import {
  request,
  requestGuarded,
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
  RpcPermissionGuard,
  subscribe,
} from "@t3tools/client-runtime/rpc";
import { ScheduledTaskId, ScheduledTaskWebhookDeliveryId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation, type ResourceImplementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { failureText, followLive } from "./followItems";
import {
  changeScheduledTaskEffect,
  type IAnswer,
  type IScheduledTaskChange,
  saveScheduledTaskEffect,
  webhookDeliveriesEffect,
  webhookDeliveryEffect,
} from "./scheduledTasks";
import { isServerError, refusalOf } from "./serverError";

export const scheduledTasks: ResourceImplementation<"scheduledTasks"> = (params, r) => {
  r.expose({ Data: null, Error: null });
  return followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.scheduledTasksSubscribe,
      {},
      {
        onExpectedFailure: (cause) =>
          Effect.sync(() => r.expose({ Data: null, Error: failureText(cause) })),
      },
    ),
    (list) => Effect.sync(() => r.expose({ Data: list, Error: null })),
  );
};

const allowAll = { authorize: () => Effect.void };

function changeRequest(change: IScheduledTaskChange, id: ScheduledTaskId) {
  switch (change) {
    case "enable":
    case "disable":
      return Effect.asVoid(
        requestGuarded(WS_METHODS.scheduledTasksSetEnabled, { id, enabled: change === "enable" }),
      );
    case "run":
      return Effect.asVoid(requestGuarded(WS_METHODS.scheduledTasksRunNow, { id }));
    case "delete":
      return Effect.asVoid(requestGuarded(WS_METHODS.scheduledTasksDelete, { id }));
    case "rotate":
      return Effect.asVoid(requestGuarded(WS_METHODS.scheduledTasksRotateWebhookToken, { id }));
  }
}

async function answerOf<T>(work: Promise<T>): Promise<IAnswer<T>> {
  try {
    return { Data: await work, Error: null };
  } catch (error) {
    if (isServerError(error)) return { Data: null, Error: error.message };
    throw error;
  }
}

export const scheduledTaskImplementations = [
  implementation(changeScheduledTaskEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      changeRequest(input.Change, ScheduledTaskId.make(input.TaskId)).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(saveScheduledTaskEffect, (input) =>
    refusalOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.scheduledTasksUpsert, input.Input).pipe(
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
  implementation(webhookDeliveriesEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.scheduledTasksListWebhookDeliveries, {
          id: ScheduledTaskId.make(input.TaskId),
          acceptAnyOutcome: true,
        }),
      ).then((result) => result.deliveries),
    ),
  ),
  implementation(webhookDeliveryEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.scheduledTasksGetWebhookDelivery, {
          id: ScheduledTaskId.make(input.TaskId),
          deliveryId: ScheduledTaskWebhookDeliveryId.make(input.DeliveryId),
          acceptAnyOutcome: true,
        }),
      ).then((result) => result.delivery),
    ),
  ),
];
