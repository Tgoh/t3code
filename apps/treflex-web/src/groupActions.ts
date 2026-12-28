// Follows useSetThreadGroups in apps/web/src/components/ThreadGroupDialog.tsx, and pinThreadGroup and
// the group heading's handlers in Sidebar.tsx beside it.
import { sameThreadGroup } from "@t3tools/contracts";
import { action, type ActionGenerator, attempt, open, type OpenGenerator, parallel } from "treflex";

import { freshDraft, type IEnvironment, selectThread, threadCommand } from "./Environment";
import { sendThreadCommand } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import type { IThreadGroup } from "./threadGroups";

const plainGroup = (group: IThreadGroup | null): IThreadGroup | null =>
  JSON.parse(JSON.stringify(group));

/**
 * Moves threads into a group, or out of theirs with null, and says whether all of them moved. Those
 * already there are left alone, so a retry sends only what failed.
 */
export const setThreadGroup = action(function* setThreadGroup(
  draft: IEnvironment,
  threadIds: string[],
  group: IThreadGroup | null,
): OpenGenerator<boolean> {
  const { EnvironmentId: environmentId } = draft;
  const next = plainGroup(group);
  const changes = threadIds.flatMap((id) => {
    const thread = draft.Replica.Shell.Threads[id];
    if (thread === undefined) return [];
    const held = plainGroup(thread.group ?? null);
    return sameThreadGroup(held as never, next as never) ? [] : [{ Id: id, Expected: held }];
  });
  if (changes.length === 0) return true;
  const outcomes = yield* open(
    parallel(
      ...changes.map(({ Id, Expected }) =>
        attempt(
          sendThreadCommand(environmentId, Id, { Kind: "group", Group: next, Expected }),
          ServerError,
        ),
      ),
    ),
  );
  const failure = outcomes.find(([held]) => held)?.[0];
  if (!failure) return true;
  yield* toast({
    Kind: "error",
    Title: "Some threads could not be updated",
    Description: failure.message || "Check the connection and try again.",
  });
  return false;
});

/** Opens a new thread that joins the group once it's sent. */
export const newThreadInGroup = action(function* newThreadInGroup(
  draft: IEnvironment,
  projectId: string,
  group: IThreadGroup,
): ActionGenerator {
  yield* selectThread(draft, yield* freshDraft(draft, projectId, plainGroup(group)!));
});

/** Pins threads in the order given. Each pin goes to the top, so the last one goes first. */
export const pinThreads = action(function* pinThreads(
  draft: IEnvironment,
  threadIds: string[],
): OpenGenerator {
  for (const threadId of threadIds.toReversed())
    if (!(yield* threadCommand(draft, threadId, { Kind: "pin" }))) return;
});
