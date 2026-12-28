import { action, type ActionGenerator, attempt, type Entity } from "treflex";

import type { IProjectEntry } from "./composerMenu";
import { searchEntriesEffect } from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { ServerError } from "./Infrastructure/serverError";
import { PROJECT_FILE_PICKER_RESULT_LIMIT } from "./stockFiles";

const DEBOUNCE_MS = 120;
const MAX_QUERY_LENGTH = 256;

export interface IProjectFileSearch extends Entity<IProjectFileSearch> {
  /** What `Entries` answers, or null before the first answer. */
  Query: string | null;
  Root: string | null;
  Entries: IProjectEntry[];
  Error: string | null;
}

export const emptyFileSearch = () => ({ Query: null, Root: null, Entries: [], Error: null });

// Follows useProjectPathSearch in apps/web/src/state/queries.ts.
export const normalizeFileQuery = (query: string) =>
  query
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, "");

/** The files of `root` that match, or its first files for an empty query. */
export const searchProjectFiles = action(
  function* searchProjectFiles(
    draft: IProjectFileSearch,
    environmentId: string,
    root: string,
    query: string,
    imagesOnly = false,
  ): ActionGenerator {
    const normal = normalizeFileQuery(query);
    if (root === draft.Root && normal === draft.Query) return;
    if (draft.Query !== null) yield* delay(DEBOUNCE_MS);
    const [failure, found] = yield* attempt(
      searchEntriesEffect({
        EnvironmentId: environmentId,
        Cwd: root,
        Query: normal,
        Limit: PROJECT_FILE_PICKER_RESULT_LIMIT,
        Kind: "file",
        ...(imagesOnly ? { ImagesOnly: true } : {}),
      }),
      ServerError,
    );
    draft.Root = root;
    draft.Query = normal;
    draft.Entries = failure ? [] : found.Entries;
    draft.Error = failure?.message ?? null;
  },
  { whileRunning: "restart" },
);
