import { action, type ActionGenerator, attempt, type Entity } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";
import { createMemo, onSettled, untrack } from "solid-js";

import Environment from "./Environment";
import { threadLinksEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";

export interface ILinkedThread {
  ThreadId: string;
  Title: string;
  ProjectId: string | null;
}

export interface IThreadLookup extends Entity<IThreadLookup> {
  Found: ILinkedThread | null;
  /** The server answered that it has none of the threads asked for. */
  Missing: boolean;
}

export const EMPTY_THREAD_LOOKUP = { Found: null, Missing: false };

/** Asks the server for the first of `threadIds` it knows. A failure changes nothing. */
export const lookUpThread = action(function* lookUpThread(
  draft: IThreadLookup,
  environmentId: string,
  threadIds: readonly string[],
): ActionGenerator {
  const [failure, answer] = yield* attempt(
    threadLinksEffect({ EnvironmentId: environmentId, ThreadIds: [...threadIds] }),
    ServerError,
  );
  if (failure) return;
  const id = threadIds.find((threadId) => answer.Threads[threadId] !== undefined);
  draft.Found = id === undefined ? null : { ThreadId: id, ...answer.Threads[id]! };
  draft.Missing = id === undefined;
});

const ThreadLookup = createProvider<IThreadLookup>("ThreadLookup", { component: true });

// Follows the threadLinkMetadata lookup in apps/web/src/components/chat/MarkdownThreadLink.tsx and
// useThreadTitle in apps/web/src/state/threadTitles.ts.
/**
 * The first of `threadIds` the shell holds, or else the server knows. The ids are read once, so key
 * the caller on them.
 */
export function useLinkedThread(threadIds: readonly string[]) {
  const environmentState = useEntity(useProvider(Environment));
  const lookup = useProvider(ThreadLookup, () => ({ ...EMPTY_THREAD_LOOKUP }));
  const lookupState = useEntity(lookup);
  const dispatch = useDispatch();
  const held = (): ILinkedThread | null => {
    const { Threads } = environmentState().Replica.Shell;
    const row = threadIds.map((id) => Threads[id]).find((thread) => thread !== undefined);
    return row === undefined
      ? null
      : { ThreadId: row.id, Title: row.title, ProjectId: row.projectId };
  };
  // A new snapshot can drop a row that was held, which leaves its last title standing.
  const known = createMemo(
    (last: ILinkedThread | null | undefined): ILinkedThread | null =>
      held() ?? lookupState().Found ?? last ?? null,
  );
  onSettled(() => {
    if (untrack(held) === null)
      void dispatch(lookUpThread, lookup, untrack(environmentState).EnvironmentId, threadIds);
  });
  return { known, missing: () => known() === null && lookupState().Missing };
}
