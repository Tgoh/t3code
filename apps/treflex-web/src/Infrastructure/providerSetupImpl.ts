import type { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  request,
  requestGuarded,
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes these requests
  RpcPermissionGuard,
  subscribe,
} from "@t3tools/client-runtime/rpc";
import {
  type ProviderAuthState,
  ProviderInstanceId,
  type ProviderInstallState,
  WS_METHODS,
} from "@t3tools/contracts";
import { isWebUrl } from "@t3tools/shared/url";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { implementation, type ResourceImplementation } from "treflex";

import { installEnd, installReady, isOutdated, signInOutcome, signInPage } from "../providerSignIn";
import { isLoopbackHostname } from "../remoteOpen";
import { inEnvironment } from "./commandsImpl";
import { failureText, followLive } from "./followItems";
import {
  acceptAgentSignInEffect,
  awaitProviderInstallEffect,
  awaitSignInEffect,
  cancelProviderInstallEffect,
  cancelSignInEffect,
  checkProviderEffect,
  completeSignInEffect,
  openSignInPageEffect,
  providerRuntimeEffect,
  removeProviderInstallEffect,
  removeSignInMethodEffect,
  respondToSignInEffect,
  signOutProviderEffect,
  startProviderInstallEffect,
  startProviderSignInEffect,
} from "./providerSetup";
import { refusalOf, serverFailure } from "./serverError";

export interface ISetupStatus<State> {
  /** Null until the server first answers. */
  State: State | null;
  Error: string | null;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** Exposed rather than emitted: it can hold a sign-in link, which must stay out of state. */
    providerSignIn: {
      params: { EnvironmentId: string; InstanceId: string };
      value: ISetupStatus<ProviderAuthState>;
    };
    providerInstall: {
      params: { EnvironmentId: string; InstanceId: string };
      value: ISetupStatus<ProviderInstallState>;
    };
  }
}

const allowAll = { authorize: () => Effect.void };

const target = (input: { InstanceId: string }) => ({
  instanceId: ProviderInstanceId.make(input.InstanceId),
});

export const providerSignIn: ResourceImplementation<"providerSignIn"> = (params, r) => {
  let state: ProviderAuthState | null = null;
  const states = subscribe(WS_METHODS.providerAuthSubscribe, target(params), {
    onExpectedFailure: (cause) =>
      Effect.sync(() => r.expose({ State: state, Error: failureText(cause) })),
  });
  return followLive(r, params.EnvironmentId, states, (next) =>
    Effect.sync(() => {
      state = next;
      r.expose({ State: next, Error: null });
    }),
  );
};

export const providerInstall: ResourceImplementation<"providerInstall"> = (params, r) => {
  let state: ProviderInstallState | null = null;
  const states = subscribe(WS_METHODS.providerInstallSubscribe, target(params), {
    onExpectedFailure: (cause) =>
      Effect.sync(() => r.expose({ State: state, Error: failureText(cause) })),
  });
  return followLive(r, params.EnvironmentId, states, (next) =>
    Effect.sync(() => {
      state = next;
      r.expose({ State: next, Error: null });
    }),
  );
};

/** The first answer other than undefined that `pick` gives as the server's state moves on. */
async function answered<State, E, Answer>(
  environmentId: string,
  states: Stream.Stream<State, E, EnvironmentSupervisor.EnvironmentSupervisor>,
  signal: AbortSignal | undefined,
  pick: (state: State) => Answer | undefined,
): Promise<Answer> {
  const first = await inEnvironment(
    environmentId,
    states.pipe(
      Stream.map(pick),
      Stream.filter((answer) => answer !== undefined),
      Stream.runHead,
    ),
    signal,
  );
  if (Option.isNone(first)) throw serverFailure("The connection dropped. Try again.");
  return first.value as Answer;
}

const signIns = (input: { InstanceId: string }) =>
  subscribe(WS_METHODS.providerAuthSubscribe, target(input));
const installs = (input: { InstanceId: string }) =>
  subscribe(WS_METHODS.providerInstallSubscribe, target(input));

export const providerSetupImplementations = [
  implementation(startProviderInstallEffect, async (input) =>
    installEnd(
      await inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.providerInstallStart, target(input)),
      ),
    ),
  ),
  implementation(awaitProviderInstallEffect, (input, action) =>
    answered(input.EnvironmentId, installs(input), action?.signal, (install) =>
      installReady(install, input.OperationId),
    ),
  ),
  implementation(cancelProviderInstallEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.providerInstallCancel, {
        ...target(input),
        operationId: input.OperationId,
      }),
    );
  }),
  implementation(removeProviderInstallEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.providerInstallRemove, target(input)),
    );
  }),
  implementation(providerRuntimeEffect, (input, action) =>
    answered(input.EnvironmentId, installs(input), action?.signal, (install) => ({
      Installed: install.installedVersion !== null,
      Outdated: isOutdated(install),
    })),
  ),
  implementation(startProviderSignInEffect, async (input) => {
    const { flowId } = await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.providerAuthStart, {
        ...target(input),
        // The provider's page can only reach the server's own localhost from the server's machine.
        callbackMode: isLoopbackHostname(window.location.hostname) ? "server" : "client",
        ...(input.MethodId === null ? {} : { methodId: input.MethodId }),
      }),
    );
    return flowId;
  }),
  implementation(openSignInPageEffect, async (input, action) => {
    const url = await answered(input.EnvironmentId, signIns(input), action?.signal, (auth) =>
      signInPage(auth, input.FlowId),
    );
    if (url !== null && isWebUrl(url)) window.open(url, "_blank", "noopener,noreferrer");
  }),
  implementation(awaitSignInEffect, (input, action) =>
    answered(input.EnvironmentId, signIns(input), action?.signal, (auth) =>
      signInOutcome(auth, input.FlowId),
    ),
  ),
  implementation(respondToSignInEffect, (input) =>
    refusalOf(
      inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.providerAuthRespond, {
          ...target(input),
          flowId: input.FlowId,
          interactionId: input.InteractionId,
          response: input.Response,
        }),
      ),
    ),
  ),
  implementation(completeSignInEffect, (input) =>
    refusalOf(
      inEnvironment(
        input.EnvironmentId,
        request(WS_METHODS.providerAuthComplete, {
          ...target(input),
          flowId: input.FlowId,
          callbackUrl: input.Callback,
        }),
      ),
    ),
  ),
  implementation(cancelSignInEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.providerAuthCancel, { ...target(input), flowId: input.FlowId }),
    );
  }),
  implementation(signOutProviderEffect, async (input) => {
    await inEnvironment(input.EnvironmentId, request(WS_METHODS.providerAuthLogout, target(input)));
  }),
  implementation(removeSignInMethodEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.providerAuthRemoveMethod, {
        ...target(input),
        methodId: input.MethodId,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
  implementation(acceptAgentSignInEffect, async (input) => {
    const { accepted } = await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverAcceptAcpRegistryUrlAuth, {
        ...target(input),
        elicitationId: input.ElicitationId,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
    return accepted;
  }),
  implementation(checkProviderEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverRefreshProviders, {
        ...target(input),
        omitProviders: true,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
];
