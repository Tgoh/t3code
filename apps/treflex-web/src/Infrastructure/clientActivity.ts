import type { BackgroundScope } from "@t3tools/contracts";
import { defineEffect, type IEffect } from "treflex";

export interface IDeviceActivity {
  Visible: boolean;
  Focused: boolean;
  RecentlyInteracted: boolean;
}

declare module "treflex" {
  interface IResourceTypeRegistry {
    /** `Online` marks the browser coming back online, after which no earlier report counts. */
    deviceActivity: { Params: {}; Message: IDeviceActivity & { Online?: boolean } };
    /** Emits once each time the environment reaches connected on a new connection. */
    environmentConnected: { Params: { EnvironmentId: string }; Message: {} };
  }
}

export interface IReportActivity extends IEffect, IDeviceActivity {
  Type: "reportActivity";
  EnvironmentId: string;
  Scopes: BackgroundScope[];
}

/** `offline` when the environment wasn't connected, so nothing was sent. Never throws. */
export type IReportOutcome = "sent" | "failed" | "offline";

export const reportActivityEffect = defineEffect<IReportActivity, IReportOutcome>("reportActivity");
