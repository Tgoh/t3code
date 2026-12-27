import type {
  ScheduledTaskListResult,
  ScheduledTaskUpsertInput,
  ScheduledTaskWebhookDelivery,
  ScheduledTaskWebhookDeliverySummary,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

/** A webhook task's `webhook` holds its secret address, so this is never copied into main state. */
export interface IScheduledTaskList {
  Data: ScheduledTaskListResult | null;
  Error: string | null;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    scheduledTasks: {
      params: { EnvironmentId: string };
      value: IScheduledTaskList;
    };
  }
}

export type IScheduledTaskChange = "enable" | "disable" | "run" | "delete" | "rotate";

interface IChangeScheduledTaskEffect extends Effect {
  $Type: "changeScheduledTask";
  EnvironmentId: string;
  TaskId: string;
  Change: IScheduledTaskChange;
}

export const changeScheduledTaskEffect = defineEffect<IChangeScheduledTaskEffect, void>(
  "changeScheduledTask",
);

interface ISaveScheduledTaskEffect extends Effect {
  $Type: "saveScheduledTask";
  EnvironmentId: string;
  Input: ScheduledTaskUpsertInput;
}

/** Answers with the server's refusal or null, as the input can hold a signing secret. */
export const saveScheduledTaskEffect = defineEffect<ISaveScheduledTaskEffect, string | null>(
  "saveScheduledTask",
  { redact: true },
);

export type IAnswer<T> = { Data: T; Error: null } | { Data: null; Error: string };

interface IWebhookDeliveriesEffect extends Effect {
  $Type: "webhookDeliveries";
  EnvironmentId: string;
  TaskId: string;
}

export const webhookDeliveriesEffect = defineEffect<
  IWebhookDeliveriesEffect,
  IAnswer<readonly ScheduledTaskWebhookDeliverySummary[]>
>("webhookDeliveries", { redact: true });

interface IWebhookDeliveryEffect extends Effect {
  $Type: "webhookDelivery";
  EnvironmentId: string;
  TaskId: string;
  DeliveryId: string;
}

/** One request in full. Its headers and body are whatever the caller sent, secrets included. */
export const webhookDeliveryEffect = defineEffect<
  IWebhookDeliveryEffect,
  IAnswer<ScheduledTaskWebhookDelivery>
>("webhookDelivery", { redact: true });
