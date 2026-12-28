import { defineEffect, type Effect, implementation } from "treflex";

/** What's written on a pull request and not sent. */
export interface IPullRequestDraft {
  Comment: string;
  /** A review's summary. */
  Review: string;
}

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

function readDrafts(): Record<string, IPullRequestDraft> {
  try {
    return (
      (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, IPullRequestDraft> | null) ??
      {}
    );
  } catch {
    return {};
  }
}

export const storedPullRequestDraftImpl = implementation(
  storedPullRequestDraftEffect,
  (effect) => readDrafts()[effect.Key] ?? null,
);

export const storePullRequestDraftImpl = implementation(storePullRequestDraftEffect, (effect) => {
  const { [effect.Key]: _replaced, ...others } = readDrafts();
  const { Comment, Review } = effect.Draft;
  const next =
    Comment === "" && Review === "" ? others : { ...others, [effect.Key]: { Comment, Review } };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // A full store drops the write; the draft holds until the tab closes.
  }
});
