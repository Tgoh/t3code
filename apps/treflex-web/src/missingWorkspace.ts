import { missingWorkspacePath, WORKSPACE_MISSING_ERROR_CODE } from "@t3tools/contracts";
import {
  action,
  attempt,
  getData,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
  transientKind,
} from "treflex";

import { fileKindsEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { type IThreadError, threadRuntimeError } from "./threadError";
import type { IThreadSession } from "./ThreadSession";

const workspaceCheck = transientKind("Workspace/Check", {
  /** The failure last checked, or null before any has been. */
  Failure: null as string | null,
  Missing: true,
});

export const blamesWorkspace = (error: IThreadError | null): boolean =>
  error !== null &&
  (error.Code === WORKSPACE_MISSING_ERROR_CODE || missingWorkspacePath(error.Error) !== undefined);

/** The run failure that blames the thread's current folder, and that folder. */
function* blamedFolder(
  draft: IThreadSession,
): SelectorGenerator<{ Path: string; Failure: string } | null> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.OpenThreads[draft.ThreadId];
  if (thread?.Thread == null) return null;
  const error = threadRuntimeError(thread);
  const Path = missingWorkspacePath(error?.Error);
  if (error === null || Path === undefined) return null;
  const folder =
    thread.Thread.worktreePath ?? replica!.Shell.Projects[thread.Thread.projectId]?.workspaceRoot;
  return folder === Path ? { Path, Failure: `${error.Source ?? ""}\u0000${Path}` } : null;
}

// Follows missingWorkspace and workspaceError in apps/web/src/components/ChatView.tsx.
/**
 * Whether the thread's folder is what stopped its last run: `missing` until a check finds the
 * folder, or can't say, and `back` from then on.
 */
export function* workspaceFolder(
  draft: IThreadSession,
): SelectorGenerator<"missing" | "back" | null> {
  const blamed = yield* blamedFolder(draft);
  if (blamed === null) return null;
  const check = yield* workspaceCheck(draft);
  return check.Failure === blamed.Failure && !check.Missing ? "back" : "missing";
}

/** Looks for the folder the last run couldn't find, if there is one. */
export const checkWorkspace = action(
  function* checkWorkspace(draft: IThreadSession): OpenGenerator {
    const blamed = yield* select(blamedFolder, draft);
    if (blamed === null) return;
    const [failure, kinds] = yield* attempt(
      open(fileKindsEffect({ EnvironmentId: draft.EnvironmentId, Paths: [blamed.Path] })),
      ServerError,
    );
    const check = yield* workspaceCheck(draft);
    check.Failure = blamed.Failure;
    check.Missing = !failure && kinds[0] !== "directory";
  },
  { whileRunning: "restart" },
);
