import {
  T3_PROJECT_FILE_NAME,
  type T3ProjectFileScript,
  type VcsStatusResult,
} from "@t3tools/contracts";
import { sanitizeNewRefName } from "@t3tools/shared/git";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import {
  type ActionGenerator,
  attempt,
  type Entity,
  getData,
  handOff,
  inFlight,
  isEnded,
  named,
  type OpenGenerator,
  open,
  openResource,
  publishToNearest,
  resource,
  type ResourceDeliveryOf,
  action,
  select,
  type SelectorGenerator,
} from "treflex";
import { createProvider, useProvider, useDispatch, useEntity } from "treflex-solid";
import { onSettled } from "solid-js";

import { branchTarget, mergeBranches, WORKTREE_CHANGE_BLOCKED } from "./branchTarget";
import { checkout, type IThreadPart } from "./checkout";
import { ignoresWhitespace } from "./Diff";
import { ACTIVE_RUN, newestRun } from "./OpenThread";
import { readProjectFileEffect } from "./Infrastructure/commandEffects";
import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import { moveThreadBranch } from "./GitWork";
import {
  branchChangesEffect,
  type IBranchChanges,
  holdsBranchEffect,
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
  /** When `Changes` was read and at which revision; null once something may have changed since. */
  ChangesRead: { At: number; Revision: string | null } | null;
  /** The branch comparison's revision, as status last gave it. */
  Revision: string | null;
  /** The branch checked out, as status last gave it; null until then or off any branch. */
  Head: string | null;
  /** Null until status first arrives. */
  IsRepo: boolean | null;
  /** The scripts in the checkout's `t3.json`; null until read. */
  FileScripts: readonly T3ProjectFileScript[] | null;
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
    ChangesRead: null,
    Revision: null,
    Head: null,
    IsRepo: null,
    FileScripts: null,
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

export const openDetails = action(function* openDetails(draft: IThreadDetails): OpenGenerator {
  const folder = { EnvironmentId: draft.EnvironmentId, Cwd: draft.Cwd };
  yield* openResource(draft, "Details/GitProgress", { type: "gitProgress", params: folder });
  yield* openResource(draft, "Details/Status", {
    type: "vcsStatus",
    action: Status,
    params: folder,
  });
  yield* handOff(readFileScripts(draft));
  yield* readStatus(draft);
});

/** A failed read keeps the scripts last read. */
export const readFileScripts = action(
  function* readFileScripts(draft: IThreadDetails): OpenGenerator {
    const [failure, read] = yield* attempt(
      open(
        readProjectFileEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Cwd,
          Path: T3_PROJECT_FILE_NAME,
          WaitForSession: true,
        }),
      ),
      ServerError,
    );
    if (failure) return;
    const file = read.Kind === "text" && !read.Truncated ? parseT3ProjectFile(read.Contents) : null;
    draft.FileScripts = file?.scripts ?? [];
  },
  { whileRunning: "restart" },
);

/** The thread's session reads the counts, since it knows whether the card is on screen. */
export const Status = action(function* Status(
  draft: IThreadDetails,
  message: ResourceDeliveryOf<"Details/Status">,
): ActionGenerator {
  if (isEnded(message)) return;
  const { BranchChanges, IsRepo, RefName } = message;
  draft.Head = RefName;
  draft.IsRepo = IsRepo;
  if (BranchChanges !== null && BranchChanges !== draft.Revision) {
    draft.Revision = BranchChanges;
    yield* publishToNearest(draft, "Details/ChangesMoved", { ThreadId: draft.ThreadId });
  }
  yield* publishToNearest(draft, "Details/HeadRead", { ThreadId: draft.ThreadId, IsRepo, RefName });
});

function* whitespaceIgnored(draft: IThreadDetails): SelectorGenerator<boolean> {
  return ignoresWhitespace(yield* getData(draft, "Selection"));
}

export const loadChanges = action(
  function* loadChanges(draft: IThreadDetails): OpenGenerator {
    const ignoreWhitespace = yield* select(whitespaceIgnored, draft);
    const { Revision } = draft;
    draft.ChangesRead = null;
    const [failure, changes] = yield* attempt(
      open(
        branchChangesEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Cwd,
          IgnoreWhitespace: ignoreWhitespace,
        }),
      ),
      ServerError,
    );
    draft.Changes = failure ? null : changes;
    draft.ChangesRead = { At: yield* clockNowEffect(), Revision };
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
  /** Null until the first page arrives; a new search keeps the last one's until its own does. */
  Branches: IBranchRef[] | null;
  Query: string;
  NextCursor: number | null;
  Total: number;
  Error: string | null;
}

export function getDefaultBranchList(): Omit<IBranchList, "$Id"> {
  return { Branches: null, Query: "", NextCursor: null, Total: 0, Error: null };
}

interface IListedFolder {
  EnvironmentId: string;
  Cwd: string;
}

export const loadBranches = action(
  function* loadBranches(
    draft: IBranchList,
    { EnvironmentId, Cwd }: IListedFolder,
    query: string,
    refresh = false,
  ): OpenGenerator {
    draft.Error = null;
    draft.Query = query;
    const [failure, page] = yield* attempt(
      open(
        listBranchesEffect({
          EnvironmentId,
          Cwd,
          Query: query,
          ...(refresh ? { Refresh: true } : {}),
        }),
      ),
      ServerError,
    );
    draft.Branches = failure ? [] : page.Refs;
    draft.NextCursor = failure ? null : page.NextCursor;
    draft.Total = failure ? 0 : page.Total;
    if (failure) draft.Error = failure.message;
  },
  { whileRunning: "restart" },
);

export const loadMoreBranches = action(
  function* loadMoreBranches(
    draft: IBranchList,
    { EnvironmentId, Cwd }: IListedFolder,
  ): OpenGenerator {
    const { NextCursor: cursor, Query: query } = draft;
    if (cursor === null || (yield* inFlight(loadBranches, draft))) return;
    draft.Error = null;
    const [failure, page] = yield* attempt(
      open(listBranchesEffect({ EnvironmentId, Cwd, Query: query, Cursor: cursor })),
      ServerError,
    );
    if (draft.Query !== query || draft.NextCursor !== cursor) return;
    if (failure) {
      draft.Error = failure.message;
      return;
    }
    draft.Branches = mergeBranches(draft.Branches ?? [], page.Refs);
    draft.NextCursor = page.NextCursor;
    draft.Total = page.Total;
  },
  { whileRunning: "ignore" },
);

export const BranchList = createProvider<IBranchList>("Details/BranchList", { component: true });

export function useBranchList(checkout: () => IListedFolder) {
  const list = useProvider(BranchList);
  const dispatch = useDispatch();
  const listState = useEntity(list);
  onSettled(() => void dispatch(loadBranches, list, checkout(), "", true));
  return {
    get state() {
      return listState();
    },
    load: (query: string) =>
      void dispatch(loadBranches, list, checkout(), sanitizeNewRefName(query.trim())),
    loadMore: () => void dispatch(loadMoreBranches, list, checkout()),
  };
}

// Follows the switch and create failures in apps/web/src/components/BranchToolbarBranchSelector.tsx.
function* switchTo(
  draft: IThreadDetails,
  refName: string,
  { Cwd, Create, To }: { Cwd: string; Create: boolean; To?: { WorktreePath: string | null } },
): OpenGenerator {
  const failed = Create ? "Failed to create and switch ref." : "Failed to switch ref.";
  const [failure, switched] = yield* attempt(
    open(
      switchBranchEffect({
        EnvironmentId: draft.EnvironmentId,
        Cwd,
        RefName: refName,
        Create,
      }),
    ),
    ServerError,
  );
  if (failure) {
    yield* toastFailure(failed, failure);
    return;
  }
  yield* moveTo(draft, switched ?? refName, failed, To);
}

function* moveTo(
  draft: IThreadDetails,
  branch: string,
  failed: string,
  to?: { WorktreePath: string | null },
): OpenGenerator {
  const [unsent] = yield* attempt(moveThreadBranch(draft, branch, to), ServerError);
  if (unsent) yield* toastFailure(failed, unsent);
  yield* readStatus(draft);
}

function* turnRunning(draft: IThreadDetails): SelectorGenerator<boolean> {
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  const run = thread === undefined ? null : newestRun(thread);
  return run !== null && ACTIVE_RUN.has(run.status);
}

/**
 * The listed branch, without a worktree that no longer has it: checking it out then either works
 * or gives Git's own refusal.
 */
function* confirmWorktree(draft: IThreadDetails, ref: IBranchRef): OpenGenerator<IBranchRef> {
  if (ref.WorktreePath === null) return ref;
  const [failure, held] = yield* attempt(
    open(
      holdsBranchEffect({
        EnvironmentId: draft.EnvironmentId,
        Cwd: ref.WorktreePath,
        RefName: ref.Name,
      }),
    ),
    ServerError,
  );
  return failure || !held ? { ...ref, WorktreePath: null } : ref;
}

export const selectBranch = action(
  function* selectBranch(draft: IThreadDetails, listed: IBranchRef): OpenGenerator {
    const ref = yield* confirmWorktree(draft, listed);
    const place = yield* select(checkout, draft);
    if (place === null) return;
    const target = branchTarget(ref, place);
    if (target.Moves && (yield* select(turnRunning, draft))) {
      yield* toast({ Kind: "warning", Title: WORKTREE_CHANGE_BLOCKED });
      return;
    }
    const to = target.Moves ? { WorktreePath: target.WorktreePath } : undefined;
    if (target.CheckoutCwd === null) yield* moveTo(draft, ref.Name, "Failed to switch ref.", to);
    else {
      yield* switchTo(draft, ref.Name, {
        Cwd: target.CheckoutCwd,
        Create: false,
        ...(to === undefined ? {} : { To: to }),
      });
    }
  },
  { whileRunning: "ignore" },
);

export const createBranch = action(
  function* createBranch(draft: IThreadDetails, name: string): OpenGenerator {
    const sanitized = sanitizeNewRefName(name.trim());
    if (sanitized === "") return;
    yield* switchTo(draft, sanitized, { Cwd: draft.Cwd, Create: true });
  },
  { whileRunning: "ignore" },
);

export const SwitchingBranch = [selectBranch, createBranch];

named("Details", { Status });

export default createProvider<IThreadDetails>("ThreadDetails");
