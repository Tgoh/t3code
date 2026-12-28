import { PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH } from "@t3tools/contracts";
import { action, type ActionGenerator, attempt, type Entity } from "treflex";

import { type IContentMatch, searchContentsEffect } from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { ServerError } from "./Infrastructure/serverError";

const DEBOUNCE_MS = 120;
const RESULT_LIMIT = 500;
const INDEXING_RETRY_MS = 30_000;

export interface IContentQuery {
  /** As typed: spaces count in a search of file contents. */
  Text: string;
  CaseSensitive: boolean;
  WholeWord: boolean;
  UseRegex: boolean;
}

export interface IContentSearch extends Entity<IContentSearch> {
  /** The query the rest answers; null before an answer and while a search is tried again. */
  Answered: IContentQuery | null;
  Matches: IContentMatch[];
  Truncated: boolean;
  InvalidRegex: boolean;
  Error: string | null;
}

const NOTHING = { Matches: [], Truncated: false, InvalidRegex: false, Error: null };

export const emptyContentSearch = () => ({ Answered: null, ...NOTHING });

export const queryTooLong = (text: string) =>
  text.length > PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH;

export const isSearchable = (text: string) => text.trim() !== "" && !queryTooLong(text);

export const sameOptions = (held: IContentQuery | null, query: IContentQuery) =>
  held !== null &&
  held.CaseSensitive === query.CaseSensitive &&
  held.WholeWord === query.WholeWord &&
  held.UseRegex === query.UseRegex;

export const answers = (held: IContentQuery | null, query: IContentQuery) =>
  sameOptions(held, query) && held!.Text === query.Text;

// Follows useProjectContentSearch in apps/web/src/state/queries.ts.
/** The lines under `root` that match. While the server still indexes the folder, it asks again. */
export const searchProjectContents = action(
  function* searchProjectContents(
    draft: IContentSearch,
    environmentId: string,
    root: string,
    query: IContentQuery,
  ): ActionGenerator {
    if (!isSearchable(query.Text)) {
      Object.assign(draft, emptyContentSearch());
      return;
    }
    if (answers(draft.Answered, query) && draft.Error === null) return;
    yield* delay(DEBOUNCE_MS);
    for (;;) {
      const [failure, found] = yield* attempt(
        searchContentsEffect({
          EnvironmentId: environmentId,
          Cwd: root,
          Query: query.Text,
          Limit: RESULT_LIMIT,
          CaseSensitive: query.CaseSensitive,
          WholeWord: query.WholeWord,
          UseRegex: query.UseRegex,
        }),
        ServerError,
      );
      draft.Answered = { ...query };
      if (!failure && found.Kind === "found") {
        draft.Matches = found.Matches;
        draft.Truncated = found.Truncated;
        draft.InvalidRegex = found.InvalidRegex;
        draft.Error = null;
        return;
      }
      Object.assign(draft, NOTHING, {
        Error: failure ? failure.message : found.Kind === "indexing" ? found.Message : null,
      });
      if (failure) return;
      yield* delay(INDEXING_RETRY_MS);
      draft.Answered = null;
    }
  },
  { whileRunning: "restart" },
);
