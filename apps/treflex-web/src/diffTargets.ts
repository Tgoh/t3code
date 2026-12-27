import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { ServerError } from "./Infrastructure/serverError";
import {
  baseRefsEffect,
  branchCommitsEffect,
  type IBaseRef,
  type IBranchCommits,
} from "./Infrastructure/sourceControlEffects";

interface ICheckout {
  EnvironmentId: string;
  Cwd: string;
}

/** What an open menu of the diff's toolbar lists, which goes when it closes. */
interface IListed<T> {
  /** Null until the first answer; a new read keeps the last one until its own lands. */
  Found: T | null;
  Error: string | null;
}

export interface ICommitList extends IListed<IBranchCommits>, Entity<ICommitList> {}
export interface IBaseRefList extends IListed<IBaseRef[]>, Entity<IBaseRefList> {}

export const NOTHING_LISTED = { Found: null, Error: null };

export const CommitList = createProvider<ICommitList>("Diff/CommitList", { component: true });
export const BaseRefList = createProvider<IBaseRefList>("Diff/BaseRefList", { component: true });

export const loadCommits = action(
  function* loadCommits(
    draft: ICommitList,
    checkout: ICheckout,
    baseRef: string | null,
  ): OpenGenerator {
    const [failure, found] = yield* attempt(
      open(branchCommitsEffect({ ...checkout, BaseRef: baseRef })),
      ServerError,
    );
    draft.Error = failure ? failure.message : null;
    if (!failure) draft.Found = found;
  },
  { whileRunning: "restart" },
);

export const loadBaseRefs = action(
  function* loadBaseRefs(
    draft: IBaseRefList,
    checkout: ICheckout,
    head: string,
    query: string,
  ): OpenGenerator {
    const [failure, found] = yield* attempt(
      open(baseRefsEffect({ ...checkout, Head: head, Query: query })),
      ServerError,
    );
    draft.Error = failure ? failure.message : null;
    if (!failure) draft.Found = found;
  },
  { whileRunning: "restart" },
);
