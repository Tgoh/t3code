import { action, type ActionGenerator, handOff } from "treflex";

import type { IFieldSubmit } from "./Dictation";
import { landedText } from "./dictationText";
import type { IEnvironment } from "./Environment";
import type { IPanelField, ITranscript } from "./Infrastructure/dictation";
import type { IIssuePanel } from "./Issue";
import { postIssueComment, writeOnIssue } from "./IssueWriting";
import type { IPullRequestPanel } from "./PullRequest";
import type { ILineDraft } from "./PullRequestCode";
import {
  addLineComment,
  editReply,
  postComment,
  sendReply,
  submitReview,
  writeLineComment,
  writeOnPullRequest,
} from "./PullRequestWriting";
import { issuesOf, pullRequestsOf } from "./RightPanel";

/** Tells a line comment from the next one begun in the same panel. */
export const linePart = ({ FileKey, Range }: Pick<ILineDraft, "FileKey" | "Range">): string =>
  JSON.stringify([FileKey, Range.side, Range.start, Range.endSide, Range.end]);

const tabbedPanels = ({ Local }: IEnvironment) => [
  ...Object.values(Local.ThreadSessions).map((session) => session.Panels.Right),
  ...[Local.IssuesPage, Local.PullRequestsPage].flatMap((page) => (page ? [page.Panel] : [])),
];

const issueIn = (draft: IEnvironment, id: string): IIssuePanel | undefined =>
  [...tabbedPanels(draft).flatMap(issuesOf), draft.Local.WorkflowsPage?.Issue].find(
    (panel) => panel?.$Id === id,
  ) ?? undefined;

const pullIn = (draft: IEnvironment, id: string): IPullRequestPanel | undefined =>
  [...tabbedPanels(draft).flatMap(pullRequestsOf), draft.Local.WorkflowsPage?.PullRequest].find(
    (panel) => panel?.$Id === id,
  ) ?? undefined;

/** What's in a comment box that's dictated into; null once it's gone. */
export function panelText(draft: IEnvironment, field: IPanelField): string | null {
  if (field.Kind === "issueComment") return issueIn(draft, field.PanelId)?.Written.Comment ?? null;
  const panel = pullIn(draft, field.PanelId);
  if (panel === undefined) return null;
  switch (field.Kind) {
    case "pullComment":
      return panel.Written.Comment;
    case "pullReview":
      return panel.Written.Review;
    case "reply": {
      const reply = panel.Code?.Replies[field.Part];
      return reply?.Open === true ? reply.Text : null;
    }
    case "lineComment": {
      const line = panel.Code?.Draft;
      return line != null && linePart(line) === field.Part ? line.Text : null;
    }
  }
}

/** Puts a transcript in its comment box, then sends the comment if that was waiting for it. */
export const applyPanelTranscript = action(
  function* applyPanelTranscript(
    draft: IEnvironment,
    field: IPanelField,
    spoken: ITranscript,
    submit: IFieldSubmit | null,
  ): ActionGenerator {
    const held = panelText(draft, field);
    const text = held === null ? null : landedText(held, spoken);
    if (text === null) return;
    if (field.Kind === "issueComment") {
      const issue = issueIn(draft, field.PanelId)!;
      yield* writeOnIssue(issue, { Comment: text });
      if (submit?.Kind === "issueComment") yield* handOff(postIssueComment(issue));
      return;
    }
    const panel = pullIn(draft, field.PanelId)!;
    switch (field.Kind) {
      case "pullComment":
        yield* writeOnPullRequest(panel, { Comment: text });
        if (submit?.Kind === "pullComment") yield* handOff(postComment(panel, submit.After));
        return;
      case "pullReview":
        yield* writeOnPullRequest(panel, { Review: text });
        if (submit?.Kind === "pullReview") yield* handOff(submitReview(panel, submit.Verdict));
        return;
      case "reply":
        yield* editReply(panel, field.Part, { Text: text });
        if (submit?.Kind === "reply") yield* handOff(sendReply(panel, field.Part));
        return;
      case "lineComment":
        yield* writeLineComment(panel, text);
        if (submit?.Kind === "lineComment") yield* handOff(addLineComment(panel, submit.Id));
    }
  },
  { redactArgs: true },
);
