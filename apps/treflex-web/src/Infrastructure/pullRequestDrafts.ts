import type { PullRequestReviewCommentDraft } from "@t3tools/contracts";
import { defineEffect, type Effect, implementation } from "treflex";

/** A comment on a line of the diff, sent with the review it's part of. */
export type ILineComment = PullRequestReviewCommentDraft & { id: string };

/** What's written on a pull request and not sent. */
export interface IPullRequestDraft {
  Comment: string;
  /** A review's summary. */
  Review: string;
  /** A review's comments on lines. */
  Lines: ILineComment[];
}

export const emptyPullRequestDraft = (): IPullRequestDraft => ({
  Comment: "",
  Review: "",
  Lines: [],
});

interface IStoredPullRequestDraftEffect extends Effect {
  $Type: "storedPullRequestDraft";
  /** Which pull request, as `pullRequestKey` names it. */
  Key: string;
}

interface IStorePullRequestDraftEffect extends Effect {
  $Type: "storePullRequestDraft";
  Key: string;
  Draft: IPullRequestDraft;
}

export const storedPullRequestDraftEffect = defineEffect<
  IStoredPullRequestDraftEffect,
  IPullRequestDraft | null
>("storedPullRequestDraft", { settles: "sync" });

export const storePullRequestDraftEffect = defineEffect<IStorePullRequestDraftEffect, void>(
  "storePullRequestDraft",
);

const KEY = "treflex-web:pull-request-drafts";

/** Some were stored before reviews had comments on lines. */
type IStoredDraft = Omit<IPullRequestDraft, "Lines"> & Partial<IPullRequestDraft>;

function readDrafts(): Record<string, IStoredDraft> {
  try {
    return (
      (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, IStoredDraft> | null) ?? {}
    );
  } catch {
    return {};
  }
}

export const storedPullRequestDraftImpl = implementation(storedPullRequestDraftEffect, (effect) => {
  const held = readDrafts()[effect.Key];
  return held === undefined ? null : { ...emptyPullRequestDraft(), ...held };
});

export const storePullRequestDraftImpl = implementation(storePullRequestDraftEffect, (effect) => {
  const { [effect.Key]: _replaced, ...others } = readDrafts();
  const { Comment, Review, Lines } = effect.Draft;
  const next =
    Comment === "" && Review === "" && Lines.length === 0
      ? others
      : { ...others, [effect.Key]: { Comment, Review, Lines } };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // A full store drops the write; the draft holds until the tab closes.
  }
});
