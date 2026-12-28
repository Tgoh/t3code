import type { IssueCommentAudience } from "@t3tools/contracts";
import { defineEffect, type Effect, implementation } from "treflex";

/** A comment written on an issue and not sent. */
export interface IIssueDraft {
  Comment: string;
  Audience: IssueCommentAudience;
}

interface IStoredIssueDraftEffect extends Effect {
  $Type: "storedIssueDraft";
  Key: string;
}

interface IStoreIssueDraftEffect extends Effect {
  $Type: "storeIssueDraft";
  Key: string;
  Draft: IIssueDraft;
}

export const storedIssueDraftEffect = defineEffect<IStoredIssueDraftEffect, IIssueDraft | null>(
  "storedIssueDraft",
  { settles: "sync" },
);

export const storeIssueDraftEffect = defineEffect<IStoreIssueDraftEffect, void>("storeIssueDraft");

const KEY = "treflex-web:issue-drafts";

function readDrafts(): Record<string, IIssueDraft> {
  try {
    return (
      (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, IIssueDraft> | null) ?? {}
    );
  } catch {
    return {};
  }
}

export const issueDraftImplementations = [
  implementation(storedIssueDraftEffect, (effect) => readDrafts()[effect.Key] ?? null),
  implementation(storeIssueDraftEffect, (effect) => {
    const { [effect.Key]: _replaced, ...others } = readDrafts();
    const { Comment, Audience } = effect.Draft;
    const next =
      Comment === "" && Audience === "internal"
        ? others
        : { ...others, [effect.Key]: { Comment, Audience } };
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // A full store drops the write; the draft holds until the tab closes.
    }
  }),
];
