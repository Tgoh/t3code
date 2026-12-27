import type {
  IssueTrackerBindProjectInput,
  IssueTrackerConnection,
  IssueTrackerProjectBinding,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { IDiscovery } from "../sourceControlDiscovery";
import type { Wire } from "./wire";

export type IWireTracker = Wire<IssueTrackerConnection>;
export type IWireTrackerBinding = Wire<IssueTrackerProjectBinding>;

/** `IssueTrackerConnectionList`, with its bindings by plain project id. */
export interface IWireTrackerList {
  trackers: IWireTracker[];
  accounts?: IWireTracker[];
  bindings: Record<string, IWireTrackerBinding>;
  accountBindings?: Record<string, IWireTrackerBinding>;
}

interface IInServer extends Effect {
  EnvironmentId: string;
}

interface IScanSourceControlEffect extends IInServer {
  $Type: "scanSourceControl";
}

/** Runs every hosting tool on the server to see what's installed and signed in. */
export const scanSourceControlEffect = defineEffect<IScanSourceControlEffect, IDiscovery>(
  "scanSourceControl",
);

interface IListTrackersEffect extends IInServer {
  $Type: "listTrackers";
}

export const listTrackersEffect = defineEffect<IListTrackersEffect, IWireTrackerList>(
  "listTrackers",
);

export interface ITrackerCredential {
  Tracker: string;
  /** The saved account it replaces; null for the tracker's first. */
  AccountId: string | null;
  /** Saves it as another account beside the ones there. */
  AddAccount: boolean;
  /** Null disconnects the account and unlinks its projects. */
  Token: string | null;
  Fields: Record<string, string>;
}

interface IConnectTrackerEffect extends IInServer {
  $Type: "connectTracker";
  Credential: ITrackerCredential;
}

/** Answers with the tracker's refusal, or null, since the request holds the credential. */
export const connectTrackerEffect = defineEffect<IConnectTrackerEffect, string | null>(
  "connectTracker",
  { redact: true },
);

interface IBindTrackerEffect extends IInServer {
  $Type: "bindTracker";
  Input: Wire<IssueTrackerBindProjectInput>;
}

export const bindTrackerEffect = defineEffect<IBindTrackerEffect, void>("bindTracker");

export interface ISignInPrompt {
  UserCode: string;
  VerificationUri: string;
  ExpiresAt: number;
}

interface ISignInEffect extends IInServer {
  Provider: string;
  Host: string;
}

interface IStartSignInEffect extends ISignInEffect {
  $Type: "startSignIn";
}

export const startSignInEffect = defineEffect<IStartSignInEffect, ISignInPrompt>("startSignIn");

interface IWaitForSignInEffect extends ISignInEffect {
  $Type: "waitForSignIn";
}

/** Answers once the person has approved the code and the server has saved the sign-in. */
export const waitForSignInEffect = defineEffect<IWaitForSignInEffect, void>("waitForSignIn");

interface ICancelSignInEffect extends ISignInEffect {
  $Type: "cancelSignIn";
}

export const cancelSignInEffect = defineEffect<ICancelSignInEffect, void>("cancelSignIn");
