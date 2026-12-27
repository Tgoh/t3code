import { subscribe } from "@t3tools/client-runtime/rpc";
import {
  branchChangesStatusRevision,
  workingTreeStatusRevision,
} from "@t3tools/client-runtime/state/revisionedQuery";
import { type VcsStatusResult, WS_METHODS } from "@t3tools/contracts";
import { applyGitStatusStreamEvent } from "@t3tools/shared/git";
import * as Effect from "effect/Effect";
import type { ResourceImplementation } from "treflex";

import { failureText, followLive } from "./followItems";
import { refreshStatusOnReturn } from "./sourceControl";

export interface IVcsStatus {
  Status: VcsStatusResult | null;
  Error: string | null;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    vcsStatus: {
      params: { EnvironmentId: string; Cwd: string };
      value: IVcsStatus;
      message: { WorkingTree: string; BranchChanges: string };
    };
  }
}

export const vcsStatus: ResourceImplementation<"vcsStatus"> = (params, r) => {
  let status: VcsStatusResult | null = null;
  let emitted: string | undefined;
  r.signal.addEventListener("abort", refreshStatusOnReturn(params));
  const events = subscribe(
    WS_METHODS.subscribeVcsStatus,
    { cwd: params.Cwd },
    {
      onExpectedFailure: (cause) =>
        Effect.sync(() => r.expose({ Status: status, Error: failureText(cause) })),
    },
  );
  return followLive(r, params.EnvironmentId, events, (event) =>
    Effect.sync(() => {
      status = applyGitStatusStreamEvent(status, event);
      r.expose({ Status: status, Error: null });
      const branchChanges = branchChangesStatusRevision(status);
      if (branchChanges === undefined || branchChanges === emitted) return;
      emitted = branchChanges;
      void r.emit({
        WorkingTree: workingTreeStatusRevision(status) ?? "",
        BranchChanges: branchChanges,
      });
    }),
  );
};
