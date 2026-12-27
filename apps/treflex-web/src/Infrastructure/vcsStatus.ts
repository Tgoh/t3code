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
      /** The change revisions are null until the server reports them. */
      message: {
        WorkingTree: string;
        BranchChanges: string | null;
        IsRepo: boolean;
        RefName: string | null;
      };
    };
  }
}

export const vcsStatus: ResourceImplementation<"vcsStatus"> = (params, r) => {
  let status: VcsStatusResult | null = null;
  let emitted: { BranchChanges: string | null; IsRepo: boolean; RefName: string | null } | null =
    null;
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
      const next = {
        WorkingTree: workingTreeStatusRevision(status) ?? "",
        BranchChanges: branchChangesStatusRevision(status) ?? null,
        IsRepo: status.isRepo,
        RefName: status.refName,
      };
      if (
        emitted?.BranchChanges === next.BranchChanges &&
        emitted.IsRepo === next.IsRepo &&
        emitted.RefName === next.RefName
      )
        return;
      emitted = next;
      void r.emit(next);
    }),
  );
};
