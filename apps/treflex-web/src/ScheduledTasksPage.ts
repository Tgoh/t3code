import type {
  ScheduledTaskUpsertInput,
  ScheduledTaskWebhookDelivery,
  ScheduledTaskWebhookDeliverySummary,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  open,
  type OpenGenerator,
  openResource,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  changeScheduledTaskEffect,
  type IAnswer,
  type IScheduledTaskChange,
  saveScheduledTaskEffect,
  webhookDeliveriesEffect,
  webhookDeliveryEffect,
} from "./Infrastructure/scheduledTasks";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";

declare module "treflex" {
  interface ResourceRegistry {
    "ScheduledTasks/List": { type: "scheduledTasks" };
  }
}

/** The Scheduled tasks page's live list, which closes with it. */
export interface IScheduledTasksPage extends Entity<IScheduledTasksPage> {
  EnvironmentId: string;
  /** The tasks a change is on its way for. */
  Changing: string[];
}

export function getDefaultScheduledTasksPage(
  environmentId: string,
): Omit<IScheduledTasksPage, "$Id"> {
  return { EnvironmentId: environmentId, Changing: [] };
}

export const openScheduledTasks = action(function* openScheduledTasks(
  draft: IScheduledTasksPage,
): ActionGenerator {
  yield* openResource(draft, "ScheduledTasks/List", {
    type: "scheduledTasks",
    params: { EnvironmentId: draft.EnvironmentId },
  });
});

// Follows act in ScheduledTaskRow, apps/web/src/components/settings/ScheduledTasksSettings.tsx.
export const changeTask = action(function* changeTask(
  draft: IScheduledTasksPage,
  taskId: string,
  change: Exclude<IScheduledTaskChange, "rotate">,
): OpenGenerator {
  if (draft.Changing.includes(taskId)) return;
  draft.Changing.push(taskId);
  const [failure] = yield* attempt(
    open(
      changeScheduledTaskEffect({
        EnvironmentId: draft.EnvironmentId,
        TaskId: taskId,
        Change: change,
      }),
    ),
    ServerError,
  );
  draft.Changing = draft.Changing.filter((held) => held !== taskId);
  if (failure) yield* toastFailure("Could not update scheduled task", failure);
});

/** Saves a task, answering with the server's refusal or null. */
export const saveTask = action(
  function* saveTask(
    draft: IScheduledTasksPage,
    input: ScheduledTaskUpsertInput,
  ): OpenGenerator<string | null> {
    return yield* open(
      saveScheduledTaskEffect({ EnvironmentId: draft.EnvironmentId, Input: input }),
    );
  },
  { redactArgs: true },
);

// Follows rotateUrl in WebhookEndpointField, apps/web/src/components/settings/ScheduledTasksSettings.tsx.
/** Replaces a task's webhook URL, answering with the server's refusal or null. */
export const rotateWebhook = action(function* rotateWebhook(
  draft: IScheduledTasksPage,
  taskId: string,
): OpenGenerator<string | null> {
  const [failure] = yield* attempt(
    open(
      changeScheduledTaskEffect({
        EnvironmentId: draft.EnvironmentId,
        TaskId: taskId,
        Change: "rotate",
      }),
    ),
    ServerError,
  );
  return failure?.message ?? null;
});

export const readDeliveries = action(function* readDeliveries(
  draft: IScheduledTasksPage,
  taskId: string,
): OpenGenerator<IAnswer<readonly ScheduledTaskWebhookDeliverySummary[]>> {
  return yield* open(
    webhookDeliveriesEffect({ EnvironmentId: draft.EnvironmentId, TaskId: taskId }),
  );
});

export const readDelivery = action(function* readDelivery(
  draft: IScheduledTasksPage,
  taskId: string,
  deliveryId: string,
): OpenGenerator<IAnswer<ScheduledTaskWebhookDelivery>> {
  return yield* open(
    webhookDeliveryEffect({
      EnvironmentId: draft.EnvironmentId,
      TaskId: taskId,
      DeliveryId: deliveryId,
    }),
  );
});

export default createProvider<IScheduledTasksPage>("ScheduledTasksPage");
