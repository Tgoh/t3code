import { CHECKPOINT_DIFF_TRUNCATED_MARKER } from "@t3tools/contracts";
import {
  type IActionGenerator,
  type IEntity,
  isEnded,
  latest,
  openResource,
  receiver,
  start,
} from "treflex";

import { type IRepositoryDiff, threadDiffEffect } from "./Infrastructure/commandEffects";
import { serverError } from "./Infrastructure/serverError";
import { branchDiffEffect } from "./Infrastructure/sourceControlEffects";

/** Stock's diff scopes: a turn, the branch's changes ("Changes"), or what isn't committed. */
export type IDiffScope = "turn" | "branch" | "unstaged";

/** The open diff panel. Opening another scope replaces it, which stops its load. */
export interface IDiffPanel extends IEntity {
  Scope: IDiffScope;
  TurnCount: number | null;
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
}

declare module "treflex" {
  interface IResourceRegistry {
    "Diff/Status": { Type: "vcsStatus" };
  }
}

export type IDiffRequest =
  | { Scope: "turn"; EnvironmentId: string; ThreadId: string; ToTurnCount: number }
  | { Scope: "branch" | "unstaged"; EnvironmentId: string; Cwd: string };

export function* loadDiff(draft: IDiffPanel, request: IDiffRequest): IActionGenerator {
  try {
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
    } else {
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
    delete draft.Error;
  } catch (error) {
    draft.Error = serverError(error).message;
  }
}
latest(loadDiff);

/**
 * Loads a branch or working tree diff and follows its repository's Git status, as stock reads
 * `diffPreview` under `branchChangesStatusRevision` or `workingTreeStatusRevision`: a commit,
 * checkout, pull or terminal edit outside a turn moves status but not the workspace.
 */
export function* followDiffStatus(
  draft: IDiffPanel,
  environmentId: string,
  cwd: string,
): IActionGenerator {
  if (draft.Scope === "turn") return;
  const held = draft.Status;
  if (held?.EnvironmentId !== environmentId || held.Cwd !== cwd) {
    draft.Status = { EnvironmentId: environmentId, Cwd: cwd, Revision: null };
    yield* openResource(draft, "Diff/Status", DiffReceiver, {
      Type: "vcsStatus",
      EnvironmentId: environmentId,
      Cwd: cwd,
    });
  }
  yield* start(loadDiff, draft, { Scope: draft.Scope, EnvironmentId: environmentId, Cwd: cwd });
}

export const DiffReceiver = receiver<IDiffPanel>("DiffReceiver")({
  *"Diff/Status"(draft, message) {
    const held = draft.Status;
    if (isEnded(message) || held === undefined || draft.Scope === "turn") return;
    const revision = draft.Scope === "unstaged" ? message.WorkingTree : message.BranchChanges;
    const last = held.Revision;
    held.Revision = revision;
    if (last === null || last === revision) return;
    yield* start(loadDiff, draft, {
      Scope: draft.Scope,
      EnvironmentId: held.EnvironmentId,
      Cwd: held.Cwd,
    });
  },
});
