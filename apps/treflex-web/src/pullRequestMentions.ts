// Follows useCompletions in apps/web/src/components/pullRequest/PullRequestMarkdownTextarea.tsx.
import type { PullRequestCapabilities, PullRequestFilterOptions } from "@t3tools/contracts";
import {
  debouncedPullRequestCompletionSearch,
  type PullRequestComposerTrigger,
  pullRequestCompletionKey,
} from "@t3tools/shared/pullRequestComposerTrigger";
import { action, attempt, type Entity, handOff, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import { pullRequestMentionsEffect } from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";

type ISigil = PullRequestComposerTrigger["sigil"];

/** What a text field completes, and the project whose host is asked. */
export interface ICompletions {
  EnvironmentId: string;
  ProjectId: string;
  Support: Pick<PullRequestCapabilities, "mentions" | "referenceSigils">;
}

interface IFound {
  Options: Pick<PullRequestFilterOptions, "authors" | "references">;
  Failed: boolean;
}

/** What a host says `@`, `#` and `!` can name, while a text field is on screen. */
export interface IPullRequestMentions extends Entity<IPullRequestMentions> {
  EnvironmentId: string;
  ProjectId: string;
  /** What each lists before anything is searched for. */
  Lists: Partial<Record<ISigil, IFound>>;
  /** Which lists are being read. */
  Listing: Partial<Record<ISigil, boolean>>;
  Search: (IFound & { Sigil: ISigil; Query: string }) | null;
}

export const getDefaultPullRequestMentions = (
  environmentId: string,
  projectId: string,
): Omit<IPullRequestMentions, "$Id"> => ({
  EnvironmentId: environmentId,
  ProjectId: projectId,
  Lists: {},
  Listing: {},
  Search: null,
});

export const PullRequestMentions = createProvider<IPullRequestMentions>("PullRequestMentions", {
  component: true,
});

const NONE: IFound["Options"] = { authors: [], references: [] };

const DEBOUNCE_MS = 200;

const listMentions = action(function* listMentions(
  draft: IPullRequestMentions,
  sigil: ISigil,
): OpenGenerator {
  if (draft.Listing[sigil]) return;
  draft.Listing[sigil] = true;
  const { EnvironmentId, ProjectId } = draft;
  const [failure, found] = yield* attempt(
    open(pullRequestMentionsEffect({ EnvironmentId, ProjectId, Sigil: sigil, Query: null })),
    ServerError,
  );
  delete draft.Listing[sigil];
  draft.Lists[sigil] = { Options: failure ? NONE : found, Failed: failure !== undefined };
});

/** What the host is asked for as the trigger stands, or null for its own list. */
export const mentionQuery = (trigger: PullRequestComposerTrigger): string | null =>
  debouncedPullRequestCompletionSearch(trigger, pullRequestCompletionKey(trigger)) ?? null;

/** Finds what the trigger at the caret can name. Each keystroke replaces the search before it. */
export const searchMentions = action(
  function* searchMentions(
    draft: IPullRequestMentions,
    trigger: PullRequestComposerTrigger,
  ): OpenGenerator {
    const { sigil } = trigger;
    const listed = draft.Lists[sigil];
    if (listed === undefined || listed.Failed) yield* handOff(listMentions(draft, sigil));
    const query = mentionQuery(trigger);
    if (query === null || (draft.Search?.Sigil === sigil && draft.Search.Query === query)) return;
    yield* open(delay(DEBOUNCE_MS));
    const { EnvironmentId, ProjectId } = draft;
    const [failure, found] = yield* attempt(
      open(pullRequestMentionsEffect({ EnvironmentId, ProjectId, Sigil: sigil, Query: query })),
      ServerError,
    );
    draft.Search = {
      Sigil: sigil,
      Query: query,
      Options: failure ? NONE : found,
      Failed: failure !== undefined,
    };
  },
  { whileRunning: "restart" },
);

/** What there is to offer for the trigger, and whether a better answer is on its way. */
export function foundMentions(
  { Lists, Search }: IPullRequestMentions,
  trigger: PullRequestComposerTrigger,
): IFound & { Pending: boolean } {
  const list = Lists[trigger.sigil];
  const query = mentionQuery(trigger);
  if (query === null)
    return {
      Options: list?.Options ?? NONE,
      Failed: list?.Failed === true,
      Pending: list === undefined,
    };
  const search = Search?.Sigil === trigger.sigil ? Search : null;
  // An older answer stays useful, narrowed to what's typed, until the new one is in.
  const held = search !== null && !search.Failed ? search : list;
  return {
    Options: held?.Options ?? NONE,
    Failed: search?.Query === query && search.Failed,
    Pending: search?.Query !== query,
  };
}
