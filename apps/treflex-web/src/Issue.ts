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

import {
  issueCommentsEffect,
  issueDetailEffect,
  type IIssueReference,
} from "./Infrastructure/issues";
import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";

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
  /** Sections and comments opened or folded by hand, by name. */
  Opened: Record<string, boolean>;
}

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
  Opened: {},
});

export const issueKey = ({ ProjectId, Tracker, Host, Scope, Key }: IIssueReference): string =>
  [ProjectId, Tracker, Host.toLowerCase(), Scope.toLowerCase(), Key.toLowerCase()].join(":");

const target = ({ EnvironmentId, Reference }: IIssuePanel) => ({
  EnvironmentId,
  Reference: { ...Reference },
});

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
      open(issueDetailEffect({ ...target(draft), Refresh: refresh })),
      ServerError,
    );
    if (failure) {
      draft.Error = failure.message;
      return;
    }
    delete draft.Error;
    draft.Detail = detail;
    draft.ReadAt = yield* clockNowEffect();
    if (refresh) draft.Older = null;
  },
  { whileRunning: "restart" },
);

export const loadOlderComments = action(
  function* loadOlderComments(draft: IIssuePanel): OpenGenerator {
    const cursor = olderCursor(draft);
    const seed = draft.Detail?.commentsCursor ?? null;
    if (cursor === null || seed === null) return;
    const [failure, page] = yield* attempt(
      open(issueCommentsEffect({ ...target(draft), Cursor: cursor })),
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
  if (yield* inFlight(loadIssue, draft)) return;
  const age = (yield* clockNowEffect()) - draft.ReadAt;
  if (draft.Detail === null || draft.Error !== undefined || age >= STALE_MS)
    yield* handOff(loadIssue(draft, false));
}
