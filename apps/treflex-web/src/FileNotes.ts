import type { ComposerContextId } from "@t3tools/contracts";
import { toKindScopedComposerContextId } from "@t3tools/shared/composerContextReferences";
import {
  buildReviewCommentContextRecord,
  FILE_COMMENT_SECTION_TITLE,
} from "@t3tools/shared/reviewCommentFormat";
import { action, type ActionGenerator } from "treflex";

import { isReviewComment, referencedRecords } from "./contextRecords";
import type { IFileNote, IFilePanel } from "./FilePanel";
import { randomId } from "./Infrastructure/randomId";
import { surfaceOf } from "./RightPanel";
import {
  addContextRecord,
  type IThreadSession,
  keepFile,
  replaceContextRecord,
} from "./ThreadSession";

// Follows EditableFileSurface in apps/web/src/components/files/FilePreviewPanel.tsx,
// fileCommentAnnotations.ts and buildFileReviewComment in apps/web/src/reviewCommentContext.ts.
// Stock holds its comments in the view; here they're the message's own records.

export interface IShownNote extends IFileNote {
  /** Still being written. */
  Draft: boolean;
}

/** Where an edit left a note's last line, or null when it took the line out. */
export interface INoteMove {
  Id: string;
  End: number | null;
}

export const newNoteId = (): string => toKindScopedComposerContextId("review-comment", randomId());

const sectionOf = (path: string) => `file:${path}`;

function recordOf(
  path: string,
  { Id, Start, End, Text }: Pick<IFileNote, "Id" | "Start" | "End" | "Text">,
  contents: string,
) {
  const lines = contents.split(/\r\n|\r|\n/, End).map((content, at) => ({
    content,
    change: "context" as const,
    oldLineNumber: null,
    newLineNumber: at + 1,
    oldPosition: at + 1,
    newPosition: at + 1,
  }));
  const end = Math.min(End, lines.length);
  return buildReviewCommentContextRecord(
    {
      sectionId: sectionOf(path),
      sectionTitle: FILE_COMMENT_SECTION_TITLE,
      filePath: path,
      lines,
      startIndex: Math.min(Start, end) - 1,
      endIndex: end - 1,
    },
    Text,
    Id as ComposerContextId,
  );
}

const commentsOn = (draft: IThreadSession, path: string) =>
  referencedRecords(draft.Draft, draft.Contexts).filter(
    (record) =>
      isReviewComment(record) && record.sectionId === sectionOf(path) && record.text !== "",
  );

/** The notes to draw in a file: the one being written, and the message's comments on it. */
export function shownNotes(session: IThreadSession, panel: IFilePanel): IShownNote[] {
  if (panel.Source.Kind !== "workspace") return [];
  const comments = commentsOn(session, panel.Source.Path)
    .filter((record) => !panel.LostNotes.includes(record.contextId))
    .flatMap((record) =>
      isReviewComment(record)
        ? [
            {
              Id: record.contextId,
              Start: record.startIndex + 1,
              End: record.endIndex + 1,
              Text: record.text,
              Draft: false,
            },
          ]
        : [],
    );
  return panel.Note === null ? comments : [...comments, { ...panel.Note, Draft: true }];
}

function fileTab(draft: IThreadSession, tab: string) {
  const held = surfaceOf(draft.Panels.Right, tab);
  return held?.Kind === "file" ? held.Panel : null;
}

/** Starts a note on lines of the file in `tab`. */
export const beginNote = action(function* beginNote(
  draft: IThreadSession,
  tab: string,
  note: Pick<IFileNote, "Id" | "Start" | "End">,
): ActionGenerator {
  const panel = fileTab(draft, tab);
  if (panel !== null) panel.Note = { ...note, Text: "" };
});

export const writeNote = action(
  function* writeNote(draft: IThreadSession, tab: string, text: string): ActionGenerator {
    const panel = fileTab(draft, tab);
    if (panel === null || panel.Note === null) return;
    panel.Note.Text = text;
    if (panel.Preview) yield* keepFile(draft, tab);
  },
  { redactArgs: true },
);

export const dropNote = action(function* dropNote(
  draft: IThreadSession,
  tab: string,
): ActionGenerator {
  const panel = fileTab(draft, tab);
  if (panel !== null) panel.Note = null;
});

/** Puts the note in the message, with its lines from `contents`. An empty one is a quote. */
export const finishNote = action(
  function* finishNote(
    draft: IThreadSession,
    tab: string,
    text: string,
    contents: string,
  ): ActionGenerator {
    const panel = fileTab(draft, tab);
    if (panel === null || panel.Note === null || panel.Source.Kind !== "workspace") return;
    const record = recordOf(panel.Source.Path, { ...panel.Note, Text: text }, contents);
    panel.Note = null;
    yield* addContextRecord(draft, record);
  },
  { redactArgs: true },
);

export const quoteLines = action(
  function* quoteLines(
    draft: IThreadSession,
    path: string,
    lines: Pick<IFileNote, "Start" | "End">,
    contents: string,
  ): ActionGenerator {
    yield* addContextRecord(
      draft,
      recordOf(path, { ...lines, Id: newNoteId(), Text: "" }, contents),
    );
  },
  { redactArgs: true },
);

/** Keeps the notes on their lines after an edit, and the message's copy of those lines current. */
export const moveNotes = action(
  function* moveNotes(
    draft: IThreadSession,
    tab: string,
    moves: readonly INoteMove[],
    contents: string,
  ): ActionGenerator {
    const panel = fileTab(draft, tab);
    if (panel === null || panel.Source.Kind !== "workspace") return;
    const { Note } = panel;
    const { Path } = panel.Source;
    const ends = new Map(moves.map((move) => [move.Id, move.End]));
    // Text being written outlives its line, unlike stock's.
    const noteEnd = Note === null ? undefined : ends.get(Note.Id);
    if (Note !== null && noteEnd != null) {
      Note.Start = Math.max(1, noteEnd - (Note.End - Note.Start));
      Note.End = noteEnd;
    }
    for (const record of commentsOn(draft, Path)) {
      if (!isReviewComment(record)) continue;
      const end = ends.get(record.contextId);
      if (end === undefined) continue;
      panel.LostNotes = panel.LostNotes.filter((id) => id !== record.contextId);
      if (end === null) {
        panel.LostNotes.push(record.contextId);
        continue;
      }
      const moved = recordOf(
        Path,
        {
          Id: record.contextId,
          Start: Math.max(1, end - (record.endIndex - record.startIndex)),
          End: end,
          Text: record.text,
        },
        contents,
      );
      if (moved.endIndex !== record.endIndex || moved.diff !== record.diff)
        yield* replaceContextRecord(draft, moved);
    }
  },
  { redactArgs: true },
);
