// Follows pullRequestListGroups.logic.ts and usePullRequestListView.ts in
// apps/web/src/components/pullRequest. Loaded through pullsLoader.ts.
import {
  type EnvironmentPullRequestEntry,
  sortPullRequestsByRecency,
} from "@t3tools/client-runtime/pull-request-list-merge";
import {
  combinePullRequestFilters,
  parsePullRequestQuery,
} from "@t3tools/client-runtime/pull-request-query";
import { isStalePullRequestReply } from "@t3tools/client-runtime/pull-request-reply";
import type {
  PullRequestAction,
  PullRequestDiffStat,
  PullRequestListResult,
  PullRequestSummary,
} from "@t3tools/contracts";
import { inFlight, type SelectorGenerator } from "treflex";

import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import {
  baselineOf,
  type IPullsAnswer,
  type IPullsPage,
  isAnswered,
  menuFilters,
  PULLS_MAX,
  readList,
  scopeOf,
} from "./PullRequestsPage";
import { pullRequestsOf } from "./RightPanel";
import {
  applyPullRequestOverrides,
  collectPullRequestListFacets,
  filterPullRequestsByInvolvement,
  groupPullRequestsByInvolvement,
  largestPullRequestReadCount,
  matchesPullRequestFilters,
  matchesPullRequestQuery,
  narrowPullRequestsToFilters,
  partitionPullRequestsWithPriority,
  type PullRequestAuthorFacet,
  pullRequestDiffStatKey,
  pullRequestEntryKey,
  pullRequestEntryViewer,
  type PullRequestGroup,
  type PullRequestGroupKey,
  pullRequestHostActions,
  type PullRequestLabelFacet,
  type PullRequestListOverride,
  pullRequestOverrideAfterAction,
  rankPullRequestMatches,
  readPullRequestDiffStat,
  scorePullRequestMatch,
  settlePullRequestOverrides,
  sortPullRequestGroups,
  withDiffStat,
} from "./stockPullRequests";

export interface IListedStat {
  additions: number;
  deletions: number;
}

export interface IPullsRow {
  Key: string;
  Entry: EnvironmentPullRequestEntry;
  Group: PullRequestGroupKey;
  /** The host found it by something the row doesn't show. */
  Elsewhere: boolean;
  /** What its host lets anyone do to a pull request. */
  Actions: ReadonlySet<PullRequestAction>;
}

export interface IPullsGroup {
  Key: PullRequestGroupKey;
  /** Empty for the one group of a list that isn't split. */
  Label: string;
  Rows: string[];
}

/**
 * What the page has to show: `loading` before the first rows, `waiting` while filters that hide
 * every row it has are read, `searching` while a search with no match here is.
 */
export type IPullsState = "loading" | "waiting" | "searching" | "failed" | "empty" | "rows";

export interface IPullsShown {
  State: IPullsState;
  Groups: IPullsGroup[];
  Rows: ReadonlyMap<string, IPullsRow>;
  /** The rows shown are an earlier question's. */
  Carried: boolean;
  /** The list is being read. */
  Reading: boolean;
  /** The typed text has no answer yet. */
  Searching: boolean;
  Truncated: boolean;
  /** More rows can be read. */
  More: boolean;
  /** A filter other than the search text narrows the list. */
  Filtered: boolean;
  Providers: PullRequestListResult["providers"];
  Errors: PullRequestListResult["errors"];
}

type IRows = ReadonlyArray<EnvironmentPullRequestEntry>;

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The rows in the order they show, with a later page's after those already there. */
export function rowOrder(held: IRows, arrived: IRows, text: string): EnvironmentPullRequestEntry[] {
  const known = new Set(held.map(pullRequestEntryKey));
  const added = arrived.filter((entry) => !known.has(pullRequestEntryKey(entry)));
  return [...plain(held), ...rankPullRequestMatches(sortPullRequestsByRecency(added), text)];
}

export const longestRead = (entries: IRows): number => largestPullRequestReadCount(entries);

/** What actions here did that the list doesn't say yet. */
export const unsettled = (
  overrides: Record<string, PullRequestListOverride>,
  answered: IRows,
  now: number,
): Record<string, PullRequestListOverride> =>
  Object.fromEntries(
    settlePullRequestOverrides(
      new Map(Object.entries(plain(overrides))),
      answered,
      pullRequestEntryKey,
      now,
    ),
  );

/** What a row shows after an action on it, or null for one that leaves its state alone. */
export const overrideAfter = (
  entry: EnvironmentPullRequestEntry,
  acting: PullRequestAction,
  now: Date,
  reply: PullRequestSummary | undefined,
): PullRequestListOverride | null =>
  pullRequestOverrideAfterAction(entry, acting, now, now.getTime(), reply);

export const sizesOf = (
  environmentId: string,
  stats: ReadonlyArray<PullRequestDiffStat>,
): Record<string, IListedStat> =>
  Object.fromEntries(
    stats.map((stat) => [
      pullRequestDiffStatKey({ ...stat, environmentId }),
      { additions: stat.additions, deletions: stat.deletions },
    ]),
  );

const isUnsized = ({ additions, deletions }: IListedStat) => additions === 0 && deletions === 0;

/** The rows whose size the list left out, or with `all` those already read too. */
export function unsizedRows(page: IPullsPage, all: boolean): IPullRequestReference[] {
  const sizes = new Map(Object.entries(page.Stats));
  const rows = new Map(
    [
      ...(page.List?.Entries ?? []),
      ...(page.Partitions?.Authored ?? []),
      ...(page.Partitions?.Reviewing ?? []),
    ].map((entry) => [pullRequestEntryKey(entry), entry]),
  );
  return [...rows.values()]
    .filter(
      (entry) => isUnsized(entry) && (all || readPullRequestDiffStat(sizes, entry) === undefined),
    )
    .map((entry) => ({
      ProjectId: entry.projectId,
      Host: entry.host,
      Repository: entry.repository,
      Number: entry.number,
    }));
}

/** The rows as the tabs open here know them, which can be newer than the list. */
function* fromTabs(
  page: IPullsPage,
): SelectorGenerator<(entry: EnvironmentPullRequestEntry) => EnvironmentPullRequestEntry> {
  const details = new Map(
    pullRequestsOf(page.Panel).flatMap(({ Reference, Detail }) =>
      Detail === null
        ? []
        : [
            [
              pullRequestEntryKey({
                host: Reference.Host,
                repository: Reference.Repository,
                number: Reference.Number,
              } as EnvironmentPullRequestEntry).toLowerCase(),
              Detail,
            ] as const,
          ],
    ),
  );
  return (entry) => {
    const { environmentId: _environmentId, ...listed } = entry;
    const detail = details.get(pullRequestEntryKey(listed).toLowerCase());
    if (detail === undefined || isStalePullRequestReply(entry, detail)) return entry;
    return {
      ...entry,
      state: detail.state,
      isDraft: detail.isDraft,
      mergeability: detail.mergeability,
      title: detail.title,
      additions: detail.additions,
      deletions: detail.deletions,
      updatedAt: detail.updatedAt,
    };
  };
}

/** The rows to show until the current question is answered, narrowed from the last one's. */
function carriedRows(page: IPullsPage): IPullsAnswer | null {
  const held = page.List;
  if (held === null || held.Scope === scopeOf(page.Preferences)) return held;
  const { state, projectId, host } = page.Preferences;
  const Entries = narrowPullRequestsToFilters(held.Entries, { state, projectId, host });
  return Entries.length === 0 ? null : { ...held, Entries: [...Entries] };
}

export function* pullsShown(page: IPullsPage): SelectorGenerator<IPullsShown> {
  const { Preferences, Sent } = page;
  const { state, involvement } = Preferences;
  const reading = yield* inFlight(readList, page);
  const scope = scopeOf(Preferences);
  const answered = isAnswered(page);
  const list = answered ? page.List : carriedRows(page);
  const baseline = baselineOf(page);
  const typed = parsePullRequestQuery((Preferences.q ?? "").trim());
  const typing = (Preferences.q ?? "").trim();
  const settled = typing === Sent;
  const filters = combinePullRequestFilters(menuFilters(Preferences), typed.filters);
  const filtering = Object.keys(filters).length > 0;
  const viewers = baseline?.viewers ?? list?.viewers ?? {};
  const providers = baseline?.providers ?? list?.providers ?? [];
  const searchable = new Set(
    providers.flatMap((provider) => (provider.searchesOnHost ? [provider.host] : [])),
  );
  const newest = yield* fromTabs(page);
  const overrides = new Map(Object.entries(page.Overrides));
  const matches = (entry: EnvironmentPullRequestEntry) =>
    matchesPullRequestFilters(entry, filters, pullRequestEntryViewer(entry, viewers));
  const narrow = (rows: IRows) => (filtering ? rows.filter(matches) : rows);
  const narrowed = (rows: IRows) =>
    narrow(filterPullRequestsByInvolvement(rows, viewers, involvement));

  const rows = (): IRows => {
    const known = narrowed(list?.Entries ?? []);
    if (typed.text === "") return sortPullRequestsByRecency(known);
    const found = known.filter(
      (entry) =>
        (settled && answered && searchable.has(entry.host)) ||
        matchesPullRequestQuery(entry, typed.text),
    );
    // A host finds whole words, so it can miss a loaded row that a part of one matches. The
    // baseline was read without typed filters, and a row can't be checked for `checks:`.
    const listed = new Set(found.map(pullRequestEntryKey));
    const missed =
      typed.filters.checks === undefined
        ? narrowed(baseline?.Entries ?? []).filter(
            (entry) =>
              !listed.has(pullRequestEntryKey(entry)) && matchesPullRequestQuery(entry, typed.text),
          )
        : [];
    return missed.length === 0 ? found : [...found, ...rankPullRequestMatches(missed, typed.text)];
  };

  const grouped = (): ReadonlyArray<PullRequestGroup<EnvironmentPullRequestEntry>> => {
    const entries = rows();
    if (involvement !== "all") return [{ key: "others", label: "", entries }];
    const held = page.Partitions;
    if (typing !== "" || held?.Scope !== scope || !held.Authored || !held.Reviewing)
      return groupPullRequestsByInvolvement(entries, viewers);
    return partitionPullRequestsWithPriority(
      entries,
      narrow(held.Authored),
      narrow(held.Reviewing),
    );
  };

  const sizes = new Map(Object.entries(page.Stats));
  const groups = sortPullRequestGroups(
    grouped().map((group) => ({
      ...group,
      entries: applyPullRequestOverrides(
        group.entries.map((entry) => newest(withDiffStat(entry, sizes))),
        overrides,
        pullRequestEntryKey,
        state,
      ).filter(
        (entry) => !filtering || !overrides.has(pullRequestEntryKey(entry)) || matches(entry),
      ),
    })),
    Preferences.sort ?? "ready",
    typed.text,
    (entry) => !isUnsized(entry) || readPullRequestDiffStat(sizes, entry) !== undefined,
    involvement,
  ).filter((group) => group.entries.length > 0);

  const actionsOf = pullRequestHostActions(providers);
  const shown = new Map<string, IPullsRow>();
  for (const group of groups)
    for (const entry of group.entries) {
      const key = pullRequestEntryKey(entry);
      shown.set(key, {
        Key: key,
        Entry: entry,
        Group: group.key,
        Elsewhere: typed.text !== "" && scorePullRequestMatch(entry, typed.text) <= 10,
        Actions: actionsOf(entry),
      });
    }

  const carried = !answered && list !== null;
  const searching = typing !== "" && (!settled || (!answered && page.Error === null));
  const more = answered && page.List !== null;
  return {
    State:
      shown.size > 0
        ? "rows"
        : list === null && page.Error === null
          ? "loading"
          : page.Error !== null
            ? "failed"
            : searching
              ? "searching"
              : typing === "" && (!settled || (carried && reading))
                ? "waiting"
                : "empty",
    Groups: groups.map((group) => ({
      Key: group.key,
      Label: group.label,
      Rows: group.entries.map(pullRequestEntryKey),
    })),
    Rows: shown,
    Carried: carried,
    Reading: reading,
    Searching: searching,
    Truncated: list?.truncated === true,
    More: more && (Object.keys(page.List!.nextCursors).length > 0 || page.Size < PULLS_MAX),
    Filtered:
      Object.keys(menuFilters(Preferences)).length > 0 ||
      state !== "open" ||
      involvement !== "all" ||
      Preferences.projectId !== undefined ||
      Preferences.host !== undefined,
    Providers: providers,
    Errors: baseline?.errors ?? list?.errors ?? [],
  };
}

/** The people and labels the Filters menu can offer, from the rows read so far. */
export function pullsFacets(page: IPullsPage): {
  authors: PullRequestAuthorFacet[];
  labels: PullRequestLabelFacet[];
} {
  return collectPullRequestListFacets(
    [...(page.Facets?.Entries ?? []), ...((baselineOf(page) ?? page.List)?.Entries ?? [])],
    page.Preferences.state,
  );
}
