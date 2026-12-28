import type { IssueComment, IssueDetail } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
} from "treflex";

import { type IIssueDraft, storedIssueDraftEffect } from "./Infrastructure/issueDrafts";
import {
  issueCommentsEffect,
  issueDetailEffect,
  type IIssueReference,
} from "./Infrastructure/issues";
import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import { type IReacting, unsettledReactions } from "./pullRequestRules";

/** Comments older than those the issue came with, from the cursor it named. */
interface IOlderComments {
  Seed: string;
  Comments: IssueComment[];
  NextCursor: string | null;
}

/** An issue in a right panel tab. */
export interface IIssuePanel extends Entity<IIssuePanel> {
  EnvironmentId: string;
  Reference: IIssueReference;
  Url: string | null;
  /** What the tab is called until the issue is read. */
  DisplayKey: string;
  Detail: IssueDetail | null;
  Error?: string;
  Older: IOlderComments | null;
  ReadAt: number;
  /** How many times the issue has been read. */
  Reads: number;
  /** Sections and comments opened or folded by hand, by name. */
  Opened: Record<string, boolean>;
  Written: IIssueDraft;
  Posting: boolean;
  /** Whether a change of state is on its way. */
  Moving: boolean;
  Edits: Partial<Record<"title" | "body", { Text: string; Saving: boolean }>>;
  /** Reactions given or taken back here, by comment, until a read says the same. */
  Reacting: IReacting;
  LastReaction: number;
}

export const EMPTY_ISSUE_DRAFT: IIssueDraft = { Comment: "", Audience: "internal" };

export const getDefaultIssuePanel = (
  environmentId: string,
  reference: IIssueReference,
  url: string | null,
  displayKey: string,
): Omit<IIssuePanel, "$Id"> => ({
  EnvironmentId: environmentId,
  Reference: { ...reference },
  Url: url,
  DisplayKey: displayKey,
  Detail: null,
  Older: null,
  ReadAt: 0,
  Reads: 0,
  Opened: {},
  Written: { ...EMPTY_ISSUE_DRAFT },
  Posting: false,
  Moving: false,
  Edits: {},
  Reacting: {},
  LastReaction: 0,
});

export const issueKey = ({ ProjectId, Tracker, Host, Scope, Key }: IIssueReference): string =>
  [ProjectId, Tracker, Host.toLowerCase(), Scope.toLowerCase(), Key.toLowerCase()].join(":");

export const issueTarget = ({ EnvironmentId, Reference }: IIssuePanel) => ({
  EnvironmentId,
  Reference: { ...Reference },
});

export const issueDraftKey = ({ EnvironmentId, Reference }: IIssuePanel): string =>
  `${EnvironmentId}:${issueKey(Reference)}`;

const STALE_MS = 30_000;

const olderOf = (panel: IIssuePanel): IOlderComments | null =>
  panel.Older !== null && panel.Older.Seed === panel.Detail?.commentsCursor ? panel.Older : null;

/** The cursor the next page of older comments starts from, or null once they're all here. */
export function olderCursor(panel: IIssuePanel): string | null {
  const older = olderOf(panel);
  return older === null ? (panel.Detail?.commentsCursor ?? null) : older.NextCursor;
}

// Follows prependIssueComments in packages/client-runtime/src/state/issues.ts.
/** The comments read so far, oldest page first. */
export function issueComments(panel: IIssuePanel): IssueComment[] {
  const current = panel.Detail?.comments ?? [];
  const seen = new Set(current.map((comment) => comment.id));
  return [
    ...(olderOf(panel)?.Comments.filter((comment) => !seen.has(comment.id)) ?? []),
    ...current,
  ];
}

/** With `refresh`, the server asks the tracker rather than answering from a recent read. */
export const loadIssue = action(
  function* loadIssue(draft: IIssuePanel, refresh: boolean): OpenGenerator {
    const [failure, detail] = yield* attempt(
      open(issueDetailEffect({ ...issueTarget(draft), Refresh: refresh })),
      ServerError,
    );
    if (failure) {
      draft.Error = failure.message;
      return;
    }
    delete draft.Error;
    draft.Detail = detail;
    draft.ReadAt = yield* clockNowEffect();
    draft.Reads += 1;
    if (refresh) draft.Older = null;
    draft.Reacting = unsettledReactions(draft.Reacting, {
      comments: [{ id: "", reactions: detail.reactions }, ...issueComments(draft)] as never,
      reviewThreads: [],
    });
  },
  { whileRunning: "restart" },
);

export const loadOlderComments = action(
  function* loadOlderComments(draft: IIssuePanel): OpenGenerator {
    const cursor = olderCursor(draft);
    const seed = draft.Detail?.commentsCursor ?? null;
    if (cursor === null || seed === null) return;
    const [failure, page] = yield* attempt(
      open(issueCommentsEffect({ ...issueTarget(draft), Cursor: cursor })),
      ServerError,
    );
    // A refresh meanwhile starts the older comments again from its own cursor.
    if (olderCursor(draft) !== cursor || draft.Detail?.commentsCursor !== seed) return;
    if (failure) {
      yield* toastFailure("Older comments could not be read", failure);
      return;
    }
    const held = olderOf(draft)?.Comments ?? [];
    const seen = new Set(held.map((comment) => comment.id));
    draft.Older = {
      Seed: seed,
      Comments: [...page.comments.filter((comment) => !seen.has(comment.id)), ...held],
      NextCursor: page.nextCursor,
    };
  },
  { whileRunning: "ignore" },
);

export const setIssueSectionOpen = action(function* setIssueSectionOpen(
  draft: IIssuePanel,
  name: string,
  opened: boolean,
): ActionGenerator {
  draft.Opened[name] = opened;
});

/** Reads an issue that came on screen, unless it was read a moment ago. */
export function* showIssue(draft: IIssuePanel): ActionGenerator {
  // Another thread's tab, or another window, may have written on it since.
  if (!draft.Posting)
    draft.Written = (yield* storedIssueDraftEffect({ Key: issueDraftKey(draft) })) ?? {
      ...EMPTY_ISSUE_DRAFT,
    };
  if (yield* inFlight(loadIssue, draft)) return;
  const age = (yield* clockNowEffect()) - draft.ReadAt;
  if (draft.Detail === null || draft.Error !== undefined || age >= STALE_MS)
    yield* handOff(loadIssue(draft, false));
}
