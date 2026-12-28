import type {
  PullRequestDiffStat,
  PullRequestFilterOptions,
  PullRequestFilterOptionsInput,
  PullRequestListInput,
  PullRequestListResult,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { PullRequestListPreferences } from "../stockFiles";
import type { IPullRequestReference } from "./pullRequests";

export type IPullRequestListAnswer =
  | { Data: PullRequestListResult; Error: null }
  /** `Settings` says the Source control settings can put it right. */
  | { Data: null; Error: string; Settings: boolean };

/** A named set of the Pull requests page's search, filters and order. */
export interface ISavedPullRequestView {
  Id: string;
  Name: string;
  Preferences: PullRequestListPreferences;
}

interface IPullRequestListEffect extends Effect {
  $Type: "pullRequestList";
  EnvironmentId: string;
  Input: PullRequestListInput;
}

interface IPullRequestListStatsEffect extends Effect {
  $Type: "pullRequestListStats";
  EnvironmentId: string;
  References: IPullRequestReference[];
}

interface IPullRequestFilterOptionsEffect extends Effect {
  $Type: "pullRequestFilterOptions";
  EnvironmentId: string;
  Input: PullRequestFilterOptionsInput;
}

interface IForgetPullRequestsEffect extends Effect {
  $Type: "forgetPullRequests";
  EnvironmentId: string;
}

interface IStoredListPreferencesEffect extends Effect {
  $Type: "storedListPreferences";
}

interface IStoreListPreferencesEffect extends Effect {
  $Type: "storeListPreferences";
  Preferences: PullRequestListPreferences;
}

interface IStoredPullRequestViewsEffect extends Effect {
  $Type: "storedPullRequestViews";
}

interface IStorePullRequestViewsEffect extends Effect {
  $Type: "storePullRequestViews";
  Views: ISavedPullRequestView[];
}

/** The pull requests of the server's projects. Its answer comes with the list's logic loaded. */
export const pullRequestListEffect = defineEffect<IPullRequestListEffect, IPullRequestListAnswer>(
  "pullRequestList",
);

/** How many lines each pull request changes, which GitHub leaves out of a list. */
export const pullRequestListStatsEffect = defineEffect<
  IPullRequestListStatsEffect,
  readonly PullRequestDiffStat[]
>("pullRequestListStats");

/** The labels or people a filter can name. */
export const pullRequestFilterOptionsEffect = defineEffect<
  IPullRequestFilterOptionsEffect,
  PullRequestFilterOptions
>("pullRequestFilterOptions");

/** Drops what the server remembers of every pull request, so the next reads ask their hosts. */
export const forgetPullRequestsEffect = defineEffect<IForgetPullRequestsEffect, void>(
  "forgetPullRequests",
);

export const storedListPreferencesEffect = defineEffect<
  IStoredListPreferencesEffect,
  PullRequestListPreferences
>("storedListPreferences", { settles: "sync" });

export const storeListPreferencesEffect = defineEffect<IStoreListPreferencesEffect, void>(
  "storeListPreferences",
);

export const storedPullRequestViewsEffect = defineEffect<
  IStoredPullRequestViewsEffect,
  ISavedPullRequestView[]
>("storedPullRequestViews", { settles: "sync" });

/** Says whether this device kept them. */
export const storePullRequestViewsEffect = defineEffect<IStorePullRequestViewsEffect, boolean>(
  "storePullRequestViews",
  { settles: "sync" },
);
