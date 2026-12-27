import { defineEffect, type Effect, implementation } from "treflex";

import { OPEN_THREAD_EVENT } from "../navigation";
import { toastManager, type ToastType } from "../ui/toastStore";
import type { ServerError } from "./serverError";

export interface IToastRequest {
  Kind: Exclude<ToastType, "loading">;
  Title: string;
  Description?: string | null;
  /** Shows the toast only while this thread is open, as stock's thread-scoped toasts do. */
  Thread?: { EnvironmentId: string; ThreadId: string } | null;
  /** A button that opens a thread. */
  Open?: { Label: string; ThreadId: string };
  /** Stays until dismissed, as stock's `timeout: 0` toasts do. */
  Sticky?: boolean;
  /** A second toast with the same id replaces the first, and `dismissToast` closes it. */
  Id?: string;
}

interface IToastEffect extends Effect, IToastRequest {
  $Type: "toast";
}

export const toastEffect = defineEffect<IToastEffect, void>("toast", { settles: "sync" });

export const toast = (request: IToastRequest) => toastEffect(request);

interface IDismissToastEffect extends Effect {
  $Type: "dismissToast";
  Id: string;
}

export const dismissToastEffect = defineEffect<IDismissToastEffect, void>("dismissToast", {
  settles: "sync",
});

export const dismissToast = (id: string) => dismissToastEffect({ Id: id });

export const dismissToastImpl = implementation(dismissToastEffect, (effect) => {
  toastManager.close(effect.Id);
});

export const toastFailure = (title: string, failure: ServerError) =>
  toast({ Kind: "error", Title: title, Description: failure.message });

export const toastImpl = implementation(toastEffect, (effect) => {
  toastManager.add({
    ...(effect.Id !== undefined && { id: effect.Id }),
    type: effect.Kind,
    title: effect.Title,
    ...(effect.Description != null && { description: effect.Description }),
    ...(effect.Sticky === true && { timeout: 0 }),
    ...(effect.Open !== undefined && {
      actionProps: {
        children: effect.Open.Label,
        onClick: () =>
          window.dispatchEvent(
            new CustomEvent(OPEN_THREAD_EVENT, { detail: effect.Open!.ThreadId }),
          ),
      },
    }),
    ...(effect.Thread != null && {
      data: {
        threadRef: { environmentId: effect.Thread.EnvironmentId, threadId: effect.Thread.ThreadId },
      },
    }),
  });
});
