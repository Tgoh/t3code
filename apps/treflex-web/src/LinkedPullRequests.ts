import { resolvePullRequestPreviewTarget } from "@t3tools/client-runtime/change-request-links";
import { canStartThreadPullRequestWatch } from "@t3tools/client-runtime/thread-pull-request-compatibility";
import {
  type LinkedPullRequestSort,
  type PullRequestListLine,
  pullRequestListLines,
  resolveThreadCurrentPullRequestLink,
  resolveThreadPullRequestChains,
  sortPullRequestListLines,
  visibleThreadPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import type {
  EnvironmentId,
  ProjectId,
  PullRequestSummary,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  getData,
  open,
  type OpenGenerator,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import { type IEnvironment, sessionOf } from "./Environment";
import { delay } from "./Infrastructure/delay";
import {
  type IPullRequestReference,
  pullRequestSummaryEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import type { IWireProject } from "./Infrastructure/wire";
import { openSurface } from "./RightPanel";
import { type IThreadSession, panelChanged } from "./ThreadSession";

const NO_LINKS: ThreadPullRequestLink[] = [];

/**
 * A thread's links to hand to client-runtime, which caches a list's stacks by its array. The shell
 * updates the one in state in place, so passing that would keep showing the first stacks.
 */
export const copyLinks = (links: ReadonlyArray<ThreadPullRequestLink>): ThreadPullRequestLink[] =>
  JSON.parse(JSON.stringify(links));

/** The thread's pull requests as the server lists them, with those dismissed from it. */
export function* threadPullRequests(
  draft: IThreadSession,
): SelectorGenerator<ThreadPullRequestLink[]> {
  const replica = yield* getData(draft, "Replica");
  const row = replica?.Shell.Threads[draft.ThreadId];
  const thread = row ?? replica?.OpenThreads[draft.ThreadId]?.Thread;
  return thread?.pullRequests === undefined ? NO_LINKS : copyLinks(thread.pullRequests);
}

export const linkOf = (link: ThreadPullRequestLink) =>
  `${link.host}/${link.repository}#${link.number}`;

export interface ILinkedPullRequests {
  Lines: ReadonlyArray<PullRequestListLine>;
  /** Links in more than one stack, or standing alone, which an order can move. */
  Sortable: boolean;
  Open: number;
  /** The repository every link shares, or null when they span several. */
  Repository: string | null;
  SyncedAt: string | null;
}

// Follows EnabledThreadPullRequestsPanel in
// apps/web/src/components/pullRequest/ThreadPullRequestsPanel.tsx.
export function linkedPullRequests(
  links: ReadonlyArray<ThreadPullRequestLink>,
  sort: LinkedPullRequestSort,
): ILinkedPullRequests {
  const chains = resolveThreadPullRequestChains(links);
  const shown = visibleThreadPullRequests(links);
  const repositories = new Set(shown.map((link) => `${link.host}/${link.repository}`));
  const synced = shown.flatMap((link) => link.snapshot?.syncedAt ?? []);
  return {
    Lines: sortPullRequestListLines(pullRequestListLines(chains), sort),
    Sortable: chains.length > 1,
    Open: shown.filter((link) => (link.snapshot?.state ?? "open") === "open").length,
    Repository: repositories.size > 1 ? null : (shown[0]?.repository ?? null),
    SyncedAt: synced.length === 0 ? null : synced.reduce((a, b) => (a > b ? a : b)),
  };
}

/** The pull request a thread's details show first, and its others in the order they're listed. */
export function currentPullRequest(links: ReadonlyArray<ThreadPullRequestLink>): {
  Current: ThreadPullRequestLink | null;
  Rest: ThreadPullRequestLink[];
} {
  const current = resolveThreadCurrentPullRequestLink(links);
  if (current === null) return { Current: null, Rest: [] };
  const lines = pullRequestListLines(resolveThreadPullRequestChains(links));
  return {
    Current: current,
    Rest: lines.map((line) => line.link).filter((link) => linkOf(link) !== linkOf(current)),
  };
}

/** Whether the server can watch pull requests, and whether this thread may start a watch. */
export function* pullRequestWatching(
  draft: IThreadSession,
): SelectorGenerator<{ Offered: boolean; CanStart: boolean }> {
  const replica = yield* getData(draft, "Replica");
  const thread = replica?.Shell.Threads[draft.ThreadId];
  return {
    Offered: replica?.Config?.environment?.capabilities.threadPullRequestWatch === true,
    CanStart:
      thread !== undefined &&
      canStartThreadPullRequestWatch({
        archivedAt: thread.archivedAt ?? null,
        settledAt: thread.settledAt ?? null,
        settledOverride: thread.settledOverride,
        lineage: thread.lineage,
      } as never),
  };
}

export const openThreadPullRequests = action(function* openThreadPullRequests(
  draft: IEnvironment,
  threadId: string,
): ActionGenerator {
  yield* openPullRequests(yield* sessionOf(draft, threadId));
});

export const openPullRequests = action(function* openPullRequests(
  draft: IThreadSession,
): ActionGenerator {
  openSurface(draft.Panels.Right, { Kind: "pullRequests" });
  yield* panelChanged(draft);
});

export const togglePullRequests = action(function* togglePullRequests(
  draft: IThreadSession,
): ActionGenerator {
  if (draft.PullRequestsUnfolded) delete draft.PullRequestsUnfolded;
  else draft.PullRequestsUnfolded = true;
});

/** What the open link dialog has read of the pull request typed into it, which goes when it closes. */
export interface ILinkPreview extends Entity<ILinkPreview> {
  EnvironmentId: string;
  Url: string | null;
  PullRequest: PullRequestSummary | null;
}

export const getDefaultLinkPreview = (environmentId: string): Omit<ILinkPreview, "$Id"> => ({
  EnvironmentId: environmentId,
  Url: null,
  PullRequest: null,
});

/** The project the server reads a pull request through, or null when none here holds its repository. */
export function previewReference(
  environmentId: string,
  projects: Record<string, IWireProject>,
  projectId: string | null,
  url: string,
): IPullRequestReference | null {
  const target = resolvePullRequestPreviewTarget({
    environmentId: environmentId as EnvironmentId,
    projects: Object.values(projects).map((project) => ({
      id: project.id,
      environmentId: environmentId as EnvironmentId,
      repositoryIdentity: project.repositoryIdentity,
    })) as Parameters<typeof resolvePullRequestPreviewTarget>[0]["projects"],
    pullRequestsEnabled: true,
    url,
    projectId: (projectId ?? undefined) as ProjectId | undefined,
  });
  if (target === null) return null;
  const { projectId: reader, host, repository, number } = target.input;
  return { ProjectId: reader, Host: host!, Repository: repository, Number: number };
}

const TYPING_MS = 300;

/** Reads the pull request typed last, once the typing stops. One that can't be read stays unnamed. */
export const previewLink = action(
  function* previewLink(
    draft: ILinkPreview,
    url: string | null,
    reference: IPullRequestReference | null,
  ): OpenGenerator {
    if (url === draft.Url && draft.PullRequest !== null) return;
    draft.Url = url;
    draft.PullRequest = null;
    if (reference === null) return;
    yield* open(delay(TYPING_MS));
    const [failure, found] = yield* attempt(
      open(pullRequestSummaryEffect({ EnvironmentId: draft.EnvironmentId, Reference: reference })),
      ServerError,
    );
    if (!failure) draft.PullRequest = found;
  },
  { whileRunning: "restart" },
);

export default createProvider<ILinkPreview>("LinkPreview", { component: true });
