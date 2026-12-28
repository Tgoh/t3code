import { request } from "@t3tools/client-runtime/rpc";
import { SavedViewIdentity } from "@t3tools/client-runtime/saved-views";
import { pullRequestAuthenticationSettingsProvider } from "@t3tools/client-runtime/source-control-clients";
import { ProjectId, WS_METHODS } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { implementation } from "treflex";

import { loadPulls } from "../pullsLoader";
import {
  pullRequestListPreferences,
  PullRequestListPreferencesSchema,
  readPullRequestListPreferences,
  writePullRequestListPreferences,
} from "../stockFiles";
import { inEnvironment, onceConnected } from "./commandsImpl";
import {
  forgetPullRequestsEffect,
  pullRequestFilterOptionsEffect,
  pullRequestListEffect,
  pullRequestListStatsEffect,
  storedListPreferencesEffect,
  storedPullRequestViewsEffect,
  storeListPreferencesEffect,
  storePullRequestViewsEffect,
} from "./pullRequestList";
import { isServerError } from "./serverError";

// Stock's key and shape, in apps/web/src/components/pullRequest/pullRequestSavedViews.ts.
const VIEWS_KEY = "t3.pullRequests.savedViews";
const decodeViews = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({ ...SavedViewIdentity.fields, preferences: PullRequestListPreferencesSchema }),
  ),
);

export const pullRequestListImplementations = [
  implementation(pullRequestListEffect, async (input) => {
    try {
      const [data] = await Promise.all([
        onceConnected(input.EnvironmentId, request(WS_METHODS.pullRequestsList, input.Input)),
        loadPulls(),
      ]);
      return { Data: data, Error: null };
    } catch (error) {
      if (!isServerError(error)) throw error;
      const settings = pullRequestAuthenticationSettingsProvider(error.cause) !== undefined;
      return { Data: null, Error: error.message, Settings: settings };
    }
  }),
  implementation(pullRequestListStatsEffect, async (input) => {
    const { stats } = await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsListStats, {
        refs: input.References.map((reference) => ({
          projectId: ProjectId.make(reference.ProjectId),
          host: reference.Host,
          repository: reference.Repository,
          number: reference.Number,
        })),
      }),
    );
    return stats;
  }),
  implementation(pullRequestFilterOptionsEffect, (input) =>
    inEnvironment(input.EnvironmentId, request(WS_METHODS.pullRequestsFilterOptions, input.Input)),
  ),
  implementation(forgetPullRequestsEffect, (input) =>
    inEnvironment(input.EnvironmentId, request(WS_METHODS.pullRequestsInvalidate, {})),
  ),
  implementation(storedListPreferencesEffect, () => readPullRequestListPreferences()),
  implementation(storeListPreferencesEffect, (input) =>
    writePullRequestListPreferences(input.Preferences),
  ),
  implementation(storedPullRequestViewsEffect, () => {
    try {
      const held = decodeViews(JSON.parse(localStorage.getItem(VIEWS_KEY) ?? "[]"));
      return Option.getOrElse(held, () => []).map(({ id, name, preferences }) => ({
        Id: id,
        Name: name,
        Preferences: pullRequestListPreferences(preferences),
      }));
    } catch {
      return [];
    }
  }),
  implementation(storePullRequestViewsEffect, (input) => {
    const views = input.Views.map(({ Id, Name, Preferences }) => ({
      id: Id,
      name: Name,
      preferences: pullRequestListPreferences(Preferences),
    }));
    try {
      localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
      return true;
    } catch {
      return false;
    }
  }),
];
