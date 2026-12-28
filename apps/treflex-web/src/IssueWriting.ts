// Follows IssueDetailPanel.tsx and IssueCommentComposer.tsx in apps/web/src/components/issue. The
// tracker sees everything here that's saved or sent.
import type { IssueReactionContent } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  handOff,
  open,
  type OpenGenerator,
  publishToNearest,
} from "treflex";

import { type IIssueDraft, storeIssueDraftEffect } from "./Infrastructure/issueDrafts";
import {
  commentOnIssueEffect,
  moveIssueEffect,
  reactOnIssueEffect,
  updateIssueEffect,
} from "./Infrastructure/issues";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import {
  EMPTY_ISSUE_DRAFT,
  type IIssuePanel,
  issueDraftKey,
  issueTarget,
  loadIssue,
} from "./Issue";
import { readableFailure } from "./pullRequestRules";

declare module "treflex" {
  interface MessageRegistry {
    /** The tracker took a change that a list of issues shows. */
    "Issue/Written": {};
  }
}

export type IIssueField = "title" | "body";

const refused = (title: string, failure: { message: string }) =>
  toast({
    Kind: "error",
    Title: title,
    Description: readableFailure(failure.message, "The tracker refused it."),
  });

function* write(draft: IIssuePanel, written: Partial<IIssueDraft>): ActionGenerator {
  draft.Written = { ...draft.Written, ...written };
  yield* storeIssueDraftEffect({ Key: issueDraftKey(draft), Draft: { ...draft.Written } });
}

function* taken(draft: IIssuePanel): ActionGenerator {
  yield* handOff(loadIssue(draft, false));
  yield* publishToNearest(draft, "Issue/Written");
}

export const writeOnIssue = action(function* writeOnIssue(
  draft: IIssuePanel,
  written: Partial<IIssueDraft>,
): ActionGenerator {
  if (!draft.Posting) yield* write(draft, written);
});

export const postIssueComment = action(function* postIssueComment(
  draft: IIssuePanel,
): OpenGenerator {
  const { Comment, Audience } = draft.Written;
  if (draft.Posting || Comment.trim() === "") return;
  draft.Posting = true;
  const [failure] = yield* attempt(
    open(
      commentOnIssueEffect({
        ...issueTarget(draft),
        Input: {
          body: Comment,
          ...(draft.Detail?.commentAudiences === true ? { audience: Audience } : {}),
        },
      }),
    ),
    ServerError,
  );
  draft.Posting = false;
  if (failure) {
    yield* refused("The comment could not be posted", failure);
    return;
  }
  yield* write(draft, EMPTY_ISSUE_DRAFT);
  yield* taken(draft);
});

/** Moves the issue to another of its tracker's states, which is how it's closed and reopened. */
export const moveIssue = action(function* moveIssue(
  draft: IIssuePanel,
  state: string,
): OpenGenerator {
  if (draft.Moving) return;
  draft.Moving = true;
  const [failure] = yield* attempt(
    open(moveIssueEffect({ ...issueTarget(draft), State: state })),
    ServerError,
  );
  draft.Moving = false;
  if (failure) yield* refused("The state could not be changed", failure);
  else yield* taken(draft);
});

/** Opens an editor on `text`, or puts what's typed in it. */
export const editIssue = action(function* editIssue(
  draft: IIssuePanel,
  field: IIssueField,
  text: string,
): ActionGenerator {
  if (draft.Edits[field]?.Saving !== true) draft.Edits[field] = { Text: text, Saving: false };
});

export const cancelIssueEdit = action(function* cancelIssueEdit(
  draft: IIssuePanel,
  field: IIssueField,
): ActionGenerator {
  if (draft.Edits[field]?.Saving !== true) delete draft.Edits[field];
});

export const saveIssueEdit = action(function* saveIssueEdit(
  draft: IIssuePanel,
  field: IIssueField,
): OpenGenerator {
  const edit = draft.Edits[field];
  if (edit === undefined || edit.Saving) return;
  const text = field === "title" ? edit.Text.trim() : edit.Text;
  if (text === draft.Detail?.[field] || (field === "title" && text === "")) {
    delete draft.Edits[field];
    return;
  }
  draft.Edits[field] = { Text: text, Saving: true };
  const [failure] = yield* attempt(
    open(updateIssueEffect({ ...issueTarget(draft), Input: { [field]: text } })),
    ServerError,
  );
  if (failure) {
    draft.Edits[field] = { Text: text, Saving: false };
    yield* refused("The issue could not be updated", failure);
    return;
  }
  delete draft.Edits[field];
  if (draft.Detail !== null) draft.Detail = { ...draft.Detail, [field]: text };
  yield* taken(draft);
});

/** Replaces the issue's whole set of labels or assignees, and says whether the tracker took it. */
export const replaceIssueSet = action(function* replaceIssueSet(
  draft: IIssuePanel,
  field: "labels" | "assignees",
  values: ReadonlyArray<string>,
): OpenGenerator<boolean> {
  const [failure] = yield* attempt(
    open(updateIssueEffect({ ...issueTarget(draft), Input: { [field]: [...values] } })),
    ServerError,
  );
  if (failure) yield* refused(`Could not change ${field}`, failure);
  else yield* taken(draft);
  return failure === null;
});

/** Gives a reaction to a comment, or takes it back. An empty `commentId` is the issue itself. */
export const reactToIssue = action(function* reactToIssue(
  draft: IIssuePanel,
  commentId: string,
  content: IssueReactionContent,
  reacted: boolean,
): OpenGenerator {
  const press = draft.LastReaction + 1;
  draft.LastReaction = press;
  const hold = (Saved: boolean) => {
    draft.Reacting[commentId] = {
      ...draft.Reacting[commentId],
      [content]: { Reacted: reacted, Saved, Press: press },
    };
  };
  hold(false);
  const [failure] = yield* attempt(
    open(
      reactOnIssueEffect({
        ...issueTarget(draft),
        Input: { content, reacted, ...(commentId === "" ? {} : { subjectId: commentId }) },
      }),
    ),
    ServerError,
  );
  const latest = draft.Reacting[commentId]?.[content]?.Press === press;
  if (failure) {
    if (latest) delete draft.Reacting[commentId]![content];
    yield* toast({ Kind: "error", Title: "The reaction could not be saved" });
    return;
  }
  if (latest) hold(true);
  yield* handOff(loadIssue(draft, false));
});
