import {
  continueIssuePage,
  groupIssues,
  type HeldIssuePage,
  holdIssuePages,
  issueCursorsForHost,
  issueFilterScopes,
} from "@t3tools/client-runtime/issue-list";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, IssueListInput, IssueListResult } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  entity,
  type Entity,
  generateGuid,
  handOff,
  inFlight,
  isEnded,
  named,
  open,
  type OpenGenerator,
  openResource,
  publishToNearest,
  type ResourceDeliveryOf,
} from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import {
  type IIssueScope,
  type ISavedIssueView,
  issueListEffect,
  storedIssuePreferencesEffect,
  storedIssueViewsEffect,
  storeIssuePreferencesEffect,
  storeIssueViewsEffect,
} from "./Infrastructure/issueList";
import type { IIssueReference } from "./Infrastructure/issues";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import { rememberedPanelEffect, rememberPanelEffect } from "./Infrastructure/rightPanelMemory";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import type { IWireProject } from "./Infrastructure/wire";
import { getDefaultIssuePanel, type IIssuePanel, issueKey, loadIssue, showIssue } from "./Issue";
import {
  followPullRequest,
  getDefaultPullRequestPanel,
  type IPullRequestPanel,
  pullRequestKey,
  unfollowPullRequest,
} from "./PullRequest";
import {
  bringForward,
  getDefaultRightPanel,
  hidePanel,
  type IRightPanel,
  issuesOf,
  movedOrder,
  openSurface,
  pullRequestsOf,
  removeSurfaces,
  shownSurface,
  surfaceId,
  surfaceOf,
} from "./RightPanel";
import { issueListPreferences, type IssueListPreferences } from "./stockFiles";

// Follows apps/web/src/components/issue/IssuesPage.tsx, for one environment.

declare module "treflex" {
  interface ResourceRegistry {
    "Issues/Due": { type: "issueListDue" };
  }
  interface MessageRegistry {
    /** Which issue shows beside the page's list, or none. */
    "Issues/Shown": { Reference: IIssueReference | null };
  }
}

/** Stands for a thread's id where the device remembers panels. */
const PANEL_ID = "issues";

const PAGE_SIZE = 50;
const TYPING_MS = 300;

export interface IIssuesPage extends Entity<IIssuesPage> {
  EnvironmentId: string;
  /** On screen. The page keeps its rows and tabs while it isn't. */
  Shown: boolean;
  /** Its filters, order and search text as they stand, typing included. */
  Preferences: IssueListPreferences;
  /** The search text last asked about, which follows the typing. */
  Sent: string;
  /** The newest answer, which can be for an earlier question. */
  List: HeldIssuePage | null;
  /** Why the current question has no newer answer. */
  Error: string | null;
  /** The host whose next rows are on their way. */
  LoadingMore: string | null;
  /** The searches, filters and orders saved under a name on this device. */
  Views: ISavedIssueView[];
  /** The issues, and the pull requests they led to, open beside the list. */
  Panel: IRightPanel;
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The projects of this server that the page leaves out. */
export const hiddenProjects = ({
  EnvironmentId,
  Preferences,
}: Pick<IIssuesPage, "EnvironmentId" | "Preferences">) =>
  (Preferences.hideProjects ?? []).filter(([id]) => id === EnvironmentId).map(([, id]) => id);

function issueListInput(page: IIssuesPage): IssueListInput {
  const { status, who, host, label, assignee, order } = page.Preferences;
  const hidden = hiddenProjects(page);
  return plain({
    state: status,
    involvement: who,
    limit: PAGE_SIZE,
    ...(host ? { host } : {}),
    ...(page.Sent ? { query: page.Sent } : {}),
    ...(label?.length ? { labels: label } : {}),
    ...(assignee ? { assignee } : {}),
    ...(order ? { sort: order } : {}),
    ...(hidden.length > 0 ? { excludeProjectIds: hidden } : {}),
  });
}

const listKey = (page: IIssuesPage) => JSON.stringify(issueListInput(page));

const typedText = ({ Preferences }: Pick<IIssuesPage, "Preferences">) =>
  (Preferences.q ?? "").trim();

/** The rows that answer what the page asks now, or null while they're read. */
export const issueListOf = (page: IIssuesPage): HeldIssuePage | null =>
  page.List?.list === listKey(page) ? page.List : null;

const firstPage = (answer: IssueListResult, key: string): HeldIssuePage => {
  const id = "" as EnvironmentId;
  return holdIssuePages([[id, answer]], new Map(), key).get(id)!;
};

/** Reads the first rows, and as many pages after them as were already here. */
export const readIssues = action(
  function* readIssues(draft: IIssuesPage, refresh: boolean): OpenGenerator {
    const { EnvironmentId } = draft;
    const input = issueListInput(draft);
    const key = listKey(draft);
    const read = (more: Partial<IssueListInput>) =>
      attempt(open(issueListEffect({ EnvironmentId, Input: { ...input, ...more } })), ServerError);
    const [failure, answer] = yield* read(refresh ? { refresh: true } : {});
    if (failure) {
      draft.Error = failure.message;
      return;
    }
    // Follows rereadIssuePage in packages/client-runtime/src/issueList.ts.
    const depth = draft.List?.list === key ? { ...draft.List.depth } : {};
    let next = firstPage(answer, key);
    while (!next.moreFailed) {
      const reached = next.depth;
      const cursors = Object.fromEntries(
        Object.entries(next.nextCursors).filter(
          ([scope]) => (reached[scope] ?? 0) < (depth[scope] ?? 0),
        ),
      );
      if (Object.keys(cursors).length === 0) break;
      const [refused, more] = yield* read({ cursors });
      next = continueIssuePage(next, refused ? { failure: refused.message } : more, cursors);
    }
    draft.List = plain(next);
    draft.Error = null;
  },
  { whileRunning: "restart" },
);

/** Reads the rows after the ones a tracker's host has given. */
export const loadMoreIssues = action(
  function* loadMoreIssues(draft: IIssuesPage, host: string): OpenGenerator {
    const held = issueListOf(draft);
    if (held === null || (yield* inFlight(readIssues, draft))) return;
    const from = plain(held);
    const cursors = issueCursorsForHost(from.nextCursors, host);
    if (Object.keys(cursors).length === 0) return;
    draft.LoadingMore = host;
    const [failure, more] = yield* attempt(
      open(
        issueListEffect({
          EnvironmentId: draft.EnvironmentId,
          Input: { ...issueListInput(draft), cursors },
        }),
      ),
      ServerError,
    );
    draft.LoadingMore = null;
    // A refresh or another question meanwhile has rows of its own, which these don't follow.
    if (yield* inFlight(readIssues, draft)) return;
    if (JSON.stringify(draft.List) !== JSON.stringify(from)) return;
    draft.List = plain(
      continueIssuePage(from, failure ? { failure: failure.message } : more, cursors),
    );
  },
  { whileRunning: "ignore" },
);

/** Asks for the typed text once the typing stops, or at once when it's sent. */
const sendTyped = action(
  function* sendTyped(draft: IIssuesPage, wait: number): OpenGenerator {
    if (wait > 0) yield* open(delay(wait));
    const typed = typedText(draft);
    if (typed === draft.Sent) return;
    draft.Sent = typed;
    draft.Error = null;
    yield* handOff(readIssues(draft, false));
  },
  { whileRunning: "restart" },
);

/** Null clears a field: a dispatch drops the ones that hold undefined. */
export type IIssuesPatch = {
  [Field in keyof IssueListPreferences]?: IssueListPreferences[Field] | null;
};

export const setIssuePreferences = action(function* setIssuePreferences(
  draft: IIssuesPage,
  patch: IIssuesPatch,
): ActionGenerator {
  const before = listKey(draft);
  const typed = typedText(draft);
  draft.Preferences = issueListPreferences(
    plain({ ...draft.Preferences, ...patch }) as IssueListPreferences,
  );
  yield* storeIssuePreferencesEffect({ Preferences: plain(draft.Preferences) });
  if (listKey(draft) !== before) {
    draft.Error = null;
    yield* handOff(readIssues(draft, false));
  }
  if (typedText(draft) !== typed) yield* handOff(sendTyped(draft, TYPING_MS));
});

export const submitIssueSearch = action(function* submitIssueSearch(
  draft: IIssuesPage,
): ActionGenerator {
  yield* handOff(sendTyped(draft, 0));
});

/** Reads the list and the issue shown from their tracker, past what the server remembers. */
export const refreshIssues = action(function* refreshIssues(draft: IIssuesPage): ActionGenerator {
  yield* handOff(readIssues(draft, true));
  const shown = shownIssue(draft);
  if (shown !== null) yield* handOff(loadIssue(shown, true));
});

const Due = action(function* Due(
  draft: IIssuesPage,
  message: ResourceDeliveryOf<"Issues/Due">,
): ActionGenerator {
  if (isEnded(message)) return;
  const shown = shownIssue(draft);
  if (shown !== null) yield* showIssue(shown);
  // Starting over a read that's still running would lose the trackers that have answered it.
  if (!(yield* inFlight(readIssues, draft))) yield* handOff(readIssues(draft, false));
});

/** Makes the page as this device left it: its filters and tabs. */
export function* restoredIssues(environmentId: string): ActionGenerator<IIssuesPage> {
  const preferences = yield* storedIssuePreferencesEffect();
  const page = yield* entity<IIssuesPage>({
    EnvironmentId: environmentId,
    Shown: false,
    Preferences: preferences,
    Sent: typedText({ Preferences: preferences }),
    List: null,
    Error: null,
    LoadingMore: null,
    Views: yield* storedIssueViewsEffect(),
    Panel: getDefaultRightPanel(),
  });
  const held = yield* rememberedPanelEffect({ ThreadId: PANEL_ID });
  if (held === null) return page;
  for (const surface of held.Surfaces) {
    if (surface.Kind === "issue") {
      const { Reference, Url, DisplayKey } = surface;
      const panel = getDefaultIssuePanel(environmentId, Reference, Url, DisplayKey);
      page.Panel.Surfaces.push({ Kind: "issue", Panel: yield* entity<IIssuePanel>(panel) });
    } else if (surface.Kind === "pullRequest") {
      const { Reference, Url, Tab } = surface;
      const panel = getDefaultPullRequestPanel(environmentId, Reference, Url, false, Tab);
      page.Panel.Surfaces.push({
        Kind: "pullRequest",
        Panel: yield* entity<IPullRequestPanel>(panel),
      });
    }
  }
  const front = surfaceOf(page.Panel, held.FrontId) ?? page.Panel.Surfaces[0];
  page.Panel.FrontId = front === undefined ? null : surfaceId(front);
  page.Panel.Open = held.Open && front !== undefined;
  page.Panel.Maximized = held.Maximized;
  page.Panel.Width = held.Width;
  return page;
}

/**
 * Reads the list as the page comes on screen, and again after a restore cut its reads short. A
 * page the address opened waits for the connection, which every read before it fails without.
 */
export const openIssues = action(function* openIssues(
  draft: IIssuesPage,
  connected: boolean,
): ActionGenerator {
  if (!draft.Shown) {
    draft.Shown = true;
    yield* openResource(draft, "Issues/Due", { type: "issueListDue", action: Due, params: {} });
  }
  if (!connected) return;
  draft.LoadingMore = null;
  yield* followShown(draft);
  yield* handOff(readIssues(draft, false));
});

/** Stops the page's reads, keeping its rows and tabs for the way back. */
export const leaveIssues = action(function* leaveIssues(draft: IIssuesPage): ActionGenerator {
  if (!draft.Shown) return;
  draft.Shown = false;
  yield* closeResource(draft, "Issues/Due");
  yield* followShown(draft);
});

/** The issue on screen beside the list. */
export function shownIssue(page: IIssuesPage): IIssuePanel | null {
  const shown = shownSurface(page.Panel);
  return shown?.Kind === "issue" ? shown.Panel : null;
}

function* followShown(draft: IIssuesPage): ActionGenerator {
  const shown = draft.Shown ? shownSurface(draft.Panel) : null;
  for (const panel of pullRequestsOf(draft.Panel))
    if (shown?.Kind !== "pullRequest" || shown.Panel !== panel) yield* unfollowPullRequest(panel);
  if (shown?.Kind === "pullRequest") yield* followPullRequest(shown.Panel);
  else if (shown?.Kind === "issue") yield* showIssue(shown.Panel);
}

const rememberedTabs = ({ Surfaces }: IRightPanel) =>
  Surfaces.flatMap((surface) => {
    if (surface.Kind === "issue") {
      const { Reference, Url, DisplayKey, Detail } = surface.Panel;
      return {
        Kind: "issue" as const,
        Reference: { ...Reference },
        Url,
        DisplayKey: Detail?.displayKey ?? DisplayKey,
      };
    }
    if (surface.Kind !== "pullRequest") return [];
    const { Reference, Url, FromList, Tab } = surface.Panel;
    return { Kind: "pullRequest" as const, Reference: { ...Reference }, Url, FromList, Tab };
  });

function* storeTabs(draft: IIssuesPage): ActionGenerator {
  const { Open, Maximized, Width, FrontId } = draft.Panel;
  const tabs = rememberedTabs(draft.Panel);
  yield* rememberPanelEffect({
    ThreadId: PANEL_ID,
    Panel:
      tabs.length === 0 && Width === null
        ? null
        : { Open, Maximized, Width, FrontId, Surfaces: tabs },
  });
}

function* tabsChanged(draft: IIssuesPage): ActionGenerator {
  yield* storeTabs(draft);
  yield* followShown(draft);
  const shown = shownIssue(draft);
  yield* publishToNearest(draft, "Issues/Shown", {
    Reference: shown === null ? null : { ...shown.Reference },
  });
}

/** Puts an issue in front, in the tab that has it or a new one, before the page shows. */
export function* placeIssue(
  draft: IIssuesPage,
  reference: IIssueReference,
  url: string | null,
  displayKey: string,
): ActionGenerator {
  const key = issueKey(reference);
  const panel =
    issuesOf(draft.Panel).find((tab) => issueKey(tab.Reference) === key) ??
    (yield* entity<IIssuePanel>(
      getDefaultIssuePanel(draft.EnvironmentId, reference, url, displayKey),
    ));
  openSurface(draft.Panel, { Kind: "issue", Panel: panel });
  yield* storeTabs(draft);
}

export const openPageIssue = action(function* openPageIssue(
  draft: IIssuesPage,
  reference: IIssueReference,
  url: string | null,
  displayKey: string,
): ActionGenerator {
  yield* placeIssue(draft, reference, url, displayKey);
  yield* tabsChanged(draft);
});

/** Shows a pull request an issue names, in the tab that has it or a new one. */
export const openPagePullRequest = action(function* openPagePullRequest(
  draft: IIssuesPage,
  reference: IPullRequestReference,
  url: string | null,
): ActionGenerator {
  const key = pullRequestKey(reference);
  const panel =
    pullRequestsOf(draft.Panel).find((tab) => pullRequestKey(tab.Reference) === key) ??
    (yield* entity<IPullRequestPanel>(
      getDefaultPullRequestPanel(draft.EnvironmentId, reference, url, false),
    ));
  openSurface(draft.Panel, { Kind: "pullRequest", Panel: panel });
  yield* tabsChanged(draft);
});

export const showIssueTab = action(function* showIssueTab(
  draft: IIssuesPage,
  id: string,
): ActionGenerator {
  if (surfaceOf(draft.Panel, id) === null) return;
  bringForward(draft.Panel, id);
  yield* tabsChanged(draft);
});

export const closeIssueTabs = action(function* closeIssueTabs(
  draft: IIssuesPage,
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

export const moveIssueTabs = action(function* moveIssueTabs(
  draft: IIssuesPage,
  ids: string[],
  targetId: string,
): ActionGenerator {
  const order = movedOrder(draft.Panel.Surfaces.map(surfaceId), ids, targetId);
  if (order === null) return;
  draft.Panel.Surfaces = order.map((id) => surfaceOf(draft.Panel, id)!);
  yield* storeTabs(draft);
});

/** Hides the tabs, or brings back the ones that were open. */
export const toggleIssuesPanel = action(function* toggleIssuesPanel(
  draft: IIssuesPage,
): ActionGenerator {
  if (draft.Panel.Open) hidePanel(draft.Panel);
  else if (draft.Panel.FrontId !== null) draft.Panel.Open = true;
  yield* tabsChanged(draft);
});

export const maximizeIssuesPanel = action(function* maximizeIssuesPanel(
  draft: IIssuesPage,
): ActionGenerator {
  if (draft.Panel.FrontId === null) return;
  draft.Panel.Maximized = !(draft.Panel.Open && draft.Panel.Maximized);
  draft.Panel.Open = true;
  yield* tabsChanged(draft);
});

export const resizeIssuesPanel = action(function* resizeIssuesPanel(
  draft: IIssuesPage,
  width: number,
): ActionGenerator {
  draft.Panel.Width = width;
  yield* storeTabs(draft);
});

function* storeViews(draft: IIssuesPage, views: ISavedIssueView[]): ActionGenerator<boolean> {
  if (yield* storeIssueViewsEffect({ Views: plain(views) })) {
    draft.Views = views;
    return true;
  }
  yield* toast({
    Kind: "error",
    Title: "Could not save issue views",
    Description:
      "Local storage is unavailable or full. Try again after freeing space or allowing storage.",
  });
  return false;
}

/** Saves the page's search, filters and order under a name, and hands back the view's id. */
export const saveIssueView = action(function* saveIssueView(
  draft: IIssuesPage,
  name: string,
): ActionGenerator<string | null> {
  const Id = yield* generateGuid();
  const Preferences = issueListPreferences(plain(draft.Preferences));
  const views = [...plain(draft.Views), { Id, Name: name.trim(), Preferences }];
  return (yield* storeViews(draft, views)) ? Id : null;
});

/** Renames a view, or with no name gives it the page's search, filters and order as they stand. */
export const changeIssueView = action(function* changeIssueView(
  draft: IIssuesPage,
  id: string,
  name: string | null,
): ActionGenerator<boolean> {
  const change =
    name === null
      ? { Preferences: issueListPreferences(plain(draft.Preferences)) }
      : { Name: name.trim() };
  return yield* storeViews(
    draft,
    plain(draft.Views).map((view) => (view.Id === id ? { ...view, ...change } : view)),
  );
});

export const deleteIssueView = action(function* deleteIssueView(
  draft: IIssuesPage,
  id: string,
): ActionGenerator<boolean> {
  return yield* storeViews(
    draft,
    plain(draft.Views).filter((view) => view.Id !== id),
  );
});

/** What was read, for the chosen host and without the hidden projects. */
function chosenIssues(page: IIssuesPage): ReadonlyMap<EnvironmentId, HeldIssuePage> {
  const list = issueListOf(page);
  if (list === null) return new Map();
  const host = page.Preferences.host?.toLowerCase();
  const hidden = new Set<string>(hiddenProjects(page));
  // The server names every tracker, so the menu can switch between them, and one older than
  // `excludeProjectIds` still answers for hidden projects.
  const shown: HeldIssuePage = {
    ...list,
    entries: list.entries.filter((entry) => !hidden.has(entry.projectId)),
    errors: list.errors.filter((error) => !hidden.has(error.projectId)),
    answer: {
      ...list.answer,
      trackers: list.answer.trackers.filter(
        (tracker) => host === undefined || tracker.host.toLowerCase() === host,
      ),
    },
  };
  return new Map([[page.EnvironmentId as EnvironmentId, shown]]);
}

const inEnvironment = (projects: ReadonlyArray<IWireProject>, environmentId: string) =>
  projects.map((project) => ({ ...project, environmentId })) as unknown as EnvironmentProject[];

/** The rows under the tracker they're from, with what each tracker says of itself. */
export const issueGroups = (page: IIssuesPage, projects: ReadonlyArray<IWireProject>) =>
  groupIssues(
    chosenIssues(page),
    page.Sent,
    inEnvironment(projects, page.EnvironmentId),
    page.Preferences.order ?? "updated",
  );

/** The scopes whose labels and people the filters can offer. */
export function issueScopes(
  page: IIssuesPage,
  projects: ReadonlyArray<IWireProject>,
): IIssueScope[] {
  const hidden = new Set<string>(hiddenProjects(page));
  const visible = projects.filter((project) => !hidden.has(project.id));
  return issueFilterScopes(chosenIssues(page), inEnvironment(visible, page.EnvironmentId)).map(
    ({ input }) => ({
      ProjectId: input.projectId,
      Tracker: input.tracker,
      Host: input.host,
      Scope: input.scope,
    }),
  );
}

named("Issues", { Due });

export default createProvider<IIssuesPage>("IssuesPage");
