import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import {
  boundPullRequestFilters,
  combinePullRequestFilters,
  parsePullRequestQuery,
} from "@t3tools/client-runtime/pull-request-query";
import type {
  EnvironmentId,
  PullRequestListCursors,
  PullRequestListFilters,
  PullRequestListInput,
  PullRequestListResult,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  entity,
  type Entity,
  handOff,
  isEnded,
  named,
  open,
  type OpenGenerator,
  openResource,
  publishToNearest,
  type ResourceDeliveryOf,
  select,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import { clockNowEffect } from "./Infrastructure/preferences";
import {
  forgetPullRequestsEffect,
  type ISavedPullRequestView,
  pullRequestListEffect,
  pullRequestListStatsEffect,
  storedListPreferencesEffect,
  storedPullRequestViewsEffect,
  storeListPreferencesEffect,
} from "./Infrastructure/pullRequestList";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import { rememberedPanelEffect, rememberPanelEffect } from "./Infrastructure/rightPanelMemory";
import { ServerError } from "./Infrastructure/serverError";
import {
  followPullRequest,
  getDefaultPullRequestPanel,
  type IPullRequestPanel,
  loadPullRequest,
  pullRequestKey,
  unfollowPullRequest,
} from "./PullRequest";
import { pullsLogic } from "./pullsLoader";
import {
  bringForward,
  getDefaultRightPanel,
  hidePanel,
  type IRightPanel,
  movedOrder,
  openSurface,
  pullRequestsOf,
  removeSurfaces,
  shownSurface,
  surfaceId,
  surfaceOf,
} from "./RightPanel";
import { pullRequestListPreferences, type PullRequestListPreferences } from "./stockFiles";
import type { IListedStat, IPullsShown } from "./pullsLogic";
import type { PullRequestListOverride, PullRequestQuickAction } from "./stockPullRequests";

// Follows PullRequestsPage.tsx and usePullRequestListView.ts in
// apps/web/src/components/pullRequest, for one environment.

declare module "treflex" {
  interface ResourceRegistry {
    "PullRequests/Changes": { type: "pullRequestChanges" };
  }
  interface MessageRegistry {
    /** Which pull request shows beside the page's list, or none. */
    "PullRequests/Shown": { Reference: IPullRequestReference | null };
  }
}

/** Stands for a thread's id where the device remembers panels. */
const PANEL_ID = "pull-requests";

/** One short of a hundred: a host is asked for one more than this, and GitHub serves a hundred at once. */
export const PULLS_PAGE = 99;
export const PULLS_MAX = 500;
const TYPING_MS = 250;
const STATS_MAX = 500;

/** What the server said to one question, with later pages added to its rows. */
export interface IPullsAnswer extends Pick<
  PullRequestListResult,
  "viewers" | "providers" | "errors" | "truncated" | "nextCursors"
> {
  /** The filters it's for, as `scopeOf` names them. */
  Scope: string;
  /** The search text it's for. */
  Sent: string;
  Entries: EnvironmentPullRequestEntry[];
}

export interface IPullsPartitions {
  Scope: string;
  Authored: EnvironmentPullRequestEntry[] | null;
  Reviewing: EnvironmentPullRequestEntry[] | null;
}

export interface IPullsPage extends Entity<IPullsPage> {
  EnvironmentId: string;
  /** On screen. The page keeps its rows and tabs while it isn't. */
  Shown: boolean;
  /** Its filters, order and search text as they stand, typing included. */
  Preferences: PullRequestListPreferences;
  /** The search text last asked about, which follows the typing. */
  Sent: string;
  /** How many rows it asks each repository for. */
  Size: number;
  /** The newest answer, which can be for an earlier question. */
  List: IPullsAnswer | null;
  /** Why the current question has no newer answer. */
  Error: { Text: string; Settings: boolean } | null;
  /** The rows without any search text, kept while a search shows. */
  Baseline: IPullsAnswer | null;
  /** The viewer's own rows and those waiting on their review, past what `List` reaches. */
  Partitions: IPullsPartitions | null;
  /** Rows in any state, which the author and label filters count. */
  Facets: { Key: string; Entries: EnvironmentPullRequestEntry[] } | null;
  /** The size of each pull request, by `pullRequestDiffStatKey`. */
  Stats: Record<string, IListedStat>;
  /** What an action here did to a row, until the list says the same. */
  Overrides: Record<string, PullRequestListOverride>;
  /** The quick actions their hosts haven't answered yet, by row. */
  Acting: Record<string, PullRequestQuickAction>;
  /** Its host is being asked again because the person said so. */
  Refreshing: boolean;
  /** The searches and filters saved on this device. */
  Views: ISavedPullRequestView[];
  /** The pull requests open beside the list, which are its only tabs. */
  Panel: IRightPanel;
}

export const getDefaultPullsPage = (environmentId: string): Omit<IPullsPage, "$Id"> => ({
  EnvironmentId: environmentId,
  Shown: false,
  Preferences: { involvement: "all", state: "open" },
  Sent: "",
  Size: PULLS_PAGE,
  List: null,
  Error: null,
  Baseline: null,
  Partitions: null,
  Facets: null,
  Stats: {},
  Overrides: {},
  Acting: {},
  Refreshing: false,
  Views: [],
  Panel: getDefaultRightPanel(),
});

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const typedText = ({ q }: PullRequestListPreferences) => (q ?? "").trim();

export const menuFilters = (held: PullRequestListPreferences): PullRequestListFilters => ({
  ...(held.draft ? { draft: held.draft } : {}),
  ...(held.review ? { review: held.review } : {}),
  ...(held.checks ? { checks: held.checks } : {}),
  ...(held.author ? { author: held.author } : {}),
  ...(held.labels?.length ? { labels: held.labels.map((label) => [label]) } : {}),
});

const placeOf = ({ projectId, host }: PullRequestListPreferences) => ({
  ...(projectId ? { projectId } : {}),
  ...(host ? { host } : {}),
});

/** Names the filters a set of rows is for, search text and order aside. */
export const scopeOf = (held: PullRequestListPreferences): string =>
  JSON.stringify([held.state, held.involvement, placeOf(held), menuFilters(held)]);

function listInput(held: PullRequestListPreferences, sent: string): PullRequestListInput {
  const typed = parsePullRequestQuery(sent);
  const filters = boundPullRequestFilters(
    combinePullRequestFilters(menuFilters(held), typed.filters),
  );
  return plain({
    state: held.state,
    involvement: held.involvement,
    ...placeOf(held),
    ...(Object.keys(filters).length > 0 ? { filters } : {}),
    ...(typed.text ? { query: typed.text } : {}),
  });
}

const entriesOf = (environmentId: string, { entries }: PullRequestListResult) =>
  entries.map((entry) => ({ ...entry, environmentId: environmentId as EnvironmentId }));

export const isAnswered = (page: IPullsPage): boolean =>
  page.List !== null &&
  page.List.Sent === page.Sent &&
  page.List.Scope === scopeOf(page.Preferences);

/** The rows of the current filters without its search text, or null before they're read. */
export function baselineOf(page: IPullsPage): IPullsAnswer | null {
  const scope = scopeOf(page.Preferences);
  return (
    [page.List, page.Baseline].find((held) => held?.Scope === scope && held.Sent === "") ?? null
  );
}

/** Reads the rows the page asks for, or with `Cursors` the ones after those it has. */
export const readList = action(
  function* readList(
    draft: IPullsPage,
    cursors: PullRequestListCursors | null = null,
  ): OpenGenerator {
    const { Sent } = draft;
    const scope = scopeOf(draft.Preferences);
    const answer = yield* open(
      pullRequestListEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: {
          ...listInput(draft.Preferences, Sent),
          limit: draft.Size,
          ...(cursors === null ? {} : { cursors }),
        },
      }),
    );
    if (answer.Data === null) {
      draft.Error = { Text: answer.Error, Settings: answer.Settings };
      return;
    }
    draft.Error = null;
    const { entries: _entries, ...data } = answer.Data;
    const arrived = entriesOf(draft.EnvironmentId, answer.Data);
    const { text } = parsePullRequestQuery(Sent);
    const held = cursors !== null && isAnswered(draft) ? draft.List : null;
    draft.List = {
      ...data,
      ...(held === null
        ? {}
        : {
            viewers: { ...held.viewers, ...data.viewers },
            providers: held.providers,
            errors: held.errors,
          }),
      Scope: scope,
      Sent,
      Entries: pullsLogic().rowOrder(held?.Entries ?? [], arrived, text),
    };
    const now = yield* clockNowEffect();
    draft.Overrides = pullsLogic().unsettled(draft.Overrides, arrived, now);
    yield* handOff(readStats(draft));
    if (Sent === "" && cursors === null) yield* readPartitions(draft);
  },
  { whileRunning: "restart" },
);

const readBaseline = action(
  function* readBaseline(draft: IPullsPage): OpenGenerator {
    const scope = scopeOf(draft.Preferences);
    const { Data } = yield* open(
      pullRequestListEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: { ...listInput(draft.Preferences, ""), limit: PULLS_PAGE },
      }),
    );
    if (Data === null) return;
    const { entries: _entries, ...data } = Data;
    draft.Baseline = {
      ...data,
      Scope: scope,
      Sent: "",
      Entries: entriesOf(draft.EnvironmentId, Data),
    };
  },
  { whileRunning: "restart" },
);

/**
 * Reads the viewer's own rows and those waiting on their review. After the list, whose answer shows
 * a host which repositories it can search: an empty search before that reads each one by itself.
 */
function* readPartitions(draft: IPullsPage): ActionGenerator {
  const { involvement } = draft.Preferences;
  if (involvement !== "all" || (baselineOf(draft)?.Entries.length ?? 0) === 0) return;
  const scope = scopeOf(draft.Preferences);
  if (draft.Partitions?.Scope !== scope)
    draft.Partitions = { Scope: scope, Authored: null, Reviewing: null };
  yield* handOff(readPartition(draft, "authored"));
  yield* handOff(readPartition(draft, "reviewing"));
}

const readPartition = action(function* readPartition(
  draft: IPullsPage,
  involvement: "authored" | "reviewing",
): OpenGenerator {
  const scope = scopeOf(draft.Preferences);
  const { Data } = yield* open(
    pullRequestListEffect({
      EnvironmentId: draft.EnvironmentId,
      Input: { ...listInput(draft.Preferences, ""), involvement, limit: PULLS_PAGE },
    }),
  );
  if (Data === null || draft.Partitions?.Scope !== scope) return;
  draft.Partitions[involvement === "authored" ? "Authored" : "Reviewing"] = entriesOf(
    draft.EnvironmentId,
    Data,
  );
  yield* handOff(readStats(draft));
});

/** Reads the size of each row that came without one, and with `Again` of every row. */
const readStats = action(
  function* readStats(draft: IPullsPage, options: { Again?: boolean } = {}): OpenGenerator {
    const wanted = pullsLogic().unsizedRows(draft, options.Again === true);
    for (let at = 0; at < wanted.length; at += STATS_MAX) {
      const [failure, stats] = yield* attempt(
        open(
          pullRequestListStatsEffect({
            EnvironmentId: draft.EnvironmentId,
            References: wanted.slice(at, at + STATS_MAX),
          }),
        ),
        ServerError,
      );
      if (failure) return;
      Object.assign(draft.Stats, pullsLogic().sizesOf(draft.EnvironmentId, stats));
    }
  },
  { whileRunning: "restart" },
);

/** Asks about the filters and text as they now stand, keeping the rows on screen meanwhile. */
function* ask(draft: IPullsPage): ActionGenerator {
  const scope = scopeOf(draft.Preferences);
  if (draft.Sent === "" && !isAnswered(draft) && draft.Baseline?.Scope === scope)
    draft.List = plain(draft.Baseline);
  else if (draft.List?.Sent === "") draft.Baseline = plain(draft.List);
  draft.Size = PULLS_PAGE;
  draft.Error = null;
  yield* handOff(readList(draft));
  if (draft.Sent !== "" && draft.Baseline?.Scope !== scope) yield* handOff(readBaseline(draft));
}

/** Asks for the typed text once the typing stops, or at once when it's sent. */
const sendTyped = action(
  function* sendTyped(draft: IPullsPage, wait: number): OpenGenerator {
    if (wait > 0) yield* open(delay(wait));
    const typed = typedText(draft.Preferences);
    if (typed === draft.Sent) return;
    draft.Sent = typed;
    yield* ask(draft);
  },
  { whileRunning: "restart" },
);

/** Null clears a field: a dispatch drops the ones that hold undefined. */
export type IPullsPatch = {
  [Field in keyof PullRequestListPreferences]?: PullRequestListPreferences[Field] | null;
};

export const setPullsPreferences = action(function* setPullsPreferences(
  draft: IPullsPage,
  patch: IPullsPatch,
): ActionGenerator {
  const before = scopeOf(draft.Preferences);
  const typed = typedText(draft.Preferences);
  const next = pullRequestListPreferences(
    plain({ ...draft.Preferences, ...patch }) as PullRequestListPreferences,
  );
  draft.Preferences = next;
  yield* storeListPreferencesEffect({ Preferences: plain(next) });
  if (scopeOf(next) !== before) yield* ask(draft);
  if (typedText(next) !== typed) yield* handOff(sendTyped(draft, TYPING_MS));
});

export const submitPullsSearch = action(function* submitPullsSearch(
  draft: IPullsPage,
): ActionGenerator {
  yield* handOff(sendTyped(draft, 0));
});

/** Reads the rows after the ones it has, or a longer list from a host that can't say where to go on. */
export const loadMorePulls = action(
  function* loadMorePulls(draft: IPullsPage): ActionGenerator {
    if (draft.List === null || !isAnswered(draft)) return;
    const cursors = plain(draft.List.nextCursors);
    if (Object.keys(cursors).length > 0) {
      yield* handOff(readList(draft, cursors));
      return;
    }
    draft.Size = Math.min(draft.Size + PULLS_PAGE, PULLS_MAX);
    yield* handOff(readList(draft));
  },
  { whileRunning: "ignore" },
);

/** Reads everything on screen again, as one list however many pages it came in. */
function* readAgain(draft: IPullsPage): ActionGenerator {
  if (draft.List !== null && isAnswered(draft)) {
    const pages = Math.ceil(pullsLogic().longestRead(draft.List.Entries) / PULLS_PAGE);
    draft.Size = Math.min(Math.max(draft.Size, pages * PULLS_PAGE), PULLS_MAX);
  }
  yield* handOff(readList(draft));
  if (draft.Sent !== "") yield* handOff(readBaseline(draft));
}

export const retryPulls = action(function* retryPulls(draft: IPullsPage): ActionGenerator {
  yield* readAgain(draft);
});

/** Reads the lists and the pull request shown from their hosts, past what the server remembers. */
export const refreshPulls = action(
  function* refreshPulls(draft: IPullsPage): OpenGenerator {
    draft.Refreshing = true;
    // The reads after it say what's wrong with the server, if anything is.
    yield* attempt(
      open(forgetPullRequestsEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    draft.Refreshing = false;
    yield* readAgain(draft);
    if (draft.List !== null) yield* handOff(readStats(draft, { Again: true }));
    const shown = pullOf(draft);
    if (shown !== null) yield* handOff(loadPullRequest(shown));
  },
  { whileRunning: "ignore" },
);

/** Reads who and what the Filters menu can offer from the pull requests of any state. */
export const readFacets = action(
  function* readFacets(draft: IPullsPage): OpenGenerator {
    const { involvement } = draft.Preferences;
    const input = { state: "all", involvement, ...placeOf(draft.Preferences) } as const;
    const key = JSON.stringify(input);
    const { Data } = yield* open(
      pullRequestListEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: { ...input, limit: PULLS_PAGE },
      }),
    );
    if (Data !== null) draft.Facets = { Key: key, Entries: entriesOf(draft.EnvironmentId, Data) };
  },
  { whileRunning: "restart" },
);

const Changes = action(function* Changes(
  draft: IPullsPage,
  message: ResourceDeliveryOf<"PullRequests/Changes">,
): ActionGenerator {
  if (isEnded(message) || message.Read !== "all" || draft.List === null) return;
  yield* readAgain(draft);
});

/** Makes the page as this device left it: its filters, saved views and tabs. */
export function* restoredPulls(environmentId: string): ActionGenerator<IPullsPage> {
  const page = yield* entity<IPullsPage>(getDefaultPullsPage(environmentId));
  page.Preferences = yield* storedListPreferencesEffect();
  page.Sent = typedText(page.Preferences);
  page.Views = yield* storedPullRequestViewsEffect();
  const held = yield* rememberedPanelEffect({ ThreadId: PANEL_ID });
  if (held === null) return page;
  for (const surface of held.Surfaces) {
    if (surface.Kind !== "pullRequest") continue;
    const { Reference, Url, Tab } = surface;
    const panel = getDefaultPullRequestPanel(environmentId, Reference, Url, false, Tab);
    page.Panel.Surfaces.push({
      Kind: "pullRequest",
      Panel: yield* entity<IPullRequestPanel>(panel),
    });
  }
  const front = surfaceOf(page.Panel, held.FrontId) ?? page.Panel.Surfaces[0];
  page.Panel.FrontId = front === undefined ? null : surfaceId(front);
  page.Panel.Open = held.Open && front !== undefined;
  page.Panel.Maximized = held.Maximized;
  page.Panel.Width = held.Width;
  return page;
}

/** Reads the list as the page comes on screen, and again after a restore cut its reads short. */
export const openPulls = action(function* openPulls(draft: IPullsPage): ActionGenerator {
  if (!draft.Shown) {
    draft.Shown = true;
    yield* openResource(draft, "PullRequests/Changes", {
      type: "pullRequestChanges",
      action: Changes,
      params: { EnvironmentId: draft.EnvironmentId, Reference: null },
    });
  }
  yield* followShown(draft);
  if (draft.List === null) yield* ask(draft);
  else yield* readAgain(draft);
});

/** Stops the page's reads, keeping its rows and tabs for the way back. */
export const leavePulls = action(function* leavePulls(draft: IPullsPage): ActionGenerator {
  if (!draft.Shown) return;
  draft.Shown = false;
  yield* closeResource(draft, "PullRequests/Changes");
  yield* followShown(draft);
});

export function pullOf(page: IPullsPage): IPullRequestPanel | null {
  const shown = shownSurface(page.Panel);
  return shown?.Kind === "pullRequest" ? shown.Panel : null;
}

function* followShown(draft: IPullsPage): ActionGenerator {
  const shown = draft.Shown ? pullOf(draft) : null;
  for (const panel of pullRequestsOf(draft.Panel))
    if (panel !== shown) yield* unfollowPullRequest(panel);
  if (shown !== null) yield* followPullRequest(shown);
}

function* storeTabs(draft: IPullsPage): ActionGenerator {
  const { Open, Maximized, Width, FrontId } = draft.Panel;
  const tabs = pullRequestsOf(draft.Panel);
  yield* rememberPanelEffect({
    ThreadId: PANEL_ID,
    Panel:
      tabs.length === 0 && Width === null
        ? null
        : {
            Open,
            Maximized,
            Width,
            FrontId,
            Surfaces: tabs.map(({ Reference, Url, FromList, Tab }) => ({
              Kind: "pullRequest",
              Reference: { ...Reference },
              Url,
              FromList,
              Tab,
            })),
          },
  });
}

function* tabsChanged(draft: IPullsPage): ActionGenerator {
  yield* storeTabs(draft);
  yield* followShown(draft);
  const shown = pullOf(draft);
  yield* publishToNearest(draft, "PullRequests/Shown", {
    Reference: shown === null ? null : { ...shown.Reference },
  });
}

/** Puts a pull request in front, in the tab that has it or a new one, before the page shows. */
export function* placePull(
  draft: IPullsPage,
  reference: IPullRequestReference,
  url: string | null,
): ActionGenerator {
  const key = pullRequestKey(reference);
  const held = pullRequestsOf(draft.Panel).find((tab) => pullRequestKey(tab.Reference) === key);
  const panel =
    held ??
    (yield* entity<IPullRequestPanel>(
      getDefaultPullRequestPanel(draft.EnvironmentId, reference, url, false),
    ));
  openSurface(draft.Panel, { Kind: "pullRequest", Panel: panel });
  yield* storeTabs(draft);
}

export const openPull = action(function* openPull(
  draft: IPullsPage,
  reference: IPullRequestReference,
  url: string | null,
): ActionGenerator {
  yield* placePull(draft, reference, url);
  yield* tabsChanged(draft);
});

export const showPull = action(function* showPull(draft: IPullsPage, id: string): ActionGenerator {
  if (surfaceOf(draft.Panel, id) === null) return;
  bringForward(draft.Panel, id);
  yield* tabsChanged(draft);
});

export const closePulls = action(function* closePulls(
  draft: IPullsPage,
  ids: string[],
): ActionGenerator {
  for (const id of ids) {
    const surface = surfaceOf(draft.Panel, id);
    if (surface?.Kind === "pullRequest") yield* unfollowPullRequest(surface.Panel);
  }
  removeSurfaces(draft.Panel, ids);
  if (!draft.Panel.Open) draft.Panel.Maximized = false;
  yield* tabsChanged(draft);
});

export const movePulls = action(function* movePulls(
  draft: IPullsPage,
  ids: string[],
  targetId: string,
): ActionGenerator {
  const order = movedOrder(draft.Panel.Surfaces.map(surfaceId), ids, targetId);
  if (order === null) return;
  draft.Panel.Surfaces = order.map((id) => surfaceOf(draft.Panel, id)!);
  yield* storeTabs(draft);
});

/** Hides the tabs, or brings back the ones that were open. */
export const togglePulls = action(function* togglePulls(draft: IPullsPage): ActionGenerator {
  if (draft.Panel.Open) hidePanel(draft.Panel);
  else if (draft.Panel.FrontId !== null) draft.Panel.Open = true;
  yield* tabsChanged(draft);
});

export const maximizePulls = action(function* maximizePulls(draft: IPullsPage): ActionGenerator {
  if (draft.Panel.FrontId === null) return;
  draft.Panel.Maximized = !(draft.Panel.Open && draft.Panel.Maximized);
  draft.Panel.Open = true;
  yield* tabsChanged(draft);
});

export const resizePulls = action(function* resizePulls(
  draft: IPullsPage,
  width: number,
): ActionGenerator {
  draft.Panel.Width = width;
  yield* storeTabs(draft);
});

/** The rows as the page shows them, and what it says about them. */
export function* pullsShown(page: IPullsPage): SelectorGenerator<IPullsShown> {
  return yield* pullsLogic().pullsShown(page);
}

/** The row a pull request shown here has in the list, or null. */
export function* listedRow(
  page: IPullsPage,
  key: string,
): SelectorGenerator<EnvironmentPullRequestEntry | null> {
  return (yield* select(pullsShown, page)).Rows.get(key)?.Entry ?? null;
}

named("PullRequests", { Changes });

export default createProvider<IPullsPage>("PullRequestsPage");
