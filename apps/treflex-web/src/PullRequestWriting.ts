// Follows PullRequestCommentForm.tsx, PullRequestReviewForm.tsx, PullRequestTitleEditor.tsx,
// PullRequestSummaryTab.tsx, PullRequestReactions.tsx, PullRequestResolveThreadButton.tsx and
// PullRequestReviewAnnotation.tsx in apps/web/src/components/pullRequest. The host sees everything
// here that's saved or sent.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type {
  PullRequestComment,
  PullRequestReactionContent,
  PullRequestReviewVerdict,
} from "@t3tools/contracts";
import { action, type ActionGenerator, attempt, handOff, open, type OpenGenerator } from "treflex";

import {
  type ILineComment,
  type IPullRequestDraft,
  storePullRequestDraftEffect,
} from "./Infrastructure/pullRequestDrafts";
import {
  commentOnPullRequestEffect,
  editPullRequestCommentEffect,
  reactOnPullRequestEffect,
  replyOnPullRequestEffect,
  resolvePullRequestThreadEffect,
  reviewPullRequestEffect,
  updatePullRequestEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { type IPullRequestPanel, pullRequestKey, pullRequestTarget } from "./PullRequest";
import { actOnPullRequest, headPin, readAgain } from "./PullRequestActions";
import type { ILineDraft } from "./PullRequestCode";
import { trimBody } from "./pullRequestConversation";
import { canSubmitReview, readableFailure } from "./pullRequestRules";

function* write(draft: IPullRequestPanel, written: Partial<IPullRequestDraft>): ActionGenerator {
  draft.Written = { ...draft.Written, ...written };
  yield* storePullRequestDraftEffect({
    Key: pullRequestKey(draft.Reference),
    Draft: { ...draft.Written },
  });
}

export const writeOnPullRequest = action(write);

export const openComposer = action(function* openComposer(
  draft: IPullRequestPanel,
  form: IPullRequestPanel["Composer"],
): ActionGenerator {
  draft.Composer = form;
});

export const pickVerdict = action(function* pickVerdict(
  draft: IPullRequestPanel,
  verdict: PullRequestReviewVerdict,
): ActionGenerator {
  draft.Verdict = verdict;
});

/** Sends the comment written, then closes or reopens the pull request when `after` says to. */
export const postComment = action(function* postComment(
  draft: IPullRequestPanel,
  after: "close" | "reopen" | null,
): OpenGenerator {
  const written = draft.Written.Comment;
  const body = trimBody(written);
  if (body === "" || draft.Posting !== null || draft.Acting !== null) return;
  draft.Posting = after ?? "comment";
  const [failure] = yield* attempt(
    open(commentOnPullRequestEffect({ ...pullRequestTarget(draft), Body: body })),
    ServerError,
  );
  draft.Posting = null;
  if (failure) {
    yield* toast({ Kind: "error", Title: "Could not post the comment" });
    return;
  }
  if (draft.Written.Comment === written) yield* write(draft, { Comment: "" });
  if (draft.Composer === "comment") draft.Composer = null;
  yield* readAgain(draft);
  if (after !== null) yield* handOff(actOnPullRequest(draft, { Action: after }));
});

export const submitReview = action(function* submitReview(
  draft: IPullRequestPanel,
  verdict: PullRequestReviewVerdict,
): OpenGenerator {
  const { Review: summary, Lines } = draft.Written;
  const summaryRequired = sourceControlClients
    .get(draft.Detail?.provider)
    .reviewSummaryRequired("request-changes");
  if (draft.Reviewing || !canSubmitReview(verdict, summary, Lines.length, summaryRequired)) return;
  const sent = new Set(Lines.map((comment) => comment.id));
  const comments = Lines.map(({ id: _id, ...comment }) => ({ ...comment }));
  draft.Reviewing = true;
  const [failure] = yield* attempt(
    open(
      reviewPullRequestEffect({
        ...pullRequestTarget(draft),
        Input: { ...headPin(draft), verdict, body: summary, comments },
      }),
    ),
    ServerError,
  );
  draft.Reviewing = false;
  if (failure)
    yield* toast({
      Kind: "error",
      Title: "The review could not be submitted",
      Description: readableFailure(
        failure.message,
        "The host refused the review. Your draft is still here to try again.",
      ),
    });
  else {
    // What was written while it was sent stays for the next one.
    yield* write(draft, {
      Lines: draft.Written.Lines.filter((comment) => !sent.has(comment.id)),
      ...(draft.Written.Review === summary ? { Review: "" } : {}),
    });
    if (draft.Composer === "review") draft.Composer = null;
    draft.Approved = verdict === "approve";
    yield* toast({
      Kind: "success",
      Title: verdict === "request-changes" ? "Changes requested" : "Review submitted",
    });
  }
  // A refusal usually means new commits, so show what the host has now.
  yield* readAgain(draft);
});

export const beginLineComment = action(function* beginLineComment(
  draft: IPullRequestPanel,
  comment: Omit<ILineDraft, "Text">,
): ActionGenerator {
  if (draft.Code !== null) draft.Code.Draft = { ...comment, Text: "" };
});

export const writeLineComment = action(function* writeLineComment(
  draft: IPullRequestPanel,
  text: string,
): ActionGenerator {
  if (draft.Code?.Draft != null) draft.Code.Draft.Text = text;
});

export const dropLineComment = action(function* dropLineComment(
  draft: IPullRequestPanel,
): ActionGenerator {
  if (draft.Code !== null) draft.Code.Draft = null;
});

/** Puts a comment on lines in the review, which sends it. */
export const addToReview = action(function* addToReview(
  draft: IPullRequestPanel,
  id: string,
  held: Pick<ILineDraft, "Path" | "OldPath" | "Position" | "StartPosition" | "Text">,
): ActionGenerator {
  if (held.Text.trim() === "") return;
  const comment: ILineComment = {
    id,
    path: held.Path,
    ...(held.OldPath === undefined ? {} : { oldPath: held.OldPath }),
    position: { ...held.Position },
    ...(held.StartPosition === undefined ? {} : { startPosition: { ...held.StartPosition } }),
    body: held.Text.trim(),
  };
  yield* write(draft, { Lines: [...draft.Written.Lines, comment] });
});

/** Puts the comment being written in the Code tab in the review. */
export const addLineComment = action(function* addLineComment(
  draft: IPullRequestPanel,
  id: string,
): ActionGenerator {
  const held = draft.Code?.Draft;
  if (held == null || held.Text.trim() === "") return;
  yield* addToReview(draft, id, held);
  draft.Code!.Draft = null;
});

export const removeLineComment = action(function* removeLineComment(
  draft: IPullRequestPanel,
  id: string,
): ActionGenerator {
  yield* write(draft, { Lines: draft.Written.Lines.filter((comment) => comment.id !== id) });
});

const NO_REPLY = { Text: "", Open: false, Sending: false };

/** Opens or closes the reply to a conversation, or puts what's typed in it. */
export const editReply = action(function* editReply(
  draft: IPullRequestPanel,
  threadId: string,
  reply: { Text?: string; Open?: boolean },
): ActionGenerator {
  if (draft.Code !== null)
    draft.Code.Replies[threadId] = { ...NO_REPLY, ...draft.Code.Replies[threadId], ...reply };
});

export const sendReply = action(function* sendReply(
  draft: IPullRequestPanel,
  threadId: string,
): OpenGenerator {
  const written = draft.Code?.Replies[threadId];
  if (written === undefined || written.Sending) return;
  const text = written.Text;
  const body = trimBody(text);
  if (body === "") return;
  written.Sending = true;
  const [failure] = yield* attempt(
    open(replyOnPullRequestEffect({ ...pullRequestTarget(draft), Input: { threadId, body } })),
    ServerError,
  );
  const reply = draft.Code?.Replies[threadId];
  if (reply !== undefined) reply.Sending = false;
  if (failure) {
    yield* toast({ Kind: "error", Title: "Reply could not be posted" });
    return;
  }
  // What was typed since wasn't sent.
  if (reply?.Text === text) delete draft.Code!.Replies[threadId];
  // The host doesn't return the reply, so the last page has to be readable again to show it.
  const loaded = draft.Code?.Loaded[threadId];
  if (loaded !== undefined)
    loaded.Next ??=
      draft.Activity?.reviewThreads.find((thread) => thread.id === threadId)?.nextCommentsCursor ??
      null;
  yield* readAgain(draft);
});

export const commentEdit = (id: string) => `comment:${id}`;

/** Opens an editor on `text`, or puts what's typed in it. */
export const editText = action(function* editText(
  draft: IPullRequestPanel,
  edit: string,
  text: string,
): ActionGenerator {
  if (draft.Edits[edit]?.Saving === true) return;
  draft.Edits[edit] = { Text: text, Saving: false };
});

export const cancelEdit = action(function* cancelEdit(
  draft: IPullRequestPanel,
  edit: string,
): ActionGenerator {
  if (draft.Edits[edit]?.Saving !== true) delete draft.Edits[edit];
});

export const saveTitle = action(function* saveTitle(draft: IPullRequestPanel): OpenGenerator {
  const title = draft.Edits.title?.Text.trim();
  if (title === undefined || draft.NewTitle !== null) return;
  delete draft.Edits.title;
  if (title === "" || title === draft.Detail?.title) return;
  draft.NewTitle = title;
  const [failure] = yield* attempt(
    open(updatePullRequestEffect({ ...pullRequestTarget(draft), Input: { title } })),
    ServerError,
  );
  draft.NewTitle = null;
  if (failure) {
    draft.Edits.title = { Text: title, Saving: false };
    yield* toast({
      Kind: "error",
      Title: "The title could not be saved",
      Description: readableFailure(failure.message, "The host refused the new title."),
    });
    return;
  }
  if (draft.Detail !== null) draft.Detail = { ...draft.Detail, title };
  yield* readAgain(draft);
});

/**
 * Saves the whole description. Ticking its boxes can start several saves at once, which the host
 * applies in order, so the last one is what stays shown until they've all been answered.
 */
export const saveDescription = action(function* saveDescription(
  draft: IPullRequestPanel,
  body: string,
): OpenGenerator {
  const editing = draft.Edits.description !== undefined;
  if (editing) {
    if (draft.NewBody !== null) return;
    draft.Edits.description = { Text: body, Saving: true };
  }
  draft.NewBody = { Text: body, Saves: (draft.NewBody?.Saves ?? 0) + 1 };
  const [failure] = yield* attempt(
    open(updatePullRequestEffect({ ...pullRequestTarget(draft), Input: { body } })),
    ServerError,
  );
  const { Text, Saves } = draft.NewBody ?? { Text: body, Saves: 1 };
  draft.NewBody = Saves > 1 ? { Text, Saves: Saves - 1 } : null;
  if (failure) yield* toast({ Kind: "error", Title: "Could not save the description" });
  if (editing) {
    if (failure) draft.Edits.description = { Text: body, Saving: false };
    else delete draft.Edits.description;
  }
  if (Saves > 1) return;
  if (!failure && draft.Detail !== null) draft.Detail = { ...draft.Detail, body: Text };
  yield* readAgain(draft);
});

export const saveComment = action(function* saveComment(
  draft: IPullRequestPanel,
  comment: Pick<PullRequestComment, "id" | "kind">,
): OpenGenerator {
  const edit = commentEdit(comment.id);
  const held = draft.Edits[edit];
  if (held === undefined || held.Saving || comment.kind === "review") return;
  const body = held.Text;
  draft.Edits[edit] = { Text: body, Saving: true };
  const [failure] = yield* attempt(
    open(
      editPullRequestCommentEffect({
        ...pullRequestTarget(draft),
        Input: { commentId: comment.id, kind: comment.kind, body },
      }),
    ),
    ServerError,
  );
  if (failure) {
    draft.Edits[edit] = { Text: body, Saving: false };
    yield* toast({ Kind: "error", Title: "Could not save the comment" });
    return;
  }
  delete draft.Edits[edit];
  // Reading the activity again doesn't reach the comments past its own.
  for (const { Comments } of Object.values(draft.Code?.Loaded ?? {}))
    for (const [at, held] of Comments.entries())
      if (held.id === comment.id) Comments[at] = { ...held, body };
  yield* readAgain(draft);
});

export const resolveConversation = action(function* resolveConversation(
  draft: IPullRequestPanel,
  threadId: string,
  resolved: boolean,
): OpenGenerator {
  if (draft.Resolving[threadId]) return;
  draft.Resolving[threadId] = true;
  const [failure] = yield* attempt(
    open(
      resolvePullRequestThreadEffect({
        ...pullRequestTarget(draft),
        Input: { threadId, resolved },
      }),
    ),
    ServerError,
  );
  delete draft.Resolving[threadId];
  if (failure) {
    yield* toast({ Kind: "error", Title: "The conversation could not be updated" });
    return;
  }
  yield* readAgain(draft);
});

/** Gives a reaction to a comment, or takes it back. */
export const reactToComment = action(function* reactToComment(
  draft: IPullRequestPanel,
  commentId: string,
  content: PullRequestReactionContent,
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
      reactOnPullRequestEffect({
        ...pullRequestTarget(draft),
        Input: { subjectId: commentId, content, reacted },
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
  yield* readAgain(draft);
});
