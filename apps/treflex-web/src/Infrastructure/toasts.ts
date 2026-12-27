import { defineEffect, type Effect, implementation } from "treflex";

import { toastManager, type ToastType } from "../ui/toastStore";
import type { ServerError } from "./serverError";

export interface IToastRequest {
  Kind: Exclude<ToastType, "loading">;
  Title: string;
  Description?: string | null;
  /** Shows the toast only while this thread is open, as stock's thread-scoped toasts do. */
  Thread?: { EnvironmentId: string; ThreadId: string } | null;
  /** Stays until dismissed, as stock's `timeout: 0` toasts do. */
  Sticky?: boolean;
}

interface IToastEffect extends Effect, IToastRequest {
  $Type: "toast";
}

export const toastEffect = defineEffect<IToastEffect, void>("toast", { settles: "sync" });

export const toast = (request: IToastRequest) => toastEffect(request);

export const toastFailure = (title: string, failure: ServerError) =>
  toast({ Kind: "error", Title: title, Description: failure.message });

export const toastImpl = implementation(toastEffect, (effect) => {
  toastManager.add({
    type: effect.Kind,
    title: effect.Title,
    ...(effect.Description != null && { description: effect.Description }),
    ...(effect.Sticky === true && { timeout: 0 }),
    ...(effect.Thread != null && {
      data: {
        threadRef: { environmentId: effect.Thread.EnvironmentId, threadId: effect.Thread.ThreadId },
      },
    }),
  });
});
