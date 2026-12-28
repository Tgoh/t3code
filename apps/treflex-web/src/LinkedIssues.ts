import { type IssueTrackerKind, type ThreadIssueLink, threadIssueKeyOf } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  entity,
  type Entity,
  getData,
  openResource,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import { type IEnvironment, sessionOf } from "./Environment";
import type { IIssueReference } from "./Infrastructure/issues";
import { getDefaultIssuePanel, type IIssuePanel, issueKey } from "./Issue";
import { issuesOf, openSurface } from "./RightPanel";
import { type IThreadSession, panelChanged } from "./ThreadSession";

declare module "treflex" {
  interface ResourceRegistry {
    "LinkedIssue/Look": { type: "issueLook" };
    "IssueSum/State": { type: "issuesState" };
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

/** Whether the thread is linked to an issue, or null for a thread the server doesn't have yet. */
export function* isLinkedHere(
  draft: IThreadSession,
  reference: IIssueReference,
): SelectorGenerator<boolean | null> {
  const replica = yield* getData(draft, "Replica");
  if (replica?.Shell.Threads[draft.ThreadId] === undefined) return null;
  const { Tracker, Host, Scope, Key } = reference;
  const key = threadIssueKeyOf({
    tracker: Tracker as IssueTrackerKind,
    host: Host,
    scope: Scope,
    key: Key,
  });
  return (yield* threadIssues(draft)).some((link) => threadIssueKeyOf(link) === key);
}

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

/** A thread's issues, as its sidebar row sums them up. */
export interface IIssueSum extends Entity<IIssueSum> {
  EnvironmentId: string;
  References: IIssueReference[];
}

export const followIssueSum = action(function* followIssueSum(
  draft: IIssueSum,
  summaries: boolean,
): ActionGenerator {
  yield* openResource(draft, "IssueSum/State", {
    type: "issuesState",
    params: {
      EnvironmentId: draft.EnvironmentId,
      References: draft.References.map((reference) => ({ ...reference })),
      Summaries: summaries,
    },
  });
});

export const IssueSum = createProvider<IIssueSum>("IssueSum", { component: true });

/** Shows an issue in a thread's right panel, whether or not the thread is open. */
export const openThreadIssue = action(function* openThreadIssue(
  draft: IEnvironment,
  threadId: string,
  link: ThreadIssueLink,
): ActionGenerator {
  const session = yield* sessionOf(draft, threadId);
  yield* openIssue(session, issueReference(link), link.url, link.displayKey);
});

/** Shows an issue in a right panel tab, the one that already holds it if any does. */
export const openIssue = action(function* openIssue(
  draft: IThreadSession,
  reference: IIssueReference,
  url: string | null,
  displayKey: string,
): ActionGenerator {
  const { Right } = draft.Panels;
  const key = issueKey(reference);
  const panel =
    issuesOf(Right).find((held) => issueKey(held.Reference) === key) ??
    (yield* entity<IIssuePanel>(
      getDefaultIssuePanel(draft.EnvironmentId, reference, url, displayKey),
    ));
  openSurface(Right, { Kind: "issue", Panel: panel });
  yield* panelChanged(draft);
});

export const showAllIssues = action(function* showAllIssues(
  draft: IThreadSession,
  all: boolean,
): ActionGenerator {
  draft.Panels.Details.AllIssues = all;
});

export default createProvider<ILinkedIssue>("LinkedIssue", { component: true });
