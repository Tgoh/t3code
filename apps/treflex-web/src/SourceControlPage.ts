import {
  boundIssueTrackerScopes,
  issueTrackerBindInput,
  issueTrackerBindingFor,
  issueTrackerBindings,
} from "@t3tools/client-runtime/state/issue-trackers";
import type { IssueTrackerConnection, IssueTrackerConnectionList } from "@t3tools/contracts";
import { ProjectId } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  handOff,
  inFlight,
  isEnded,
  named,
  open,
  type OpenGenerator,
  openResource,
  type ResourceDeliveryOf,
} from "treflex";
import { createProvider } from "treflex-solid";

import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";
import {
  bindTrackerEffect,
  cancelSignInEffect,
  connectTrackerEffect,
  type ISignInPrompt,
  type ITrackerCredential,
  type IWireTracker,
  type IWireTrackerBinding,
  type IWireTrackerList,
  listTrackersEffect,
  scanSourceControlEffect,
  startSignInEffect,
  waitForSignInEffect,
} from "./Infrastructure/sourceControlSettings";
import { toastFailure } from "./Infrastructure/toasts";
import type { IDiscovery } from "./sourceControlDiscovery";

declare module "treflex" {
  interface ResourceRegistry {
    "SourceControl/Return": { type: "windowReturn" };
  }
}

export interface ISignIn {
  Provider: string;
  Host: string;
  /** The code to enter on the host; null until the server has one. */
  Prompt: ISignInPrompt | null;
  /** Why the last try ended without a sign-in. */
  Failed: string | null;
}

/** The Source control page's reads, which `showView` makes as the page opens and removes as it closes. */
export interface ISourceControlPage extends Entity<ISourceControlPage> {
  EnvironmentId: string;
  Discovery: IDiscovery | null;
  /** Why the last scan failed, or null. */
  DiscoveryError: string | null;
  ScannedAt: number;
  Trackers: IWireTrackerList | null;
  TrackersError: string | null;
  SignIn: ISignIn | null;
}

export function getDefaultSourceControlPage(
  environmentId: string,
): Omit<ISourceControlPage, "$Id"> {
  return {
    EnvironmentId: environmentId,
    Discovery: null,
    DiscoveryError: null,
    ScannedAt: 0,
    Trackers: null,
    TrackersError: null,
    SignIn: null,
  };
}

export const openSourceControl = action(function* openSourceControl(
  draft: ISourceControlPage,
): ActionGenerator {
  yield* openResource(draft, "SourceControl/Return", {
    type: "windowReturn",
    params: {},
    action: Return,
  });
  yield* handOff(scanSourceControl(draft));
  yield* handOff(loadTrackers(draft));
});

export const scanSourceControl = action(
  function* scanSourceControl(draft: ISourceControlPage): OpenGenerator {
    const [failure, found] = yield* attempt(
      open(scanSourceControlEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (!failure) draft.Discovery = found;
    draft.DiscoveryError = failure ? failure.message : null;
    draft.ScannedAt = yield* clockNowEffect();
  },
  { whileRunning: "restart" },
);

// Follows LIVE_REFRESH_MIN_INTERVAL_MS in apps/web/src/hooks/useLiveRefresh.ts.
const RESCAN_AFTER_MS = 10_000;

/** Signing in with a tool on the server tells this client nothing, so coming back scans again. */
export const Return = action(function* runReturn(
  draft: ISourceControlPage,
  message: ResourceDeliveryOf<"SourceControl/Return">,
): ActionGenerator {
  if (isEnded(message) || (yield* inFlight(scanSourceControl, draft))) return;
  if ((yield* clockNowEffect()) - draft.ScannedAt < RESCAN_AFTER_MS) return;
  yield* handOff(scanSourceControl(draft));
});

export const loadTrackers = action(
  function* loadTrackers(draft: ISourceControlPage): OpenGenerator {
    const [failure, trackers] = yield* attempt(
      open(listTrackersEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (!failure) draft.Trackers = trackers;
    draft.TrackersError = failure ? failure.message : null;
  },
  { whileRunning: "restart" },
);

/** Saves or removes a tracker's credential, returning why the tracker or server refused it. */
export const connectTracker = action(
  function* connectTracker(
    draft: ISourceControlPage,
    credential: ITrackerCredential,
  ): OpenGenerator<string | null> {
    const refusal = yield* open(
      connectTrackerEffect({ EnvironmentId: draft.EnvironmentId, Credential: credential }),
    );
    if (refusal === null) yield* handOff(loadTrackers(draft));
    return refusal;
  },
  { redactArgs: true },
);

const asTracker = (tracker: IWireTracker) => tracker as unknown as IssueTrackerConnection;

export const boundScopes = (
  list: IWireTrackerList,
  tracker: IWireTracker,
  projectId: string,
): ReadonlyArray<string> =>
  boundIssueTrackerScopes(
    asTracker(tracker),
    issueTrackerBindings(list as unknown as IssueTrackerConnectionList)[ProjectId.make(projectId)],
  );

/** Links a project to the tracker's `scopes`, or unlinks it with none. */
export const bindTracker = action(function* bindTracker(
  draft: ISourceControlPage,
  tracker: IWireTracker,
  projectId: string,
  scopes: readonly string[],
): OpenGenerator {
  if (draft.Trackers === null) return;
  const binding = issueTrackerBindingFor(
    asTracker(tracker),
    boundScopes(draft.Trackers, tracker, projectId),
    scopes,
  );
  const input = issueTrackerBindInput(ProjectId.make(projectId), asTracker(tracker), binding);
  const [failure] = yield* attempt(
    open(
      bindTrackerEffect({
        EnvironmentId: draft.EnvironmentId,
        Input: JSON.parse(JSON.stringify(input)),
      }),
    ),
    ServerError,
  );
  if (failure) {
    yield* toastFailure("Project not linked", failure);
    return;
  }
  const list = draft.Trackers;
  if (list !== null) {
    delete list.bindings[projectId];
    if (list.accountBindings !== undefined) delete list.accountBindings[projectId];
    if (binding !== null) {
      const held = JSON.parse(JSON.stringify(binding)) as IWireTrackerBinding;
      if (binding.accountId === undefined) list.bindings[projectId] = held;
      else list.accountBindings = { ...list.accountBindings, [projectId]: held };
    }
  }
  yield* handOff(loadTrackers(draft));
});

// Follows signIn in apps/web/src/components/settings/SourceControlAppSignInSettings.tsx.
export const signInToHost = action(
  function* signInToHost(draft: ISourceControlPage, provider: string, host: string): OpenGenerator {
    const target = { EnvironmentId: draft.EnvironmentId, Provider: provider, Host: host };
    draft.SignIn = { Provider: provider, Host: host, Prompt: null, Failed: null };
    const [refused, prompt] = yield* attempt(open(startSignInEffect(target)), ServerError);
    // Null once it was cancelled.
    if (draft.SignIn === null) return;
    if (refused) {
      draft.SignIn.Failed = refused.message;
      return;
    }
    draft.SignIn.Prompt = prompt;
    const [failure] = yield* attempt(open(waitForSignInEffect(target)), ServerError);
    if (draft.SignIn === null) return;
    if (failure) {
      draft.SignIn.Prompt = null;
      draft.SignIn.Failed = failure.message;
      return;
    }
    draft.SignIn = null;
    yield* handOff(scanSourceControl(draft));
  },
  { whileRunning: "restart" },
);

export const cancelSignIn = action(function* cancelSignIn(
  draft: ISourceControlPage,
): OpenGenerator {
  const held = draft.SignIn;
  if (held === null) return;
  const target = { EnvironmentId: draft.EnvironmentId, Provider: held.Provider, Host: held.Host };
  draft.SignIn = null;
  // The code is dropped here either way, and one the server keeps expires by itself.
  yield* attempt(open(cancelSignInEffect(target)), ServerError);
});

named("SourceControl", { Return });

export default createProvider<ISourceControlPage>("SourceControlPage");
