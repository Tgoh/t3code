import {
  action,
  attempt,
  getData,
  open,
  type OpenGenerator,
  select,
  type SelectorGenerator,
} from "treflex";

import { threadTitlesEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { type ILineageInput, threadLineage } from "./lineage";
import type { IOpenThread } from "./OpenThread";

export interface ILineageTitles {
  /** The related thread ids, joined, of the last lookup to finish. */
  Key: string;
  /** Null when the lookup for `Key` failed or had no ids. */
  Titles: Record<string, string> | null;
}

/** Related threads the shell doesn't carry, whose titles the server has to look up. */
export function* lineageLookup(draft: IOpenThread): SelectorGenerator<string[]> {
  const replica = yield* getData(draft, "Replica");
  if (draft.Thread === null || replica === undefined) return [];
  return threadLineage({
    thread: draft.Thread,
    subagents: Object.values(draft.Subagents),
    contextTransfers: Object.values(draft.ContextTransfers),
    shells: Object.values(replica.Shell.Threads),
    titles: null,
  }).Lookup;
}

/** The server's titles for related threads the shell doesn't carry, as stock's `threadTitles` query finds them. */
export const lookUpLineageTitles = action(
  function* lookUpLineageTitles(draft: IOpenThread): OpenGenerator {
    const threadIds = yield* select(lineageLookup, draft);
    const key = threadIds.join(",");
    const failed = threadIds.length > 0 && draft.LineageTitles.Titles === null;
    if (key === draft.LineageTitles.Key && !failed) return;
    let titles: Record<string, string> | null = null;
    if (threadIds.length > 0) {
      const [failure, found] = yield* attempt(
        open(threadTitlesEffect({ EnvironmentId: draft.EnvironmentId, ThreadIds: threadIds })),
        ServerError,
      );
      if (!failure) titles = found.Titles;
    }
    draft.LineageTitles = { Key: key, Titles: titles };
  },
  { whileRunning: "restart" },
);

/**
 * The looked-up titles when the lookup covered every one of `threadIds`, "failed" when that lookup
 * failed, else null: `threadLineage` hides a looked-up thread that has no title, as deleted.
 */
export function lineageTitles(
  thread: IOpenThread,
  threadIds: readonly string[],
): ILineageInput["titles"] {
  const covered = new Set(thread.LineageTitles.Key.split(","));
  if (!threadIds.every((id) => covered.has(id))) return null;
  return thread.LineageTitles.Titles ?? (threadIds.length > 0 ? "failed" : null);
}
