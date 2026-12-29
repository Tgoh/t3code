// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes both writes
import { request, requestGuarded, RpcPermissionGuard } from "@t3tools/client-runtime/rpc";
import { issueTrackerConnectFailure } from "@t3tools/client-runtime/state/issue-trackers";
import {
  EnvironmentId,
  IssueTrackerAccountId,
  IssueTrackerBindProjectInput,
  IssueTrackerConnectionList,
  IssueTrackerKind,
  SourceControlProviderKind,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { implementation, type ResourceImplementation } from "treflex";

import { discoveryOf } from "../sourceControlDiscovery";
import { inEnvironment, onceConnected } from "./commandsImpl";
import { followLive } from "./followItems";
import { connectionStates } from "./issuesImpl";
import { isServerError } from "./serverError";
import { onReturn, runCommand, sourceControl } from "./sourceControl";
import {
  bindTrackerEffect,
  cancelSignInEffect,
  connectTrackerEffect,
  type IWireTrackerList,
  listTrackersEffect,
  scanSourceControlEffect,
  startSignInEffect,
  waitForSignInEffect,
} from "./sourceControlSettings";
import { wireCodec } from "./wire";

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** Reports the person coming back to the window. */
    windowReturn: { params: {}; message: {} };
    /** The issue trackers as the server last gave them to anything on this page. */
    issueTrackers: { params: { EnvironmentId: string }; value: IWireTrackerList };
  }
}

export const windowReturn: ResourceImplementation<"windowReturn"> = (_params, r) => {
  r.signal.addEventListener(
    "abort",
    onReturn(() => void r.emit({})),
  );
};

const allowAll = { authorize: () => Effect.void };

const encodeTrackersJson = Schema.encodeSync(wireCodec(IssueTrackerConnectionList));
const encodeTrackers = (value: IssueTrackerConnectionList) =>
  encodeTrackersJson(value) as unknown as IWireTrackerList;
const decodeBinding = Schema.decodeUnknownSync(wireCodec(IssueTrackerBindProjectInput));

const TRACKERS_FRESH_MS = 30_000;

interface IKnownTrackers {
  List: IWireTrackerList | null;
  ReadAt: number;
  Reading: boolean;
  Show: Set<(list: IWireTrackerList) => void>;
}

const known = new Map<string, IKnownTrackers>();

function knownTrackers(environmentId: string): IKnownTrackers {
  const held = known.get(environmentId) ?? {
    List: null,
    ReadAt: Number.NEGATIVE_INFINITY,
    Reading: false,
    Show: new Set(),
  };
  known.set(environmentId, held);
  return held;
}

function learnTrackers(environmentId: string, list: IWireTrackerList): IWireTrackerList {
  const held = knownTrackers(environmentId);
  held.List = list;
  held.ReadAt = Date.now();
  for (const show of held.Show) show(list);
  return list;
}

/** One read serves every message that needs the trackers. A failed one leaves their links as web links. */
async function refreshTrackers(environmentId: string): Promise<void> {
  const held = knownTrackers(environmentId);
  if (held.Reading || Date.now() - held.ReadAt < TRACKERS_FRESH_MS) return;
  held.Reading = true;
  try {
    const list = await inEnvironment(environmentId, request(WS_METHODS.issueTrackersList, {}));
    learnTrackers(environmentId, encodeTrackers(list));
  } catch (error) {
    if (!isServerError(error)) throw error;
  } finally {
    held.Reading = false;
  }
}

export const issueTrackers: ResourceImplementation<"issueTrackers"> = (
  { EnvironmentId: id },
  r,
) => {
  const held = knownTrackers(id);
  const show = (list: IWireTrackerList) => r.expose(list);
  held.Show.add(show);
  r.signal.addEventListener("abort", () => held.Show.delete(show));
  if (held.List !== null) show(held.List);
  return followLive(r, id, connectionStates, ({ phase }) =>
    Effect.sync(() => {
      if (phase === "connected") void refreshTrackers(id);
    }),
  );
};

const signInTarget = (input: { EnvironmentId: string; Provider: string; Host: string }) => ({
  environmentId: EnvironmentId.make(input.EnvironmentId),
  input: { provider: SourceControlProviderKind.make(input.Provider), host: input.Host },
});

export const sourceControlSettingsImplementations = [
  implementation(scanSourceControlEffect, async (input, action) =>
    discoveryOf(
      await onceConnected(
        input.EnvironmentId,
        request(WS_METHODS.serverDiscoverSourceControl, {}),
        action?.signal,
      ),
    ),
  ),
  implementation(listTrackersEffect, async (input, action) =>
    learnTrackers(
      input.EnvironmentId,
      encodeTrackers(
        await onceConnected(
          input.EnvironmentId,
          request(WS_METHODS.issueTrackersList, {}),
          action?.signal,
        ),
      ),
    ),
  ),
  implementation(connectTrackerEffect, async ({ EnvironmentId: environmentId, Credential }) => {
    try {
      await inEnvironment(
        environmentId,
        requestGuarded(WS_METHODS.issueTrackersConnect, {
          tracker: IssueTrackerKind.make(Credential.Tracker),
          token: Credential.Token,
          ...(Credential.AddAccount ? { addAccount: true } : {}),
          ...(Credential.AccountId === null
            ? {}
            : { accountId: IssueTrackerAccountId.make(Credential.AccountId) }),
          ...(Credential.Token === null || Object.keys(Credential.Fields).length === 0
            ? {}
            : { fields: Credential.Fields }),
        }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
      );
      return null;
    } catch (error) {
      if (!isServerError(error)) throw error;
      return issueTrackerConnectFailure(error.cause) ?? error.message;
    }
  }),
  implementation(bindTrackerEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.issueTrackersBindProject, decodeBinding(input.Input)).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(startSignInEffect, async (input) => {
    const prompt = await runCommand(sourceControl.startSignIn, signInTarget(input));
    return {
      UserCode: prompt.userCode,
      VerificationUri: prompt.verificationUri,
      ExpiresAt: prompt.expiresAt,
    };
  }),
  implementation(waitForSignInEffect, async (input) => {
    await runCommand(sourceControl.waitForSignIn, signInTarget(input));
  }),
  implementation(cancelSignInEffect, async (input) => {
    await runCommand(sourceControl.cancelSignIn, signInTarget(input));
  }),
];
