import { type ThreadIssueLink, threadIssueKeyOf } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  type Entity,
  getData,
  openResource,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IIssueReference } from "./Infrastructure/issues";
import type { IThreadSession } from "./ThreadSession";

declare module "treflex" {
  interface ResourceRegistry {
    "LinkedIssue/Look": { type: "issueLook" };
  }
}

const NO_LINKS: ThreadIssueLink[] = [];

/** The thread's issues, in the order they were linked. */
export function* threadIssues(draft: IThreadSession): SelectorGenerator<ThreadIssueLink[]> {
  const replica = yield* getData(draft, "Replica");
  const thread =
    replica?.Shell.Threads[draft.ThreadId] ?? replica?.OpenThreads[draft.ThreadId]?.Thread;
  return (thread?.issues as ThreadIssueLink[] | undefined) ?? NO_LINKS;
}

// An older thread can hold one issue under two spellings of its key.
export const issueLinkKey = (link: ThreadIssueLink): string =>
  `${threadIssueKeyOf(link)}\u0000${link.key}`;

export const issueReference = (link: ThreadIssueLink): IIssueReference => ({
  ProjectId: link.projectId,
  Tracker: link.tracker,
  Host: link.host,
  Scope: link.scope,
  Key: link.key,
});

/** A linked issue on screen, whose tracker says how it stands. */
export interface ILinkedIssue extends Entity<ILinkedIssue> {
  EnvironmentId: string;
  Reference: IIssueReference;
  Summaries: boolean;
}

export const followIssue = action(function* followIssue(draft: ILinkedIssue): ActionGenerator {
  yield* openResource(draft, "LinkedIssue/Look", {
    type: "issueLook",
    params: {
      EnvironmentId: draft.EnvironmentId,
      Reference: { ...draft.Reference },
      Summaries: draft.Summaries,
    },
  });
});

export const showAllIssues = action(function* showAllIssues(
  draft: IThreadSession,
  all: boolean,
): ActionGenerator {
  draft.Panels.Details.AllIssues = all;
});

export default createProvider<ILinkedIssue>("LinkedIssue", { component: true });
