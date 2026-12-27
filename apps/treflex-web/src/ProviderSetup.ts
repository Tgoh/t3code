// Follows ProviderSetupSection.tsx, ProviderAuthenticationSection.tsx and CodexSetupSection.tsx in
// apps/web/src/components/settings.
import type { ProviderAuthResponse } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  type Entity,
  open,
  openResource,
  type OpenGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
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
} from "./Infrastructure/providerSetup";
import { ServerError } from "./Infrastructure/serverError";

declare module "treflex" {
  interface ResourceRegistry {
    "Setup/SignIn": { type: "providerSignIn" };
    "Setup/Install": { type: "providerInstall" };
  }
}

/** One provider's install and sign-in, while a page or dialog shows them. */
export interface IProviderSetup extends Entity<IProviderSetup> {
  EnvironmentId: string;
  InstanceId: string;
  Error: string | null;
  /** The ChatGPT connection this view started: which part of it runs. */
  Connecting: "starting" | "installing" | "signingIn" | "finishing" | null;
  /** The account the ChatGPT sign-in was asked for. */
  MethodId: string;
}

export const DEFAULT_ACCOUNT = "chatgpt";

export const getDefaultProviderSetup = (
  environmentId: string,
  instanceId: string,
): Omit<IProviderSetup, "$Id"> => ({
  EnvironmentId: environmentId,
  InstanceId: instanceId,
  Error: null,
  Connecting: null,
  MethodId: DEFAULT_ACCOUNT,
});

const instanceOf = (setup: IProviderSetup) => ({
  EnvironmentId: setup.EnvironmentId,
  InstanceId: setup.InstanceId,
});

/** Follows what the server says about the sign-in, and the install where it does one. */
export const followSetup = action(function* followSetup(
  draft: IProviderSetup,
  installs: boolean,
): ActionGenerator {
  const params = instanceOf(draft);
  yield* closeResource(draft, "Setup/SignIn");
  yield* openResource(draft, "Setup/SignIn", { type: "providerSignIn", params });
  if (!installs) return;
  yield* closeResource(draft, "Setup/Install");
  yield* openResource(draft, "Setup/Install", { type: "providerInstall", params });
});

export type ITerminalResponse = Extract<ProviderAuthResponse, { type: "terminal" }>;

export type ISetupCommand =
  | { Kind: "install" }
  | { Kind: "cancelInstall"; OperationId: string }
  | { Kind: "removeInstall" }
  | { Kind: "signIn"; MethodId: string | null }
  | { Kind: "cancelSignIn"; FlowId: string }
  | { Kind: "signOut" }
  | { Kind: "removeMethod"; MethodId: string };

function* sent(setup: IProviderSetup, command: ISetupCommand): OpenGenerator {
  const target = instanceOf(setup);
  switch (command.Kind) {
    case "install":
      yield* open(startProviderInstallEffect(target));
      return;
    case "cancelInstall":
      yield* open(cancelProviderInstallEffect({ ...target, OperationId: command.OperationId }));
      return;
    case "removeInstall":
      yield* open(removeProviderInstallEffect(target));
      return;
    case "signIn":
      yield* open(startProviderSignInEffect({ ...target, MethodId: command.MethodId }));
      return;
    case "cancelSignIn":
      yield* open(cancelSignInEffect({ ...target, FlowId: command.FlowId }));
      return;
    case "signOut":
      yield* open(signOutProviderEffect(target));
      return;
    case "removeMethod":
      yield* open(removeSignInMethodEffect({ ...target, MethodId: command.MethodId }));
  }
}

/** Runs one setup command at a time; what comes of it arrives on the streams. */
export const runSetup = action(
  function* runSetup(draft: IProviderSetup, command: ISetupCommand): OpenGenerator {
    draft.Error = null;
    const [failure] = yield* attempt(sent(draft, command), ServerError);
    if (failure) draft.Error = failure.message;
  },
  { whileRunning: "ignore" },
);

/** Answers whether the provider took what the user entered. */
export const answerSignIn = action(
  function* answerSignIn(
    draft: IProviderSetup,
    flowId: string,
    interactionId: string,
    response: ProviderAuthResponse,
  ): OpenGenerator<boolean> {
    draft.Error = null;
    const refusal = yield* open(
      respondToSignInEffect({
        ...instanceOf(draft),
        FlowId: flowId,
        InteractionId: interactionId,
        Response: response,
      }),
    );
    draft.Error = refusal;
    return refusal === null;
  },
  { redactArgs: true, whileRunning: "ignore" },
);

const TERMINAL_GONE = "The provider sign-in terminal is no longer available.";

/** Sends the sign-in terminal what was typed, or its size, and answers whether it's still there. */
export const typeInSignIn = action(
  function* typeInSignIn(
    draft: IProviderSetup,
    flowId: string,
    interactionId: string,
    response: ITerminalResponse,
  ): OpenGenerator<boolean> {
    const refusal = yield* open(
      respondToSignInEffect({
        ...instanceOf(draft),
        FlowId: flowId,
        InteractionId: interactionId,
        Response: response,
      }),
    );
    if (refusal !== null) draft.Error = TERMINAL_GONE;
    return refusal === null;
  },
  { redactArgs: true },
);

/** Answers whether the provider took the code or address the sign-in ended on. */
export const completeSignIn = action(
  function* completeSignIn(
    draft: IProviderSetup,
    flowId: string,
    callback: string,
  ): OpenGenerator<boolean> {
    draft.Error = null;
    const refusal = yield* open(
      completeSignInEffect({ ...instanceOf(draft), FlowId: flowId, Callback: callback }),
    );
    draft.Error = refusal;
    return refusal === null;
  },
  { redactArgs: true, whileRunning: "ignore" },
);

function* connected(draft: IProviderSetup, opensPage: boolean): OpenGenerator {
  const target = instanceOf(draft);
  const runtime = yield* open(providerRuntimeEffect(target));
  if (!runtime.Installed || runtime.Outdated) {
    draft.Connecting = "installing";
    const started = yield* open(startProviderInstallEffect(target));
    const ready =
      started.Ready ??
      (yield* open(awaitProviderInstallEffect({ ...target, OperationId: started.OperationId })));
    if (!ready) return;
  }
  draft.Connecting = "signingIn";
  const FlowId = yield* open(startProviderSignInEffect({ ...target, MethodId: draft.MethodId }));
  if (FlowId === null) return;
  if (opensPage) yield* open(openSignInPageEffect({ ...target, FlowId }));
  const outcome = yield* open(awaitSignInEffect({ ...target, FlowId }));
  if (outcome !== "succeeded") return;
  draft.Connecting = "finishing";
  yield* open(checkProviderEffect(target));
}

/**
 * Connects a ChatGPT account: installs Codex if it's missing or old, signs in, and has the server
 * look again. Cancelling the install or the sign-in ends it, since each wait answers with that.
 */
export const connectChatGpt = action(
  function* connectChatGpt(
    draft: IProviderSetup,
    methodId: string,
    opensPage: boolean,
  ): OpenGenerator {
    draft.Error = null;
    draft.MethodId = methodId;
    draft.Connecting = "starting";
    const [failure] = yield* attempt(connected(draft, opensPage), ServerError);
    draft.Connecting = null;
    if (failure) draft.Error = failure.message;
  },
  { whileRunning: "restart" },
);

export default createProvider<IProviderSetup>("ProviderSetup", { component: true });
