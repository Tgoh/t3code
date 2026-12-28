import type { IssueCandidates, IssueListInput, IssueListResult } from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { ISavedView } from "../SavedViews";
import type { IssueListPreferences } from "../stockFiles";
import type { IIssueReference } from "./issues";

export type ISavedIssueView = ISavedView<IssueListPreferences>;

/** A tracker's project, which has labels and people of its own. */
export interface IIssueScope extends Omit<IIssueReference, "Key" | "Host"> {
  /** Left out for the tracker's own cloud. */
  Host?: string | undefined;
}

/** What the filters can offer from several scopes at once. */
export interface IIssueChoices extends Pick<IssueCandidates, "labels" | "assignees" | "truncated"> {
  /** Why one of the scopes couldn't be read. */
  Error: string | null;
  /** The scopes with more people than were read, which can search them. */
  Searchable: IIssueScope[];
}

interface IIssueListEffect extends Effect {
  $Type: "issueList";
  EnvironmentId: string;
  Input: IssueListInput;
}

interface IIssueChoicesEffect extends Effect {
  $Type: "issueChoices";
  EnvironmentId: string;
  Scopes: IIssueScope[];
  Query: string | null;
}

interface IStoredIssuePreferencesEffect extends Effect {
  $Type: "storedIssuePreferences";
}

interface IStoreIssuePreferencesEffect extends Effect {
  $Type: "storeIssuePreferences";
  Preferences: IssueListPreferences;
}

interface IStoredIssueViewsEffect extends Effect {
  $Type: "storedIssueViews";
}

interface IStoreIssueViewsEffect extends Effect {
  $Type: "storeIssueViews";
  Views: ISavedIssueView[];
}

/** The issues of the server's projects, from each tracker they're on. */
export const issueListEffect = defineEffect<IIssueListEffect, IssueListResult>("issueList");

/** The labels and people of several scopes, without the ones that couldn't be read. */
export const issueChoicesEffect = defineEffect<IIssueChoicesEffect, IIssueChoices>("issueChoices");

export const storedIssuePreferencesEffect = defineEffect<
  IStoredIssuePreferencesEffect,
  IssueListPreferences
>("storedIssuePreferences", { settles: "sync" });

export const storeIssuePreferencesEffect = defineEffect<IStoreIssuePreferencesEffect, void>(
  "storeIssuePreferences",
);

export const storedIssueViewsEffect = defineEffect<IStoredIssueViewsEffect, ISavedIssueView[]>(
  "storedIssueViews",
  { settles: "sync" },
);

/** Says whether the device kept them. */
export const storeIssueViewsEffect = defineEffect<IStoreIssueViewsEffect, boolean>(
  "storeIssueViews",
);

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** Says when a list on screen is due to be read again. */
    issueListDue: { params: {}; message: {} };
  }
}
