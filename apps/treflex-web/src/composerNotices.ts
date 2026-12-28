import { getData, type SelectorGenerator } from "treflex";

import type { IThreadSession } from "./ThreadSession";

export interface IMovedBranch {
  ThreadBranch: string;
  CurrentBranch: string;
}

// Follows resolveLocalCheckoutBranchMismatch in apps/web/src/components/BranchToolbar.logic.ts.
/** The branch a thread in the project's own folder last ran on, where that folder has left it. */
export function* movedBranch(draft: IThreadSession): SelectorGenerator<IMovedBranch | null> {
  if (draft.NewThreadProjectId !== null) return null;
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId]?.Thread;
  const current = draft.Details?.Head;
  if (thread == null || thread.worktreePath !== null || !thread.branch || !current) return null;
  return thread.branch === current ? null : { ThreadBranch: thread.branch, CurrentBranch: current };
}
