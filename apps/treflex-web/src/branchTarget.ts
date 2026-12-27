import { refSearchMatches, sanitizeNewRefName } from "@t3tools/shared/git";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

import type { IBranchRef } from "./Infrastructure/sourceControlEffects";

export const WORKTREE_CHANGE_BLOCKED = "Stop the current turn to switch worktrees.";

export interface IBranchTarget {
  /** The folder to check the branch out in, or null when another worktree already has it. */
  CheckoutCwd: string | null;
  WorktreePath: string | null;
  /** Whether the thread leaves the folder it's in. */
  Moves: boolean;
}

/**
 * Follows resolveBranchSelectionTarget in apps/web/src/components/BranchToolbar.logic.ts: where a
 * thread goes when `ref` is picked. A branch checked out elsewhere takes the thread to it, and a
 * worktree's thread that picks the default branch goes back to the project's folder.
 */
export function branchTarget(
  ref: Pick<IBranchRef, "IsDefault" | "WorktreePath">,
  { ProjectRoot, WorktreePath }: { ProjectRoot: string; WorktreePath: string | null },
): IBranchTarget {
  if (ref.WorktreePath === null) {
    const next = ref.IsDefault ? null : WorktreePath;
    return {
      CheckoutCwd: next ?? ProjectRoot,
      WorktreePath: next,
      Moves: next !== WorktreePath,
    };
  }
  // The project can be a folder inside its repository's checkout.
  const isProject = workspaceRelativeFilePath(ProjectRoot, ref.WorktreePath) !== null;
  const isCurrent = isProject
    ? WorktreePath === null
    : WorktreePath !== null && workspaceRelativeFilePath(WorktreePath, ref.WorktreePath) === ".";
  if (isCurrent) {
    // The list can predate a checkout made outside the picker, so Git confirms this one.
    return { CheckoutCwd: WorktreePath ?? ProjectRoot, WorktreePath, Moves: false };
  }
  return { CheckoutCwd: null, WorktreePath: isProject ? null : ref.WorktreePath, Moves: true };
}

/**
 * Whether a branch matches the picker's query, as stock's `shouldIncludeBranchPickerItem`: the
 * listed branches can be the previous search's while a new one is in flight.
 */
export function branchMatchesQuery(name: string, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0 || refSearchMatches(name, normalized)) return true;
  const sanitized = sanitizeNewRefName(normalized);
  return sanitized.length > 0 && sanitized !== normalized && refSearchMatches(name, sanitized);
}

/** Follows mergeBranchRefPages in packages/client-runtime/src/state/vcsRef.ts. */
export function mergeBranches(
  held: readonly IBranchRef[],
  page: readonly IBranchRef[],
): IBranchRef[] {
  const refs = new Map(held.map((ref) => [ref.Name, ref]));
  for (const ref of page) {
    if (!ref.IsRemote || refs.get(ref.Name)?.IsRemote !== false) refs.set(ref.Name, ref);
  }
  return [...refs.values()];
}

/** The badge follows BranchPickerRefItem in apps/web/src/components/BranchPicker.tsx. */
export function branchBadge(ref: IBranchRef, projectRoot: string): string | null {
  if (ref.Current) return "current";
  if (
    ref.WorktreePath !== null &&
    workspaceRelativeFilePath(projectRoot, ref.WorktreePath) !== "."
  ) {
    return "worktree";
  }
  if (ref.IsRemote) return "remote";
  return ref.IsDefault ? "default" : null;
}
