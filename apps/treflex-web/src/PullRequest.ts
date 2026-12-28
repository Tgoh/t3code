import { resolvePullRequestDetailChecks } from "@t3tools/client-runtime/pull-request-checks";
import type { PullRequestActivity, PullRequestDetail } from "@t3tools/contracts";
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
  type ResourceDeliveryOf,
} from "treflex";

import { clockNowEffect } from "./Infrastructure/preferences";
import {
  forgetPullRequestEffect,
  type IPullRequestReference,
  pullRequestActivityEffect,
  pullRequestChecksEffect,
  pullRequestDetailEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { linkedComment } from "./pullRequestConversation";

declare module "treflex" {
  interface ResourceRegistry {
    "PullRequest/Changes": { type: "pullRequestChanges" };
  }
}

export type IPullRequestTab = "summary" | "timeline";
export type IActivityOrder = "newest" | "oldest";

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
  Following: boolean;
  /** Reads again once it's on screen. */
  Stale: boolean;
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
  Following: false,
  Stale: true,
  Place: null,
});

// Follows pullRequestSurfaceId in apps/web/src/rightPanelStore.ts.
export const pullRequestKey = ({ ProjectId, Host, Repository, Number }: IPullRequestReference) =>
  `${ProjectId}:${Host.toLowerCase()}/${Repository.toLowerCase()}#${Number}`;

const target = ({ EnvironmentId, Reference }: IPullRequestPanel) => ({
  EnvironmentId,
  Reference: { ...Reference },
});

const ACTIVITY_STALE_MS = 60_000;

export const loadPullRequest = action(
  function* loadPullRequest(draft: IPullRequestPanel): OpenGenerator {
    if (draft.Activity === null) yield* handOff(loadActivity(draft));
    const [failure, detail] = yield* attempt(
      open(pullRequestDetailEffect(target(draft))),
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
    if (detail === null || lastUpdatedAt === undefined) return;
    const aged = (yield* clockNowEffect()) - draft.ActivityReadAt >= ACTIVITY_STALE_MS;
    if (lastUpdatedAt !== detail.updatedAt || aged) yield* handOff(loadActivity(draft));
  },
  { whileRunning: "restart" },
);

const loadActivity = action(
  function* loadActivity(draft: IPullRequestPanel): OpenGenerator {
    for (let asked = false; ; asked = true) {
      const [failure, activity] = yield* attempt(
        open(pullRequestActivityEffect(target(draft))),
        ServerError,
      );
      if (failure) draft.ActivityError = failure.message;
      else {
        delete draft.ActivityError;
        draft.Activity = activity;
        draft.ActivityReadAt = yield* clockNowEffect();
      }
      if (!lacksPlace(draft)) return;
      if (!failure && !asked) {
        // What the server remembers can be older than the comment a link names.
        const [refusal] = yield* attempt(open(forgetPullRequestEffect(target(draft))), ServerError);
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
/** Shows the tab that holds the place a link names, which that tab then scrolls to. */
export function* goToPlace(draft: IPullRequestPanel, url: string): ActionGenerator {
  const kind = parsePullRequestAnchor(url)?.kind;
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
      open(pullRequestChecksEffect(target(draft))),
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
  yield* attempt(open(forgetPullRequestEffect(target(draft))), ServerError);
  yield* handOff(loadActivity(draft));
  yield* open(loadPullRequest(draft));
});

export const setPullRequestView = action(function* setPullRequestView(
  draft: IPullRequestPanel,
  view: Partial<Omit<IPullRequestView, "Opened">>,
): ActionGenerator {
  Object.assign(draft, view);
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
  const config = (yield* getData(draft, "Replica"))?.Config;
  if (draft.Detail?.state !== "open" || (yield* inFlight(loadPullRequest, draft))) return;
  if (config?.environment?.capabilities.pullRequestChecks === true)
    yield* handOff(loadChecks(draft));
});

/** Reads a pull request that came on screen, and follows its changes. */
export function* followPullRequest(draft: IPullRequestPanel): ActionGenerator {
  if (!draft.Following) {
    draft.Following = true;
    yield* openResource(draft, "PullRequest/Changes", {
      type: "pullRequestChanges",
      action: Changes,
      params: target(draft),
    });
  }
  if (!draft.Stale) return;
  draft.Stale = false;
  yield* handOff(loadPullRequest(draft));
}

/** Stops following one that's off screen, whose next showing reads it again. */
export function* unfollowPullRequest(draft: IPullRequestPanel): ActionGenerator {
  if (!draft.Following) return;
  yield* closeResource(draft, "PullRequest/Changes");
  draft.Following = false;
  draft.Stale = true;
}

named("PullRequest", { Changes });
