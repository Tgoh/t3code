import type { CloudSpeechProvider, SecretReference } from "@t3tools/contracts";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import {
  cloudKeysEffect,
  cloudModelsEffect,
  finishSignInEffect,
  type ICloudKeys,
  type ICloudModel,
  type ISignIn,
  type ISignInStatus,
  saveCloudKeyEffect,
  signInStatusEffect,
  startSignInEffect,
} from "./Infrastructure/cloudVoice";
import { ServerError } from "./Infrastructure/serverError";

/** Setting up a cloud service to dictate with, while its dialog is open. */
export interface ICloudSetup extends Entity<ICloudSetup> {
  /** Null until the server says which keys it holds. */
  Keys: ICloudKeys | null;
  KeysFailed: boolean;
  /** An OpenRouter sign-in that was started and hasn't finished. */
  SignIn: ISignIn | null;
  SignInError: string | null;
}

export const newCloudSetup = (): Omit<ICloudSetup, "$Id"> => ({
  Keys: null,
  KeysFailed: false,
  SignIn: null,
  SignInError: null,
});

export const CloudSetup = createProvider<ICloudSetup>("CloudSetup", { component: true });

export const loadCloudKeys = action(
  function* loadCloudKeys(draft: ICloudSetup): OpenGenerator {
    draft.KeysFailed = false;
    const [failure, keys] = yield* attempt(open(cloudKeysEffect()), ServerError);
    if (failure) draft.KeysFailed = true;
    else draft.Keys = keys;
  },
  { whileRunning: "restart" },
);

/** Saves a service's key on the server, or removes it. Answers whether that worked. */
export const saveCloudKey = action(
  function* saveCloudKey(
    _draft: ICloudSetup,
    provider: CloudSpeechProvider,
    key: string | SecretReference | null,
  ): OpenGenerator<boolean> {
    const refusal = yield* open(saveCloudKeyEffect({ Provider: provider, Key: key }));
    return refusal === null;
  },
  { redactArgs: true },
);

export const startSignIn = action(
  function* startSignIn(draft: ICloudSetup): OpenGenerator {
    draft.SignInError = null;
    const answer = yield* open(startSignInEffect());
    if (answer.Error === null) draft.SignIn = answer.Data;
    else {
      draft.SignIn = null;
      draft.SignInError = "Couldn’t start signing in with OpenRouter. Try again.";
    }
  },
  { whileRunning: "ignore" },
);

const SIGN_IN_FAILURES: Record<Exclude<ISignInStatus, "pending" | "signed-in">, string> = {
  rejected: "OpenRouter didn’t accept this sign-in. Sign in again.",
  unavailable: "Couldn’t reach OpenRouter. Try again.",
  expired: "This OpenRouter sign-in expired. Sign in again.",
};

/**
 * Answers whether the sign-in finished. It asks about this sign-in and not whether there's a key,
 * so that replacing a saved key works too.
 */
export const checkSignIn = action(
  function* checkSignIn(draft: ICloudSetup): OpenGenerator<boolean> {
    const state = draft.SignIn?.State;
    if (state === undefined) return false;
    const status = yield* open(signInStatusEffect({ State: state }));
    if (draft.SignIn?.State !== state) return false;
    if (status === "signed-in") return true;
    if (status === null || status === "pending") return false;
    draft.SignIn = null;
    draft.SignInError = SIGN_IN_FAILURES[status];
    return false;
  },
  { whileRunning: "ignore" },
);

/** Finishes a sign-in with the code OpenRouter showed. Answers whether it was taken. */
export const finishSignIn = action(
  function* finishSignIn(draft: ICloudSetup, code: string): OpenGenerator<boolean> {
    const state = draft.SignIn?.State;
    if (state === undefined) return false;
    draft.SignInError = null;
    draft.SignInError = yield* open(finishSignInEffect({ State: state, Code: code }));
    return draft.SignInError === null;
  },
  { whileRunning: "ignore", redactArgs: true },
);

/** The models OpenRouter offers, while Voice settings shows which one dictation uses. */
export interface ICloudCatalog extends Entity<ICloudCatalog> {
  Models: ICloudModel[] | null;
  Failed: boolean;
}

export const CloudCatalog = createProvider<ICloudCatalog>("CloudCatalog", { component: true });

export const loadCloudModels = action(
  function* loadCloudModels(draft: ICloudCatalog): OpenGenerator {
    draft.Failed = false;
    const [failure, models] = yield* attempt(open(cloudModelsEffect()), ServerError);
    if (failure) draft.Failed = true;
    else draft.Models = models;
  },
  { whileRunning: "restart" },
);
