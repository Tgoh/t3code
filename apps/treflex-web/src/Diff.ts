import { CHECKPOINT_DIFF_TRUNCATED_MARKER } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import {
  type ActionGenerator,
  attempt,
  type Entity,
  isEnded,
  openResource,
  handOff,
  named,
  type ResourceDeliveryOf,
  action,
} from "treflex";

import { diffPathForWorkspace } from "./filePreview";
import { type IRepositoryDiff, threadDiffEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { branchDiffEffect } from "./Infrastructure/sourceControlEffects";

/** Stock's diff scopes: a turn, the branch's changes ("Changes"), or what isn't committed. */
export type IDiffScope = "turn" | "branch" | "unstaged";

/** Stock's `DiffPanelDefaultScope`: the scope picked last, which the diff opens on. */
export type IDiffDefaultScope = "branch" | "unstaged" | "latest-turn";

export const Status = action(function* Status(
  draft: IDiffPanel,
  message: ResourceDeliveryOf<"Diff/Status">,
) {
  const held = draft.Status;
  if (isEnded(message) || held === undefined || draft.Scope === "turn") return;
  if (message.BranchChanges === null) return;
  const revision = draft.Scope === "unstaged" ? message.WorkingTree : message.BranchChanges;
  const last = held.Revision;
  held.Revision = revision;
  if (last === null || last === revision) return;
  yield* handOff(
    loadDiff(draft, {
      Scope: draft.Scope,
      EnvironmentId: held.EnvironmentId,
      Cwd: held.Cwd,
    }),
  );
});

/** The diff tab. Opening another scope replaces it, which stops its load. */
export interface IDiffPanel extends Entity<IDiffPanel> {
  /** The thread whose turn shows: the panel's own, or the side thread open beside it. */
  ThreadId: string;
  Scope: IDiffScope;
  TurnCount: number | null;
  /** Follows the latest turn; on a Git scope, it moves to the first turn to complete. */
  Latest: boolean;
  /** The file a turn diff opened at, named from the thread's folder; it shows expanded. */
  File: string | null;
  /** The repository section a turn diff shows, by key; null shows them all. */
  Repository: string | null;
  /** The tracked repository the branch and working tree scopes read; null is the thread's folder. */
  GitRepository: string | null;
  IgnoreWhitespace: boolean;
  /** Files collapsed or expanded by hand, by file key; the rest follow the setting. */
  Collapsed: Record<string, boolean>;
  Text: string | null;
  Repositories: IRepositoryDiff[];
  HeadRef?: string | null;
  BaseRef?: string | null;
  Truncated?: boolean;
  Error?: string;
  /** The repository the branch or working tree scope reads, and the status revision it was read at. */
  Status?: { EnvironmentId: string; Cwd: string; Revision: string | null };
  /** Its next showing reads it. */
  Stale: boolean;
}

declare module "treflex" {
  interface ResourceRegistry {
    "Diff/Status": { type: "vcsStatus" };
  }
}

/**
 * Follows `repositoryFileTarget` in stock's DiffPanel.tsx: a Git scope of a tracked repository
 * names files from the repository's folder, which the Files preview reads only inside the thread's.
 */
export function repositoryFileTarget(
  path: string,
  repositoryCwd: string,
  threadCwd: string,
): { Workspace: string } | { Editor: string } {
  const folder = workspaceRelativeFilePath(repositoryCwd, threadCwd);
  // A leading `~` reads as the home folder and a POSIX backslash as a separator.
  const readable = folder !== null && !folder.startsWith("~") && !folder.includes("\\");
  const threadPath = !readable ? null : folder === "." ? path : `${folder}/${path}`;
  const workspace =
    threadPath === null
      ? null
      : diffPathForWorkspace({
          filePath: threadPath,
          workspaceRoot: threadCwd,
          repositoryRoot: undefined,
        });
  return workspace === null
    ? { Editor: `${repositoryCwd.replace(/[\\/]+$/, "")}/${path}` }
    : { Workspace: workspace };
}

export type IDiffRequest =
  | { Scope: "turn"; EnvironmentId: string; ThreadId: string; ToTurnCount: number }
  | { Scope: "branch" | "unstaged"; EnvironmentId: string; Cwd: string };

function* readDiff(draft: IDiffPanel, request: IDiffRequest): ActionGenerator {
  if (request.Scope === "turn") {
    const diff = yield* threadDiffEffect({
      EnvironmentId: request.EnvironmentId,
      ThreadId: request.ThreadId,
      FromTurnCount: Math.max(0, request.ToTurnCount - 1),
      ToTurnCount: request.ToTurnCount,
      IgnoreWhitespace: draft.IgnoreWhitespace,
    });
    draft.Text = diff.Diff;
    draft.Repositories = diff.Repositories;
    draft.Truncated = [diff.Diff, ...diff.Repositories.map((held) => held.diff)].some((patch) =>
      patch.endsWith(CHECKPOINT_DIFF_TRUNCATED_MARKER),
    );
    return;
  }
  const diff = yield* branchDiffEffect({
    EnvironmentId: request.EnvironmentId,
    Cwd: request.Cwd,
    Source: request.Scope === "branch" ? "branch-range" : "working-tree",
    IgnoreWhitespace: draft.IgnoreWhitespace,
  });
  draft.Text = diff.Diff;
  draft.HeadRef = diff.HeadRef;
  draft.BaseRef = diff.BaseRef;
  draft.Truncated = diff.Truncated;
}

export const loadDiff = action(
  function* loadDiff(draft: IDiffPanel, request: IDiffRequest): ActionGenerator {
    const [failure] = yield* attempt(readDiff(draft, request), ServerError);
    if (failure) draft.Error = failure.message;
    else delete draft.Error;
  },
  { whileRunning: "restart" },
);

/**
 * Loads a branch or working tree diff and follows its repository's Git status, as stock reads
 * `diffPreview` under `branchChangesStatusRevision` or `workingTreeStatusRevision`: a commit,
 * checkout, pull or terminal edit outside a turn moves status but not the workspace.
 */
export const followDiffStatus = action(function* followDiffStatus(
  draft: IDiffPanel,
  environmentId: string,
  cwd: string,
): ActionGenerator {
  if (draft.Scope === "turn") return;
  const held = draft.Status;
  if (held?.EnvironmentId !== environmentId || held.Cwd !== cwd) {
    draft.Status = { EnvironmentId: environmentId, Cwd: cwd, Revision: null };
    yield* openResource(draft, "Diff/Status", {
      type: "vcsStatus",
      action: Status,
      params: {
        EnvironmentId: environmentId,
        Cwd: cwd,
      },
    });
  }
  yield* handOff(loadDiff(draft, { Scope: draft.Scope, EnvironmentId: environmentId, Cwd: cwd }));
});

named("Diff", { Status });
