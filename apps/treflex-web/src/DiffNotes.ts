import {
  COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS,
  type ReviewCommentContextRecord,
} from "@t3tools/contracts";
import { clampReviewCommentText } from "@t3tools/shared/reviewCommentFormat";
import { action, type ActionGenerator } from "treflex";

import { isReviewComment, referencedRecords } from "./contextRecords";
import { type IDiffNote, type IDiffPanel, isGitScope } from "./Diff";
import { movedRecord, patchRows } from "./diffNoteRows";
import { diffOf } from "./RightPanel";
import { addContextRecord, type IThreadSession, replaceContextRecord } from "./ThreadSession";

// Follows apps/web/src/components/diffs/AnnotatableCodeView.tsx. Stock holds the note being
// written in the view; here it's in the panel, and the rest are the message's own records.

/** The name stock gives a scope's comments, for the agent and to draw them only there. */
export function diffSectionId(
  panel: IDiffPanel,
  turns: readonly { TurnCount: number; RunId: string }[],
): string {
  switch (panel.Scope) {
    case "turn": {
      const run = turns.find((turn) => turn.TurnCount === panel.TurnCount)?.RunId;
      return `turn:${run ?? `${panel.ThreadId}:${panel.TurnCount}`}`;
    }
    case "tool-call":
      return `tool-call:${panel.ThreadId}:${panel.ToolCallId}`;
    case "commit":
      return `commit:${panel.Commit?.Sha}`;
    default:
      return panel.Scope;
  }
}

const isDiffComment = (record: ReviewCommentContextRecord, sectionId: string) =>
  record.sectionId === sectionId && (record.fenceLanguage ?? "diff") === "diff";

/** The message's comments on a scope's lines, and its quotes of them, which have no text. */
const commentsAndQuotes = (session: IThreadSession, sectionId: string) =>
  referencedRecords(session.Draft, session.Contexts)
    .filter(isReviewComment)
    .filter((record) => isDiffComment(record, sectionId));

/** The comments to draw under a scope's lines. */
export const diffComments = (
  session: IThreadSession,
  sectionId: string,
): ReviewCommentContextRecord[] =>
  commentsAndQuotes(session, sectionId).filter((record) => record.text.trim() !== "");

const repositoryOf = (panel: IDiffPanel) => (isGitScope(panel.Scope) ? panel.GitRepository : null);

/** The note being written, when it's on this scope's lines. */
export function diffNote(panel: IDiffPanel, sectionId: string): IDiffNote | null {
  const { Note } = panel;
  return Note?.Record.sectionId === sectionId && Note.Repository === repositoryOf(panel)
    ? Note
    : null;
}

export const beginDiffNote = action(
  function* beginDiffNote(
    draft: IDiffPanel,
    note: Pick<IDiffNote, "FileKey" | "Record">,
  ): ActionGenerator {
    draft.Note = { ...note, Repository: repositoryOf(draft), Text: "" };
  },
  { redactArgs: true },
);

export const writeDiffNote = action(
  function* writeDiffNote(draft: IDiffPanel, text: string): ActionGenerator {
    if (draft.Note !== undefined) draft.Note.Text = text;
  },
  { redactArgs: true },
);

export const dropDiffNote = action(function* dropDiffNote(draft: IDiffPanel): ActionGenerator {
  delete draft.Note;
});

/** Puts the note in the message, on the lines `record` says it's on now. An empty one is a quote. */
export const finishDiffNote = action(
  function* finishDiffNote(
    draft: IThreadSession,
    record: ReviewCommentContextRecord,
    text: string,
  ): ActionGenerator {
    const panel = diffOf(draft.Panels.Right);
    if (panel?.Note?.Record.contextId !== record.contextId) return;
    delete panel.Note;
    yield* addContextRecord(draft, {
      ...record,
      text: clampReviewCommentText(text.trim(), COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS),
    });
  },
  { redactArgs: true },
);

/** Keeps comments and quotes on their lines when a Git scope's patches are read again. */
export const followDiffNotes = action(function* followDiffNotes(
  draft: IThreadSession,
): ActionGenerator {
  const panel = diffOf(draft.Panels.Right);
  if (panel === null || !isGitScope(panel.Scope)) return;
  for (const record of commentsAndQuotes(draft, diffSectionId(panel, []))) {
    const patch = panel.Patches[record.filePath]?.Diff;
    if (patch == null) continue;
    const moved = movedRecord(patchRows(patch), record);
    if (moved.diff !== record.diff) yield* replaceContextRecord(draft, moved);
  }
});
