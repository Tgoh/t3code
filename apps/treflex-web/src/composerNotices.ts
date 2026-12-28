import { deriveProviderExtensionStatuses } from "@t3tools/client-runtime/state/thread-execution";
import {
  action,
  type ActionGenerator,
  attempt,
  getData,
  handOff,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
} from "treflex";

import { threadVisible } from "./checkout";
import { moveThreadBranch } from "./GitWork";
import { focusComposerEffect } from "./Infrastructure/composerRequests";
import { ServerError } from "./Infrastructure/serverError";
import { switchBranchEffect } from "./Infrastructure/sourceControlEffects";
import { toastFailure } from "./Infrastructure/toasts";
import { refreshStatus } from "./ThreadDetails";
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

export const movedBranchKey = ({ ThreadBranch, CurrentBranch }: IMovedBranch): string =>
  JSON.stringify([ThreadBranch, CurrentBranch]);

export interface IMovedBranchNotice extends IMovedBranch {
  Key: string;
  /** The message box holds something, which is when the notice first shows. */
  Drafted: boolean;
}

export function* movedBranchNotice(
  draft: IThreadSession,
): SelectorGenerator<IMovedBranchNotice | null> {
  const moved = yield* select(movedBranch, draft);
  if (moved === null) return null;
  const key = movedBranchKey(moved);
  if (draft.DismissedBranches?.includes(key)) return null;
  return { ...moved, Key: key, Drafted: /\S/.test(draft.Draft) || draft.Attachments.length > 0 };
}

export const dismissMovedBranch = action(function* dismissMovedBranch(
  draft: IThreadSession,
  key: string,
): ActionGenerator {
  draft.DismissedBranches = [...(draft.DismissedBranches ?? []), key];
});

// Follows handleSwitchCheckoutToThread in apps/web/src/components/chat/useThreadLifecycle.tsx.
/** Switches the project's folder back; Git refuses when that would lose uncommitted changes. */
export const restoreBranch = action(
  function* restoreBranch(draft: IThreadSession): OpenGenerator {
    const moved = yield* select(movedBranch, draft);
    if (moved === null || draft.Details === null) return;
    const [failure, switched] = yield* attempt(
      open(
        switchBranchEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Details.Cwd,
          RefName: moved.ThreadBranch,
          Create: false,
        }),
      ),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Failed to switch checkout", failure);
      return;
    }
    if (switched !== null && switched !== moved.ThreadBranch) {
      const [unsent] = yield* attempt(moveThreadBranch(draft, switched), ServerError);
      if (unsent)
        yield* toastFailure("Checkout switched, but the thread could not be updated", unsent);
    }
    if (draft.Details !== null) yield* handOff(refreshStatus(draft.Details));
    if (yield* select(threadVisible, draft)) yield* focusComposerEffect();
  },
  { whileRunning: "ignore" },
);

// Follows extensionStatusBannerItem in apps/web/src/components/chat/ThreadActivityBanners.tsx.
/** What the Pi extensions of the thread's session say they're doing. */
export function* extensionStatus(draft: IThreadSession): SelectorGenerator<string | null> {
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
  if (thread?.Thread == null) return null;
  const statuses = deriveProviderExtensionStatuses({
    thread: thread.Thread,
    providerThreads: Object.values(thread.ProviderThreads),
    providerSessions: Object.values(thread.ProviderSessions),
  } as never);
  return statuses.length === 0 ? null : `Pi · ${statuses.map((status) => status.text).join(" · ")}`;
}
