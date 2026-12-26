import type { VcsStatusResult } from "@t3tools/contracts";
import { sanitizeNewRefName } from "@t3tools/shared/git";
import { type Entity, type OpenGenerator, open, openResource, action } from "treflex";
import { createProvider, useProvider, useDispatch, useEntity } from "treflex-solid";
import { onSettled } from "solid-js";

import type { IThreadPart } from "./checkout";
import { serverError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { sendThreadBranch } from "./GitWork";
import {
  type IBranchRef,
  listBranchesEffect,
  refreshVcsStatusEffect,
  switchBranchEffect,
} from "./Infrastructure/sourceControlEffects";

declare module "treflex" {
  interface ResourceRegistry {
    "Details/Status": { type: "vcsStatus"; message: never };
  }
}

/**
 * The details card's data for one checkout while its thread is shown. A new one is minted when
 * the checkout moves, which stops a switch made against the old one.
 */
export interface IThreadDetails extends IThreadPart<IThreadDetails> {
  Cwd: string;
}

export function getDefaultThreadDetails(
  environmentId: string,
  threadId: string,
  cwd: string,
): Omit<IThreadDetails, "$Id"> {
  return {
    EnvironmentId: environmentId,
    ThreadId: threadId,
    Cwd: cwd,
  };
}

export interface IChangesTotals {
  Insertions: number;
  Deletions: number;
  /** Null for uncommitted changes, which are measured against the working tree. */
  BaseRef: string | null;
}

/**
 * Follows resolveChangesTotals in apps/web/src/components/GitActionsControl.logic.ts, from status
 * alone: the branch's changes when it has any, else uncommitted ones.
 */
export function changesTotals(status: VcsStatusResult | null): IChangesTotals | null {
  if (status === null) return null;
  const branch = status.branchChanges;
  const tree = { ...status.workingTree, baseRef: null };
  const selected =
    branch !== undefined && (branch.insertions > 0 || branch.deletions > 0)
      ? branch
      : tree.insertions > 0 || tree.deletions > 0
        ? tree
        : (branch ?? tree);
  return {
    Insertions: selected.insertions,
    Deletions: selected.deletions,
    BaseRef: selected.baseRef,
  };
}

const samePath = (left: string, right: string) => {
  const normal = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
  return normal(left) === normal(right);
};

export const openStatus = action(function* openStatus(draft: IThreadDetails): OpenGenerator {
  yield* openResource(draft, "Details/Status", {
    type: "vcsStatus",
    params: {
      EnvironmentId: draft.EnvironmentId,
      Cwd: draft.Cwd,
    },
  });
  yield* readStatus(draft);
});

function* readStatus(draft: IThreadDetails): OpenGenerator {
  try {
    yield* open(refreshVcsStatusEffect({ EnvironmentId: draft.EnvironmentId, Cwd: draft.Cwd }));
  } catch (error) {
    // The status stream reports its own failure.
    serverError(error);
  }
}

/** Terminal edits and commits made outside a turn publish no status, so a refresh asks for one. */
export const refreshStatus = action(
  function* refreshStatus(draft: IThreadDetails): OpenGenerator {
    yield* readStatus(draft);
  },
  { whileRunning: "ignore" },
);

/** The open branch picker's refs, which go when it closes. */
export interface IBranchList extends Entity<IBranchList> {
  Branches: IBranchRef[] | null;
  Error: string | null;
}

export function getDefaultBranchList(): Omit<IBranchList, "$Id"> {
  return { Branches: null, Error: null };
}

export const loadBranches = action(
  function* loadBranches(
    draft: IBranchList,
    checkout: { EnvironmentId: string; Cwd: string },
    query: string,
  ): OpenGenerator {
    draft.Error = null;
    const request = { EnvironmentId: checkout.EnvironmentId, Cwd: checkout.Cwd, Query: query };
    try {
      draft.Branches = yield* open(listBranchesEffect(request));
    } catch (error) {
      draft.Branches = [];
      draft.Error = serverError(error).message;
    }
  },
  { whileRunning: "restart" },
);

export const BranchList = createProvider<IBranchList>("Details/BranchList", { component: true });

export function useBranchList(checkout: () => { EnvironmentId: string; Cwd: string }) {
  const list = useProvider(BranchList);
  const dispatch = useDispatch();
  const listState = useEntity(list);
  const load = (query: string) => void dispatch(loadBranches, list, checkout(), query);
  onSettled(() => load(""));
  return {
    get state() {
      return listState();
    },
    load,
  };
}

// Follows the switch and create failures in apps/web/src/components/BranchToolbarBranchSelector.tsx.
function* switchTo(draft: IThreadDetails, refName: string, create: boolean): OpenGenerator {
  const request = {
    EnvironmentId: draft.EnvironmentId,
    Cwd: draft.Cwd,
    RefName: refName,
    Create: create,
  };
  const failed = (error: unknown) =>
    toast({
      Kind: "error",
      Title: create ? "Failed to create and switch ref." : "Failed to switch ref.",
      Description: serverError(error).message,
    });
  let switched: string | null = null;
  try {
    switched = yield* open(switchBranchEffect(request));
  } catch (error) {
    yield* failed(error);
    return;
  }
  try {
    yield* sendThreadBranch(draft, switched ?? refName);
  } catch (error) {
    yield* failed(error);
  }
  yield* readStatus(draft);
}

/**
 * Whether a branch matches the picker's query, as stock's `shouldIncludeBranchPickerItem`: the
 * listed branches can be the previous search's while a new one is in flight.
 */
export function branchMatchesQuery(name: string, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return true;
  const lower = name.toLowerCase();
  if (lower.includes(normalized)) return true;
  const sanitized = sanitizeNewRefName(normalized);
  return sanitized.length > 0 && sanitized !== normalized && lower.includes(sanitized);
}

export function blockedByWorktree(ref: IBranchRef, cwd: string): boolean {
  return ref.WorktreePath !== null && !samePath(ref.WorktreePath, cwd);
}

export const selectBranch = action(
  function* selectBranch(draft: IThreadDetails, ref: IBranchRef): OpenGenerator {
    if (ref.Current) return;
    if (blockedByWorktree(ref, draft.Cwd)) {
      yield* toast({
        Kind: "warning",
        Title: `${ref.Name} is checked out in ${ref.WorktreePath}.`,
      });
      return;
    }
    yield* switchTo(draft, ref.Name, false);
  },
  { whileRunning: "ignore" },
);

export const createBranch = action(
  function* createBranch(draft: IThreadDetails, name: string): OpenGenerator {
    const trimmed = name.trim();
    if (trimmed === "") return;
    yield* switchTo(draft, trimmed, true);
  },
  { whileRunning: "ignore" },
);

export const SwitchingBranch = [selectBranch, createBranch];

export default createProvider<IThreadDetails>("ThreadDetails");
