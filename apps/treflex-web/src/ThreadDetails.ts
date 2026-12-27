import type { VcsStatusResult } from "@t3tools/contracts";
import { sanitizeNewRefName } from "@t3tools/shared/git";
import {
  type ActionGenerator,
  attempt,
  type Entity,
  getData,
  isEnded,
  named,
  type OpenGenerator,
  open,
  openResource,
  publishToNearest,
  resource,
  type ResourceDeliveryOf,
  action,
} from "treflex";
import { createProvider, useProvider, useDispatch, useEntity } from "treflex-solid";
import { onSettled } from "solid-js";

import type { IThreadPart } from "./checkout";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import { moveThreadBranch } from "./GitWork";
import {
  branchChangesEffect,
  type IBranchChanges,
  type IBranchRef,
  initGitEffect,
  listBranchesEffect,
  refreshVcsStatusEffect,
  switchBranchEffect,
} from "./Infrastructure/sourceControlEffects";

declare module "treflex" {
  interface ResourceRegistry {
    "Details/Status": { type: "vcsStatus" };
    "Details/GitProgress": { type: "gitProgress" };
  }
  interface MessageRegistry {
    "Details/ChangesMoved": { ThreadId: string };
    "Details/HeadRead": { ThreadId: string; IsRepo: boolean; RefName: string | null };
  }
}

/**
 * The details card's data for one checkout while its thread is shown. A new one is minted when
 * the checkout moves, which stops a switch made against the old one.
 */
export interface IThreadDetails extends IThreadPart<IThreadDetails> {
  Cwd: string;
  /** The branch comparison's totals; null until read, or when the server can't give them. */
  Changes: IBranchChanges | null;
  /** The branch comparison's revision, as status last gave it. */
  Revision: string | null;
  /** The diff panel's whitespace switch, once used; null follows the setting. */
  IgnoreWhitespace: boolean | null;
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
    Changes: null,
    Revision: null,
    IgnoreWhitespace: null,
  };
}

/**
 * Follows resolveChangesTotals in apps/web/src/components/GitActionsControl.logic.ts: the diff
 * panel's branch comparison, else from status the branch's changes when it has any, else
 * uncommitted ones, whose base is null.
 */
export function changesTotals(
  status: VcsStatusResult | null,
  changes: IBranchChanges | null,
): IBranchChanges | null {
  if (changes !== null) return changes;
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

export const openDetails = action(function* openDetails(draft: IThreadDetails): OpenGenerator {
  const folder = { EnvironmentId: draft.EnvironmentId, Cwd: draft.Cwd };
  yield* openResource(draft, "Details/GitProgress", { type: "gitProgress", params: folder });
  yield* openResource(draft, "Details/Status", {
    type: "vcsStatus",
    action: Status,
    params: folder,
  });
  yield* readStatus(draft);
});

/** The thread's session reads the counts, since it knows whether the card is on screen. */
export const Status = action(function* Status(
  draft: IThreadDetails,
  message: ResourceDeliveryOf<"Details/Status">,
): ActionGenerator {
  if (isEnded(message)) return;
  const { BranchChanges, IsRepo, RefName } = message;
  if (BranchChanges !== null && BranchChanges !== draft.Revision) {
    draft.Revision = BranchChanges;
    yield* publishToNearest(draft, "Details/ChangesMoved", { ThreadId: draft.ThreadId });
  }
  yield* publishToNearest(draft, "Details/HeadRead", { ThreadId: draft.ThreadId, IsRepo, RefName });
});

export const loadChanges = action(
  function* loadChanges(draft: IThreadDetails): OpenGenerator {
    const settings = (yield* getData(draft, "Selection"))?.ClientSettings;
    const [failure, changes] = yield* attempt(
      open(
        branchChangesEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Cwd,
          IgnoreWhitespace: draft.IgnoreWhitespace ?? settings?.diffIgnoreWhitespace ?? true,
        }),
      ),
      ServerError,
    );
    draft.Changes = failure ? null : changes;
  },
  { whileRunning: "restart" },
);

export const initGit = action(
  function* initGit(draft: IThreadDetails): OpenGenerator {
    const folder = { EnvironmentId: draft.EnvironmentId, Cwd: draft.Cwd };
    const [failure] = yield* attempt(open(initGitEffect(folder)), ServerError);
    if (failure) {
      yield* toast({
        Kind: "error",
        Title: "Git initialization failed",
        Description: failure.message,
        Thread: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
      });
      return;
    }
    yield* readStatus(draft);
  },
  { whileRunning: "ignore" },
);

/** Stops the push running in the folder, whichever thread started it. */
export const cancelGitAction = action(function* cancelGitAction(
  draft: IThreadDetails,
): ActionGenerator {
  yield* resource(draft, "Details/GitProgress").cancel();
});

function* readStatus(draft: IThreadDetails): OpenGenerator {
  // The status stream reports its own failure.
  void (yield* attempt(
    open(refreshVcsStatusEffect({ EnvironmentId: draft.EnvironmentId, Cwd: draft.Cwd })),
    ServerError,
  ));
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
    const [failure, branches] = yield* attempt(open(listBranchesEffect(request)), ServerError);
    draft.Branches = failure ? [] : branches;
    if (failure) draft.Error = failure.message;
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
  const failed = create ? "Failed to create and switch ref." : "Failed to switch ref.";
  const [failure, switched] = yield* attempt(open(switchBranchEffect(request)), ServerError);
  if (failure) {
    yield* toastFailure(failed, failure);
    return;
  }
  const [unsent] = yield* attempt(moveThreadBranch(draft, switched ?? refName), ServerError);
  if (unsent) yield* toastFailure(failed, unsent);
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

named("Details", { Status });

export default createProvider<IThreadDetails>("ThreadDetails");
