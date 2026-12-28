import { resolvePullRequestDetailChecks } from "@t3tools/client-runtime/pull-request-checks";
import type {
  PullRequestAction,
  PullRequestActivity,
  PullRequestDetail,
  PullRequestMergeMethod,
  PullRequestReviewVerdict,
  PullRequestStack,
} from "@t3tools/contracts";
import { parsePullRequestAnchor } from "@t3tools/shared/pullRequestAnchor";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  type Entity,
  getData,
  handOff,
  inFlight,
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

import { clockNowEffect } from "./Infrastructure/preferences";
import {
  emptyPullRequestDraft,
  type IPullRequestDraft,
  storedPullRequestDraftEffect,
} from "./Infrastructure/pullRequestDrafts";
import {
  forgetPullRequestEffect,
  type IPullRequestReference,
  pullRequestActivityEffect,
  pullRequestChecksEffect,
  pullRequestDetailEffect,
  pullRequestStackEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { listBranchesEffect } from "./Infrastructure/sourceControlEffects";
import {
  followArtifacts,
  type IPullRequestArtifacts,
  refreshArtifacts,
} from "./PullRequestArtifacts";
import {
  followActivity,
  followCode,
  followCodeLink,
  type IPullRequestCode,
  leaveCode,
  openThreadIds,
  refreshCode,
} from "./PullRequestCode";
import { linkedComment } from "./pullRequestConversation";
import { type IActing, type IReacting, unsettledReactions } from "./pullRequestRules";

declare module "treflex" {
  interface ResourceRegistry {
    "PullRequest/Changes": { type: "pullRequestChanges" };
  }
  interface MessageRegistry {
    /** A pull request on screen, whose review guide its panels share. */
    "Guide/Follow": IGuideFollow;
  }
}

export interface IGuideFollow {
  Reference: IPullRequestReference;
  Title: string;
  /** The commit its diff is shown at. */
  Head: string;
  /** Its Guide tab is in front. */
  Front: boolean;
  /** Its Guide tab just came on screen. */
  Arrived: boolean;
  /** The guide is to be read again. */
  Read: boolean;
}

export type IPullRequestTab = "summary" | "guide" | "timeline" | "code" | "artifacts";
export type IActivityOrder = "newest" | "oldest";
export type IStackAction = Extract<
  PullRequestAction,
  "merge" | "enable-auto-merge" | "disable-auto-merge" | "update-branch"
>;

export const COMMENT_PAGE = 10;

/** How the tab is set out, which the person's own clicks change. */
export interface IPullRequestView {
  Tab: IPullRequestTab;
  /** Sections and conversations opened or folded by hand, by name. */
  Opened: Record<string, boolean>;
  CommentOrder: IActivityOrder;
  TimelineOrder: IActivityOrder;
  /** How many conversations the Summary shows. */
  Shown: number;
}

/** A pull request in a right panel tab. */
export interface IPullRequestPanel extends Entity<IPullRequestPanel>, IPullRequestView {
  EnvironmentId: string;
  Reference: IPullRequestReference;
  Url: string | null;
  /** Opened from the thread's linked pull requests, which it leads back to. */
  FromList: boolean;
  Detail: PullRequestDetail | null;
  /** The host has no such pull request, or hides it from this account. */
  Missing: boolean;
  Error?: string;
  /** The checks shown couldn't be read again. */
  ChecksError?: string;
  Activity: PullRequestActivity | null;
  ActivityError?: string;
  ActivityReadAt: number;
  /** Null until their tab has been in front. */
  Artifacts: IPullRequestArtifacts | null;
  /** The changes, and what's done with them; null until their tab has been in front. */
  Code: IPullRequestCode | null;
  Following: boolean;
  /** Reads again once it's on screen. */
  Stale: boolean;
  /**
   * The head commit first shown, which merges and reviews stay pinned to until the person loads
   * the newer ones. Null until a read lands, or when the host doesn't say.
   */
  SeenHead: string | null;
  /** The action the host hasn't answered yet. */
  Acting: IActing | null;
  Approving: boolean;
  /** Approved from here, until the next read of the conversation can say so. */
  Approved: boolean;
  /** The merge method picked in this tab. */
  MergeMethod: PullRequestMergeMethod | null;
  /** Whether maintainers may push to the branch, as changed here, until the host's next answer. */
  MaintainerEdits: { Value: boolean; Saving: boolean } | null;
  Stack: PullRequestStack | null;
  /** A lone merge waits for `read`, since a stack may own it. */
  StackRead: "pending" | "read" | "failed";
  /** What the host is doing to the whole stack, until it answers. */
  StackActing: IStackAction | null;
  /** Which control is having the pull request checked out for a new thread, until that's done. */
  Handoff: string | null;
  /** The repository's default branch, as its checkout names it. */
  DefaultBranch: string | null;
  Written: IPullRequestDraft;
  /** Which form the composer is open on. */
  Composer: "comment" | "review" | null;
  Verdict: PullRequestReviewVerdict;
  /** The comment being sent, by what happens to the pull request after it. */
  Posting: "comment" | "close" | "reopen" | null;
  Reviewing: boolean;
  /** Text being changed: `title`, `description`, or a comment by `commentEdit`. */
  Edits: Record<string, IPullRequestEdit>;
  /** The title the host is being given, shown until it answers. */
  NewTitle: string | null;
  /** The description the host is being given, and how many saves of it are still running. */
  NewBody: { Text: string; Saves: number } | null;
  /** The labels being put on or taken off, by name, shown until the host answers. */
  NewLabels: Record<string, { Color: string | null; Applied: boolean }>;
  /** The conversations being resolved or reopened. */
  Resolving: Record<string, true>;
  /** Reactions given or taken back here, by comment, until the host's list says the same. */
  Reacting: IReacting;
  LastReaction: number;
  Place: IPullRequestPlace | null;
}

/** The place in a pull request that the last link followed to it names. */
export interface IPullRequestPlace {
  Url: string;
  /** Changes when a link asks for the same place again. */
  Id: number;
  /** The host was asked again for a comment the server had no record of. */
  Asked: boolean;
}

export interface IPullRequestEdit {
  Text: string;
  Saving: boolean;
}

export const getDefaultPullRequestPanel = (
  environmentId: string,
  reference: IPullRequestReference,
  url: string | null,
  fromList: boolean,
  tab: IPullRequestTab = "summary",
): Omit<IPullRequestPanel, "$Id"> => ({
  EnvironmentId: environmentId,
  Reference: { ...reference },
  Url: url,
  FromList: fromList,
  Tab: tab,
  Opened: {},
  CommentOrder: "newest",
  TimelineOrder: "newest",
  Shown: COMMENT_PAGE,
  Detail: null,
  Missing: false,
  Activity: null,
  ActivityReadAt: 0,
  Artifacts: null,
  Code: null,
  Following: false,
  Stale: true,
  SeenHead: null,
  Acting: null,
  Approving: false,
  Approved: false,
  MergeMethod: null,
  MaintainerEdits: null,
  Stack: null,
  StackRead: "pending",
  StackActing: null,
  Handoff: null,
  DefaultBranch: null,
  Written: emptyPullRequestDraft(),
  Composer: null,
  Verdict: "comment",
  Posting: null,
  Reviewing: false,
  Edits: {},
  NewTitle: null,
  NewBody: null,
  NewLabels: {},
  Resolving: {},
  Reacting: {},
  LastReaction: 0,
  Place: null,
});

// Follows pullRequestSurfaceId in apps/web/src/rightPanelStore.ts.
export const pullRequestKey = ({ ProjectId, Host, Repository, Number }: IPullRequestReference) =>
  `${ProjectId}:${Host.toLowerCase()}/${Repository.toLowerCase()}#${Number}`;

export const pullRequestTarget = ({ EnvironmentId, Reference }: IPullRequestPanel) => ({
  EnvironmentId,
  Reference: { ...Reference },
});

const ACTIVITY_STALE_MS = 60_000;

export const loadPullRequest = action(
  function* loadPullRequest(draft: IPullRequestPanel): OpenGenerator {
    if (draft.Activity === null) yield* handOff(loadActivity(draft));
    const [failure, detail] = yield* attempt(
      open(pullRequestDetailEffect(pullRequestTarget(draft))),
      ServerError,
    );
    if (failure) {
      draft.Error = failure.message;
      return;
    }
    delete draft.Error;
    delete draft.ChecksError;
    draft.Missing = detail === null;
    const lastUpdatedAt = draft.Detail?.updatedAt;
    draft.Detail = detail;
    if (draft.MaintainerEdits?.Saving === false) draft.MaintainerEdits = null;
    if (detail === null) return;
    draft.SeenHead ??= detail.headSha ?? null;
    yield* followArtifacts(draft);
    yield* followCode(draft);
    yield* followPanelGuide(draft, { Arrived: lastUpdatedAt === undefined, Read: true });
    if (yield* select(readsStacks, draft)) yield* handOff(loadStack(draft));
    if (draft.DefaultBranch === null) yield* handOff(loadDefaultBranch(draft));
    if (lastUpdatedAt === undefined) return;
    const aged = (yield* clockNowEffect()) - draft.ActivityReadAt >= ACTIVITY_STALE_MS;
    if (lastUpdatedAt !== detail.updatedAt || aged) yield* handOff(loadActivity(draft));
  },
  { whileRunning: "restart" },
);

function* reviewGuidesOn(draft: IPullRequestPanel): SelectorGenerator<boolean> {
  return (yield* getData(draft, "Replica"))?.Config?.settings?.reviewGuidesEnabled === true;
}

export function* followPanelGuide(
  draft: IPullRequestPanel,
  { Arrived, Read }: { Arrived: boolean; Read: boolean },
): ActionGenerator {
  const { Detail, Tab } = draft;
  if (Detail === null || !(yield* select(reviewGuidesOn, draft))) return;
  yield* publishToNearest(draft, "Guide/Follow", {
    Reference: { ...draft.Reference },
    Title: Detail.title,
    Head: draft.SeenHead ?? Detail.headSha ?? Detail.updatedAt,
    Front: Tab === "guide",
    Arrived: Arrived && Tab === "guide",
    Read,
  });
}

// Follows pullRequestStackReference in PullRequestDetailPanel.tsx.
function* readsStacks(draft: IPullRequestPanel): SelectorGenerator<boolean> {
  if (draft.Detail?.capabilities.stacks !== true) return false;
  const config = (yield* getData(draft, "Replica"))?.Config;
  return config?.environment?.capabilities.threadPullRequests === true;
}

// Follows isStackedPullRequestBase in pullRequestDetail.logic.ts.
const loadDefaultBranch = action(
  function* loadDefaultBranch(draft: IPullRequestPanel): OpenGenerator {
    if (draft.Detail === null) return;
    const [failure, page] = yield* attempt(
      open(
        listBranchesEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Detail.workspaceRoot,
          Query: "",
        }),
      ),
      ServerError,
    );
    const branch = failure ? undefined : page.Refs.find((ref) => ref.IsDefault);
    if (branch === undefined) return;
    draft.DefaultBranch = branch.IsRemote ? branch.Name.replace(/^[^/]+\//u, "") : branch.Name;
  },
  { whileRunning: "ignore" },
);

export const loadStack = action(
  function* loadStack(draft: IPullRequestPanel): OpenGenerator {
    draft.StackRead = "pending";
    const [failure, stack] = yield* attempt(
      open(pullRequestStackEffect(pullRequestTarget(draft))),
      ServerError,
    );
    draft.StackRead = failure ? "failed" : "read";
    if (!failure) draft.Stack = stack;
  },
  { whileRunning: "restart" },
);

export const loadActivity = action(
  function* loadActivity(draft: IPullRequestPanel): OpenGenerator {
    for (let asked = false; ; asked = true) {
      const [failure, activity] = yield* attempt(
        open(pullRequestActivityEffect(pullRequestTarget(draft))),
        ServerError,
      );
      const wasOpen = openThreadIds(draft.Activity);
      if (failure) draft.ActivityError = failure.message;
      else {
        delete draft.ActivityError;
        draft.Activity = activity;
        draft.Approved = false;
        const loaded = Object.values(draft.Code?.Loaded ?? {}).flatMap(({ Comments }) => Comments);
        draft.Reacting = unsettledReactions(draft.Reacting, activity, loaded);
        draft.ActivityReadAt = yield* clockNowEffect();
      }
      yield* followActivity(draft, wasOpen);
      if (!lacksPlace(draft)) return;
      if (!failure && !asked) {
        // What the server remembers can be older than the comment a link names.
        const [refusal] = yield* attempt(
          open(forgetPullRequestEffect(pullRequestTarget(draft))),
          ServerError,
        );
        if (!refusal) continue;
      }
      if (draft.Place !== null) draft.Place.Asked = true;
      return;
    }
  },
  { whileRunning: "restart" },
);

const lacksPlace = ({ Place, Activity }: IPullRequestPanel): boolean =>
  Place !== null &&
  !Place.Asked &&
  parsePullRequestAnchor(Place.Url)?.kind === "timeline" &&
  (Activity === null || linkedComment(Place.Url, Activity) === null);

// Follows linkedTab in apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx.
/**
 * Shows the tab that holds the place a link names, which that tab then scrolls to. A link to the
 * pull request itself leaves the tab as it was.
 */
export function* goToPlace(draft: IPullRequestPanel, url: string): ActionGenerator {
  const kind = parsePullRequestAnchor(url)?.kind;
  if (kind === undefined) return;
  if (kind === "diff" || kind === "code") {
    yield* followCodeLink(draft, url);
    return;
  }
  draft.Tab = kind === "timeline" || kind === "commits" ? "timeline" : "summary";
  if (kind === "commits") return;
  draft.Place = { Url: url, Id: (draft.Place?.Id ?? 0) + 1, Asked: false };
  if (kind === "checks") draft.Opened.checks = true;
  if (kind === "summary") draft.Opened.description = true;
  if (draft.Activity !== null && lacksPlace(draft)) yield* handOff(loadActivity(draft));
}

const loadChecks = action(
  function* loadChecks(draft: IPullRequestPanel): OpenGenerator {
    const [failure, checks] = yield* attempt(
      open(pullRequestChecksEffect(pullRequestTarget(draft))),
      ServerError,
    );
    if (failure) {
      draft.ChecksError = failure.message;
      return;
    }
    delete draft.ChecksError;
    const next = resolvePullRequestDetailChecks(draft.Detail, checks, true);
    if (next !== draft.Detail) draft.Detail = next;
  },
  { whileRunning: "restart" },
);

/** Reads the pull request from its host, past what the server remembers. */
export const refreshPullRequest = action(function* refreshPullRequest(
  draft: IPullRequestPanel,
): OpenGenerator {
  // The reads after it say what's wrong with the server, if anything is.
  yield* attempt(open(forgetPullRequestEffect(pullRequestTarget(draft))), ServerError);
  yield* refreshArtifacts(draft);
  yield* refreshCode(draft);
  yield* handOff(loadActivity(draft));
  yield* handOff(loadPullRequest(draft));
});

export const setPullRequestView = action(function* setPullRequestView(
  draft: IPullRequestPanel,
  view: Partial<Omit<IPullRequestView, "Opened">>,
): ActionGenerator {
  const before = draft.Tab;
  Object.assign(draft, view);
  yield* followArtifacts(draft);
  yield* followCode(draft);
  if (draft.Tab === "guide" && before !== "guide")
    yield* followPanelGuide(draft, { Arrived: true, Read: false });
});

export const setSectionOpen = action(function* setSectionOpen(
  draft: IPullRequestPanel,
  name: string,
  opened: boolean,
): ActionGenerator {
  draft.Opened[name] = opened;
});

const Changes = action(function* Changes(
  draft: IPullRequestPanel,
  message: ResourceDeliveryOf<"PullRequest/Changes">,
): ActionGenerator {
  if (isEnded(message)) return;
  if (message.Read === "all") {
    yield* handOff(loadPullRequest(draft));
    return;
  }
  if (draft.Detail?.state !== "open" || (yield* inFlight(loadPullRequest, draft))) return;
  if (yield* select(readsChecks, draft)) yield* handOff(loadChecks(draft));
});

function* readsChecks(draft: IPullRequestPanel): SelectorGenerator<boolean> {
  const config = (yield* getData(draft, "Replica"))?.Config;
  return config?.environment?.capabilities.pullRequestChecks === true;
}

/** Reads a pull request that came on screen, and follows its changes. */
export function* followPullRequest(draft: IPullRequestPanel): ActionGenerator {
  if (!draft.Following) {
    draft.Following = true;
    // Another thread's tab, or another window, may have written on it since.
    draft.Written =
      (yield* storedPullRequestDraftEffect({ Key: pullRequestKey(draft.Reference) })) ??
      emptyPullRequestDraft();
    yield* openResource(draft, "PullRequest/Changes", {
      type: "pullRequestChanges",
      action: Changes,
      params: pullRequestTarget(draft),
    });
    yield* followPanelGuide(draft, { Arrived: true, Read: false });
  }
  if (!draft.Stale) return;
  draft.Stale = false;
  yield* handOff(loadPullRequest(draft));
}

/** Stops following one that's off screen, whose next showing reads it again. */
export function* unfollowPullRequest(draft: IPullRequestPanel): ActionGenerator {
  if (!draft.Following) return;
  yield* leaveCode(draft);
  yield* closeResource(draft, "PullRequest/Changes");
  draft.Following = false;
  draft.Stale = true;
  draft.SeenHead = null;
  draft.Composer = null;
}

named("PullRequest", { Changes });
