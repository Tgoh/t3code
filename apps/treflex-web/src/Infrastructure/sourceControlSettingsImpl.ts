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
    encodeTrackers(
      await onceConnected(
        input.EnvironmentId,
        request(WS_METHODS.issueTrackersList, {}),
        action?.signal,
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
