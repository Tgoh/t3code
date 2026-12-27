import type { ProviderAuthResponse } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

interface IInstance {
  EnvironmentId: string;
  InstanceId: string;
}

export interface IStartedInstall {
  OperationId: string | null;
  /** Whether it left a usable runtime, or null while it runs. */
  Ready: boolean | null;
}

export type ISignInOutcome = "succeeded" | "failed" | "cancelled";

export const startProviderInstallEffect = defineEffect<
  IInstance & Effect & { $Type: "startProviderInstall" },
  IStartedInstall
>("startProviderInstall");

/** Answers whether the install left a usable runtime, once it ends. */
export const awaitProviderInstallEffect = defineEffect<
  IInstance & Effect & { $Type: "awaitProviderInstall"; OperationId: string | null },
  boolean
>("awaitProviderInstall");

export const cancelProviderInstallEffect = defineEffect<
  IInstance & Effect & { $Type: "cancelProviderInstall"; OperationId: string },
  void
>("cancelProviderInstall");

export const removeProviderInstallEffect = defineEffect<
  IInstance & Effect & { $Type: "removeProviderInstall" },
  void
>("removeProviderInstall");

export const providerRuntimeEffect = defineEffect<
  IInstance & Effect & { $Type: "providerRuntime" },
  { Installed: boolean; Outdated: boolean }
>("providerRuntime");

/** Starts a sign-in, and answers its flow's ID. */
export const startProviderSignInEffect = defineEffect<
  IInstance & Effect & { $Type: "startProviderSignIn"; MethodId: string | null },
  string | null
>("startProviderSignIn");

/**
 * Opens the flow's sign-in page once it has one. The link signs its holder in, so it never leaves
 * the effect.
 */
export const openSignInPageEffect = defineEffect<
  IInstance & Effect & { $Type: "openSignInPage"; FlowId: string },
  void
>("openSignInPage");

export const awaitSignInEffect = defineEffect<
  IInstance & Effect & { $Type: "awaitSignIn"; FlowId: string },
  ISignInOutcome
>("awaitSignIn");

/** Answers with why the server refused the response, which can hold a key or a password, or null. */
export const respondToSignInEffect = defineEffect<
  IInstance &
    Effect & {
      $Type: "respondToSignIn";
      FlowId: string;
      InteractionId: string;
      Response: ProviderAuthResponse;
    },
  string | null
>("respondToSignIn", { redact: true });

/** `Callback` is the code or address the sign-in ended on. Answers with the refusal, or null. */
export const completeSignInEffect = defineEffect<
  IInstance & Effect & { $Type: "completeSignIn"; FlowId: string; Callback: string },
  string | null
>("completeSignIn", { redact: true });

export const cancelSignInEffect = defineEffect<
  IInstance & Effect & { $Type: "cancelSignIn"; FlowId: string },
  void
>("cancelSignIn");

export const signOutProviderEffect = defineEffect<
  IInstance & Effect & { $Type: "signOutProvider" },
  void
>("signOutProvider");

export const removeSignInMethodEffect = defineEffect<
  IInstance & Effect & { $Type: "removeSignInMethod"; MethodId: string },
  void
>("removeSignInMethod");

/** Tells the server the user opened an ACP agent's sign-in page. False once the request expired. */
export const acceptAgentSignInEffect = defineEffect<
  IInstance & Effect & { $Type: "acceptAgentSignIn"; ElicitationId: string },
  boolean
>("acceptAgentSignIn");

/** Checks one provider again: a finished ChatGPT sign-in doesn't refresh what the server reports. */
export const checkProviderEffect = defineEffect<
  IInstance & Effect & { $Type: "checkProvider" },
  void
>("checkProvider");
