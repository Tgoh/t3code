import { resolvePullRequestPreviewTarget } from "@t3tools/client-runtime/change-request-links";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { canStartThreadPullRequestWatch } from "@t3tools/client-runtime/thread-pull-request-compatibility";
import {
  type LinkedPullRequestSort,
  type PullRequestListLine,
  pullRequestListLines,
  resolveThreadCurrentPullRequestLink,
  resolveThreadPullRequestChains,
  sortPullRequestListLines,
  threadPullRequestKeyOf,
  threadPullRequestKeysEqual,
  visibleThreadPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import type {
  EnvironmentId,
  ProjectId,
  PullRequestSummary,
  ReviewCommentContextRecord,
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
  ThreadPullRequestSnapshot,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  entity,
  type Entity,
  getData,
  open,
  type OpenGenerator,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import { isReviewComment, referencedRecords } from "./contextRecords";
import { type IEnvironment, sessionOf } from "./Environment";
import { delay } from "./Infrastructure/delay";
import {
  type IPullRequestReference,
  pullRequestSummaryEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import type { IWireProject } from "./Infrastructure/wire";
import {
  getDefaultPullRequestPanel,
  goToPlace,
  type IPullRequestPanel,
  pullRequestKey,
} from "./PullRequest";
import { checksState } from "./pullRequestChecks";
import { openSurface, pullRequestsOf } from "./RightPanel";
import { appendContextRecords, type IThreadSession, panelChanged } from "./ThreadSession";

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

/** Whether the thread shows a link to `url`, or null for a thread the server doesn't have yet. */
export function* isLinkedHere(
  draft: IThreadSession,
  url: string,
): SelectorGenerator<boolean | null> {
  const replica = yield* getData(draft, "Replica");
  if (replica?.Shell.Threads[draft.ThreadId] === undefined) return null;
  const parsed = sourceControlClients.parseChangeRequestUrl(url)?.link;
  if (parsed === undefined) return null;
  const links = yield* threadPullRequests(draft);
  return visibleThreadPullRequests(links).some((link) => threadPullRequestKeysEqual(link, parsed));
}

export const linkOf = (link: ThreadPullRequestLink) =>
  `${link.host}/${link.repository}#${link.number}`;

/** What the thread's Pull request tabs have read, by pull request. */
export function* pullRequestsRead(
  draft: IThreadSession,
): SelectorGenerator<Record<string, ThreadPullRequestSnapshot>> {
  const read: Record<string, ThreadPullRequestSnapshot> = {};
  for (const { Reference, Detail } of pullRequestsOf(draft.Panels.Right)) {
    if (Detail === null) continue;
    const { Host: host, Repository: repository, Number: number } = Reference;
    read[threadPullRequestKeyOf({ host, repository, number })] = {
      state: Detail.state,
      title: Detail.title,
      headBranch: Detail.headBranch,
      baseBranch: Detail.baseBranch,
      isDraft: Detail.isDraft,
      updatedAt: Detail.updatedAt,
      syncedAt: new Date(Detail.observedAt ?? Detail.updatedAt).toISOString(),
      author: Detail.author && { ...Detail.author },
      additions: Detail.additions,
      deletions: Detail.deletions,
      checksState: checksState(Detail.checks),
      mergeability: Detail.mergeability,
      ...(Detail.reviewDecision === undefined ? {} : { reviewDecision: Detail.reviewDecision }),
    };
  }
  return read;
}

// Follows comparePullRequestSummaries in packages/client-runtime/src/state/pullRequests.ts.
function newestSnapshot(
  saved: ThreadPullRequestSnapshot | null,
  read: ThreadPullRequestSnapshot | undefined,
): ThreadPullRequestSnapshot | null {
  if (read === undefined) return saved;
  if (saved === null) return read;
  const age =
    Number(read.state === "merged") - Number(saved.state === "merged") ||
    Date.parse(read.updatedAt!) - Date.parse(saved.updatedAt ?? new Date(0).toISOString()) ||
    Date.parse(read.syncedAt) - Date.parse(saved.syncedAt);
  return age < 0 ? saved : { ...saved, ...read };
}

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
  read: Record<string, ThreadPullRequestSnapshot> = {},
): ILinkedPullRequests {
  const chains = resolveThreadPullRequestChains(links);
  const shown = visibleThreadPullRequests(links);
  const repositories = new Set(shown.map((link) => `${link.host}/${link.repository}`));
  const synced = shown.flatMap((link) => link.snapshot?.syncedAt ?? []);
  const newest = (link: ThreadPullRequestLink): ThreadPullRequestLink => ({
    ...link,
    snapshot: newestSnapshot(link.snapshot, read[threadPullRequestKeyOf(link)]),
  });
  const lines = pullRequestListLines(chains).map((line) => ({ ...line, link: newest(line.link) }));
  return {
    Lines: sortPullRequestListLines(lines, sort),
    Sortable: chains.length > 1,
    Open: shown.filter((link) => (newest(link).snapshot?.state ?? "open") === "open").length,
    Repository: repositories.size > 1 ? null : (shown[0]?.repository ?? null),
    SyncedAt: synced.length === 0 ? null : synced.reduce((a, b) => (a > b ? a : b)),
  };
}

/** The pull request a thread's details show first, and its others in the order they're listed. */
export function detailsPullRequests(links: ReadonlyArray<ThreadPullRequestLink>): {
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

export interface IPlacedPullRequest {
  Reference: IPullRequestReference;
  Url: string;
}

// Follows threadPullRequestPanelTarget in
// apps/web/src/components/pullRequest/pullRequestDetail.logic.ts.
/** The pull request the thread is on: its current link, else the one its branch has. */
export function* currentPullRequest(
  draft: IThreadSession,
): SelectorGenerator<IPlacedPullRequest | null> {
  const replica = yield* getData(draft, "Replica");
  const thread =
    replica?.Shell.Threads[draft.ThreadId] ?? replica?.OpenThreads[draft.ThreadId]?.Thread;
  if (thread === undefined || thread === null) return null;
  const links = yield* threadPullRequests(draft);
  const current = resolveThreadCurrentPullRequestLink(links);
  if (current !== null)
    return { Reference: linkedReference(thread.projectId, current), Url: current.url };
  return heldPullRequest(thread.linkedPullRequest ?? thread.branchPullRequest);
}

/** The pull request the thread itself is linked to, leaving out one that only shares its branch. */
export function* linkedPullRequest(
  draft: IThreadSession,
): SelectorGenerator<IPlacedPullRequest | null> {
  const replica = yield* getData(draft, "Replica");
  const thread =
    replica?.Shell.Threads[draft.ThreadId] ?? replica?.OpenThreads[draft.ThreadId]?.Thread;
  return heldPullRequest(thread?.linkedPullRequest);
}

function heldPullRequest(
  held: ThreadLinkedPullRequest | null | undefined,
): IPlacedPullRequest | null {
  const link = held == null ? null : sourceControlClients.parseChangeRequestUrl(held.url)?.link;
  if (held == null || link == null) return null;
  return {
    Reference: {
      ProjectId: held.projectId,
      Host: link.authority ?? link.host,
      Repository: held.repository,
      Number: held.number,
    },
    Url: held.url,
  };
}

export const linkedReference = (
  projectId: string,
  link: Pick<ThreadPullRequestLink, "host" | "repository" | "number">,
): IPullRequestReference => ({
  ProjectId: projectId,
  Host: link.host,
  Repository: link.repository,
  Number: link.number,
});

/** Shows a pull request in the tab that already holds it, or in a new last one. */
export const openPullRequest = action(function* openPullRequest(
  draft: IThreadSession,
  reference: IPullRequestReference,
  url: string | null,
  fromList: boolean,
): ActionGenerator {
  yield* placePullRequest(draft, reference, url, fromList);
  yield* panelChanged(draft);
});

/** The caller settles the panel. */
export function* placePullRequest(
  draft: IThreadSession,
  reference: IPullRequestReference,
  url: string | null,
  fromList: boolean,
): ActionGenerator {
  const { Right } = draft.Panels;
  const key = pullRequestKey(reference);
  const held = pullRequestsOf(Right).find((panel) => pullRequestKey(panel.Reference) === key);
  if (held !== undefined) held.FromList = fromList;
  const panel =
    held ??
    (yield* entity<IPullRequestPanel>(
      getDefaultPullRequestPanel(draft.EnvironmentId, reference, url, fromList),
    ));
  openSurface(Right, { Kind: "pullRequest", Panel: panel });
  if (url !== null) yield* goToPlace(panel, url);
}

// Follows addCommentToChat in apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx.
/** Adds a pull request's comment to the draft, after the pull request itself when it isn't there. */
export const addCommentToChat = action(function* addCommentToChat(
  draft: IThreadSession,
  about: ReviewCommentContextRecord,
  comment: ReviewCommentContextRecord,
): ActionGenerator {
  const known = referencedRecords(draft.Draft, draft.Contexts).some(
    (held) => isReviewComment(held) && held.pullRequest?.url === about.pullRequest?.url,
  );
  yield* appendContextRecords(draft, known ? [comment] : [about, comment]);
});

export const openThreadPullRequest = action(function* openThreadPullRequest(
  draft: IEnvironment,
  threadId: string,
  reference: IPullRequestReference,
  url: string,
): ActionGenerator {
  yield* openPullRequest(yield* sessionOf(draft, threadId), reference, url, false);
});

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

/** The projects as client-runtime matches a pull request's address against them. */
export const linkProjects = (environmentId: string, projects: Record<string, IWireProject>) =>
  Object.values(projects).map((project) => ({
    id: project.id,
    environmentId: environmentId as EnvironmentId,
    repositoryIdentity: project.repositoryIdentity,
  })) as Parameters<typeof resolvePullRequestPreviewTarget>[0]["projects"];

/** The project the server reads a pull request through, or null when none here holds its repository. */
export function previewReference(
  environmentId: string,
  projects: Record<string, IWireProject>,
  projectId: string | null,
  url: string,
): IPullRequestReference | null {
  const target = resolvePullRequestPreviewTarget({
    environmentId: environmentId as EnvironmentId,
    projects: linkProjects(environmentId, projects),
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
