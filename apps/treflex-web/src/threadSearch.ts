import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { canLeadThreadList, searchThreadList } from "@t3tools/client-runtime/state/thread-list";
import {
  type EnvironmentThreadSearchMatch,
  filterSearchableThreads,
  nextShownOrder,
  type ShownOrder,
  threadSearchMatchKey,
  threadSearchSubject,
  type ThreadSearchShell,
} from "@t3tools/client-runtime/state/thread-search";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  findMessagePhrase,
  findSearchTokenRanges,
  foldSearchQuery,
  isMessagePhraseMatch,
  isMessageWordAt,
  isMessageWordStartAt,
  messageSearchTokens,
  rankMessageMatches,
  scoreThreadSearch,
  type SearchRange,
  type ThreadSearchSubject,
} from "@t3tools/shared/paletteSearch";

import type { IFindStart } from "./Infrastructure/commandEffects";
import type { IWireThreadShell } from "./Infrastructure/wire";

export type IThreadSearchMatch = EnvironmentThreadSearchMatch;

/** What find in thread opens with from a message result. */
export interface IResultFind {
  Query: string;
  /** Null when the result doesn't name its message. */
  Start: IFindStart | null;
}

const NEAR_LENGTH = 120;

/**
 * Searches for the whole query where the snippet holds it as typed, else for its longest word that
 * the snippet has, written as the snippet writes it. Follows findForMessageMatch in
 * apps/web/src/components/chat/threadFindStore.ts.
 */
export function findForMatch(
  match: Pick<IThreadSearchMatch, "snippet" | "messageId" | "quality">,
  query: string,
): IResultFind {
  const { snippet, messageId, quality } = match;
  // The snippet collapses paragraph breaks, which find doesn't search across.
  const together = quality === undefined || isMessagePhraseMatch(quality);
  const tokens = messageSearchTokens(query);
  const long = tokens.long.toSorted((a, b) => b.length - a.length);
  const word =
    long.find((token) => findSearchTokenRanges(snippet, token).length > 0) ?? long[0] ?? query;
  const words = findSearchTokenRanges(snippet, word, true);
  const shown =
    (tokens.exact ? findSearchTokenRanges(snippet, query)[0] : undefined) ??
    (together ? findMessagePhrase(snippet, query) : null) ??
    words.find((range) => isMessageWordAt(snippet, range)) ??
    words.find((range) => isMessageWordStartAt(snippet, range)) ??
    words[0];
  const start = messageId == null ? null : { EntryId: messageId, Occurrence: 0 };
  if (shown === undefined) return { Query: word, Start: start };
  return {
    Query: snippet.slice(shown.start, shown.end),
    Start: start && {
      ...start,
      Near: {
        Before: snippet.slice(0, shown.start).slice(-NEAR_LENGTH),
        After: snippet.slice(shown.end, shown.end + NEAR_LENGTH),
      },
    },
  };
}

// threadSearchSubject caches by shell identity, and a wire row is folded in place, so a row's
// search shell is rebuilt whenever a field that the subject or the `@` menu's filter reads changes.
const searchShells = new WeakMap<IWireThreadShell, { Source: string; Shell: ThreadSearchShell }>();

const searchSource = (thread: IWireThreadShell): string =>
  JSON.stringify([
    thread.title,
    thread.branch,
    thread.createdAt,
    thread.updatedAt,
    thread.latestUserMessageAt,
    thread.latestUserAuthoredMessageAt,
    thread.opens,
    thread.pullRequests,
    thread.linkedPullRequest,
    thread.branchPullRequest,
    thread.settledOverride,
    thread.pinnedAt,
    thread.issues,
    thread.archivedAt,
    thread.lineage,
    thread.delegatedFrom,
    thread.handoff,
  ]);

export function searchShell(thread: IWireThreadShell, environmentId: string): ThreadSearchShell {
  const source = searchSource(thread);
  let held = searchShells.get(thread);
  if (held?.Source !== source) {
    held = { Source: source, Shell: { ...thread, environmentId } as unknown as ThreadSearchShell };
    searchShells.set(thread, held);
  }
  return held.Shell;
}

export function threadSubject(
  thread: IWireThreadShell,
  environmentId: string,
  projectTitle: string | null = null,
): ThreadSearchSubject {
  return threadSearchSubject(searchShell(thread, environmentId), projectTitle);
}

export interface ISearchResult {
  Thread: IWireThreadShell;
  /** Where the title matches, for highlighting. */
  Ranges: ReadonlyArray<SearchRange>;
  /** Set on rows listed only because a message matches. */
  Match: IThreadSearchMatch | null;
}

// Follows the search of the Sidebar component in apps/web/src/components/Sidebar.tsx: stock's
// searchThreadList over the searchable threads, with `messageOrder` and its `lead` by thread id.
export function searchThreads(input: {
  threads: readonly IWireThreadShell[];
  environmentId: string;
  query: string;
  messages: readonly IThreadSearchMatch[];
  messageOrder: readonly string[];
  lead?: string | null;
  projectTitleOf?: (projectId: string) => string | null;
  now: number;
}): ISearchResult[] {
  const query = foldSearchQuery(input.query);
  if (query.length === 0) return [];
  const candidates = filterSearchableThreads(input.threads as never) as IWireThreadShell[];
  const threadOf = new Map<ThreadSearchShell, IWireThreadShell>();
  const shells = candidates.map((thread) => {
    const shell = searchShell(thread, input.environmentId);
    threadOf.set(shell, thread);
    return shell as ThreadSearchShell & { environmentId: EnvironmentId; id: ThreadId };
  });
  const titleOf = (shell: ThreadSearchShell) =>
    shell.projectId === undefined ? null : (input.projectTitleOf?.(shell.projectId) ?? null);
  const key = (threadId: string) =>
    threadSearchMatchKey({
      environmentId: input.environmentId as EnvironmentId,
      threadId: threadId as ThreadId,
    });
  const { results, contentMatches } = searchThreadList(
    shells,
    input.query,
    new Map(
      input.messageOrder.map((threadId) => [key(threadId), { leads: threadId === input.lead }]),
    ),
    input.now,
    { projectTitleOf: titleOf, titleLimit: TITLE_LIMIT },
  );
  const content = new Set<ThreadSearchShell>(contentMatches);
  const matchById = new Map<string, IThreadSearchMatch>(
    input.messages.map((match) => [match.threadId, match]),
  );
  return results.flatMap((shell): ISearchResult[] => {
    const thread = threadOf.get(shell);
    if (thread === undefined) return [];
    if (content.has(shell)) {
      const match = matchById.get(thread.id);
      return match === undefined ? [] : [{ Thread: thread, Ranges: [], Match: match }];
    }
    const subject = threadSearchSubject(shell, titleOf(shell));
    const scored =
      scoreThreadSearch(query, subject, input.now, { picks: false }) ??
      scoreThreadSearch(query, subject, input.now, { picks: false, typos: true });
    return [{ Thread: thread, Ranges: scored?.ranges ?? [], Match: null }];
  });
}

/** Keeps the unvirtualized search list bounded when a query matches a large project's name. */
const TITLE_LIMIT = 50;

/**
 * Server message matches for threads this client lists, best first, kept in the places they were
 * shown so late answers don't move rows under the pointer. With `openThreadId`, the best word match
 * outside the open thread and the rows listed for their names leads, as stock's sidebar picks it.
 */
export function rankMessages(input: {
  threads: readonly IWireThreadShell[];
  environmentId: string;
  query: string;
  matches: readonly IThreadSearchMatch[];
  shown: ShownOrder | null;
  now: number;
  openThreadId?: string | null;
  projectTitleOf?: (projectId: string) => string | null;
  /** Which matches may lead, in place of the sidebar's rule that `openThreadId` turns on. */
  canLead?: (match: IThreadSearchMatch) => boolean;
}): ShownOrder {
  const byId = new Map<string, IWireThreadShell>(
    input.threads.map((thread) => [thread.id, thread]),
  );
  const subjectOf = (threadId: string) => {
    const thread = byId.get(threadId);
    return thread === undefined
      ? undefined
      : threadSubject(thread, input.environmentId, input.projectTitleOf?.(thread.projectId));
  };
  const ranked = rankMessageMatches(
    input.matches,
    (match) => subjectOf(match.threadId),
    foldSearchQuery(input.query),
    input.now,
    { picks: false },
  );
  const matchById = new Map<string, IThreadSearchMatch>(
    ranked.map((match) => [match.threadId, match]),
  );
  const openThreadKey =
    input.openThreadId == null
      ? null
      : scopedThreadKey(
          scopeThreadRef(input.environmentId as EnvironmentId, input.openThreadId as ThreadId),
        );
  return nextShownOrder(
    input.shown,
    input.query,
    ranked.map((match) => match.threadId),
    Number.POSITIVE_INFINITY,
    input.canLead !== undefined
      ? {
          canLead: (threadId) => {
            const match = matchById.get(threadId);
            return match !== undefined && input.canLead!(match);
          },
        }
      : input.openThreadId === undefined
        ? undefined
        : {
            canLead: (threadId) =>
              canLeadThreadList({
                match: matchById.get(threadId),
                subject: subjectOf(threadId),
                openThreadKey,
                query: input.query,
                now: input.now,
              }),
          },
  );
}

export interface IResultGroup {
  /** Null when the sidebar isn't grouped by project. */
  ProjectId: string | null;
  Results: ISearchResult[];
}

/**
 * Lays results out as the sidebar lists threads: grouped by project in folder order, ranked within
 * each, or as one ranked list.
 */
export function groupResults(
  results: readonly ISearchResult[],
  folderOrder: readonly string[] | null,
): IResultGroup[] {
  if (folderOrder === null)
    return results.length === 0 ? [] : [{ ProjectId: null, Results: [...results] }];
  const groups = new Map<string, ISearchResult[]>();
  for (const projectId of folderOrder) groups.set(projectId, []);
  for (const result of results) {
    const projectId = result.Thread.projectId;
    const group = groups.get(projectId);
    if (group === undefined) groups.set(projectId, [result]);
    else group.push(result);
  }
  return [...groups]
    .filter(([, held]) => held.length > 0)
    .map(([projectId, held]) => ({ ProjectId: projectId, Results: held }));
}

/**
 * Leaves out threads outside the chosen projects, except the selected one, as hidden projects do;
 * no choice means every project.
 */
export function scopeThreads<T extends { id: string; projectId: string }>(
  threads: readonly T[],
  scope: ReadonlySet<string>,
  selectedId: string | null,
): T[] {
  return scope.size === 0
    ? [...threads]
    : threads.filter((thread) => scope.has(thread.projectId) || thread.id === selectedId);
}

/** A scope whose projects are all gone or hidden reads as every project. */
export function liveScope(
  scope: ReadonlySet<string>,
  pickable: ReadonlySet<string>,
): ReadonlySet<string> {
  const live = [...scope].filter((projectId) => pickable.has(projectId));
  return live.length === scope.size ? scope : new Set(live);
}
