import type { ComposerContextId } from "@t3tools/contracts";
import { toKindScopedComposerContextId } from "@t3tools/shared/composerContextReferences";
import {
  buildReviewCommentContextRecord,
  FILE_COMMENT_SECTION_TITLE,
} from "@t3tools/shared/reviewCommentFormat";
import { action, type ActionGenerator, type Id } from "treflex";

import { isReviewComment, referencedRecords } from "./contextRecords";
import type { IFileNote, IFilePanel } from "./FilePanel";
import { randomId } from "./Infrastructure/randomId";
import { fileSurfaceId } from "./RightPanel";
import {
  addContextRecord,
  filePanels,
  type IThreadSession,
  keepFile,
  replaceContextRecord,
} from "./ThreadSession";

// Follows EditableFileSurface in apps/web/src/components/files/FilePreviewPanel.tsx,
// fileCommentAnnotations.ts and buildFileReviewComment in apps/web/src/reviewCommentContext.ts.
// Stock holds its comments in the view; here they're the message's own records.

export interface IShownNote extends Omit<IFileNote, "Lines"> {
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

const LINE_BREAK = /\r\n|\r|\n/;

const linesAt = (contents: string, { Start, End }: Pick<IFileNote, "Start" | "End">) =>
  contents
    .split(LINE_BREAK, End)
    .slice(Start - 1)
    .join("\n");

/** Where a note's lines are in `file`: their nearest copy, or its line numbers if there's none. */
function placeIn(
  file: readonly string[],
  { Start, End, Lines }: Pick<IFileNote, "Start" | "End" | "Lines">,
): Pick<IFileNote, "Start" | "End"> {
  if (Lines === null) return { Start, End };
  const block = Lines.split("\n");
  const isAt = (start: number) =>
    start >= 1 && block.every((line, at) => file[start - 1 + at] === line);
  for (let away = 0; away < Math.max(Start, file.length); away += 1) {
    const found = [Start - away, Start + away].find(isAt);
    if (found !== undefined) return { Start: found, End: found + block.length - 1 };
  }
  return { Start, End };
}

function recordOf(
  path: string,
  { Id, Start, End, Text }: Pick<IFileNote, "Id" | "Start" | "End" | "Text">,
  contents: string,
) {
  const lines = contents.split(LINE_BREAK, End).map((content, at) => ({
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

/**
 * The notes to draw in a file showing `contents`: the one being written, and the message's
 * comments on it.
 */
export function shownNotes(
  session: IThreadSession,
  panel: IFilePanel,
  contents: string,
): IShownNote[] {
  if (panel.Source.Kind !== "workspace") return [];
  const comments = commentsOn(session, panel.Source.Path).filter(
    (record) => !panel.LostNotes.includes(record.contextId),
  );
  if (comments.length === 0 && panel.Note === null) return [];
  const file = contents.split(LINE_BREAK);
  const shown = comments.flatMap((record) => {
    if (!isReviewComment(record)) return [];
    const lines = { Start: record.startIndex + 1, End: record.endIndex + 1, Lines: record.diff };
    return [{ Id: record.contextId, ...placeIn(file, lines), Text: record.text, Draft: false }];
  });
  if (panel.Note === null) return shown;
  const { Id, Text } = panel.Note;
  return [...shown, { Id, ...placeIn(file, panel.Note), Text, Draft: true }];
}

// The side panel and the dialog can both hold one path, so a path wouldn't name the file.
const fileOpen = (draft: IThreadSession, id: Id<IFilePanel>) =>
  filePanels(draft).find((panel) => panel.$Id === id) ?? null;

/** Starts a note on lines of the open file `id`, which shows `contents`. */
export const beginNote = action(
  function* beginNote(
    draft: IThreadSession,
    id: Id<IFilePanel>,
    note: Pick<IFileNote, "Id" | "Start" | "End">,
    contents: string,
  ): ActionGenerator {
    const panel = fileOpen(draft, id);
    if (panel !== null) panel.Note = { ...note, Lines: linesAt(contents, note), Text: "" };
  },
  { redactArgs: true },
);

export const writeNote = action(
  function* writeNote(draft: IThreadSession, id: Id<IFilePanel>, text: string): ActionGenerator {
    const panel = fileOpen(draft, id);
    if (panel === null || panel.Note === null) return;
    panel.Note.Text = text;
    if (panel.Preview) yield* keepFile(draft, fileSurfaceId(panel.Source));
  },
  { redactArgs: true },
);

export const dropNote = action(function* dropNote(
  draft: IThreadSession,
  id: Id<IFilePanel>,
): ActionGenerator {
  const panel = fileOpen(draft, id);
  if (panel !== null) panel.Note = null;
});

/** Puts the note in the message, with its lines from `contents`. An empty one is a quote. */
export const finishNote = action(
  function* finishNote(
    draft: IThreadSession,
    id: Id<IFilePanel>,
    text: string,
    contents: string,
  ): ActionGenerator {
    const panel = fileOpen(draft, id);
    if (panel === null || panel.Note === null || panel.Source.Kind !== "workspace") return;
    const lines = placeIn(contents.split(LINE_BREAK), panel.Note);
    const record = recordOf(
      panel.Source.Path,
      { Id: panel.Note.Id, ...lines, Text: text },
      contents,
    );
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

/**
 * Keeps the notes on their lines after an edit of `base`, and the message's copy of those lines
 * current.
 */
export const moveNotes = action(
  function* moveNotes(
    draft: IThreadSession,
    id: Id<IFilePanel>,
    moves: readonly INoteMove[],
    contents: string,
    base: string,
  ): ActionGenerator {
    const panel = fileOpen(draft, id);
    if (panel === null || panel.Source.Kind !== "workspace") return;
    const { Note } = panel;
    const { Path } = panel.Source;
    const ends = new Map(moves.map((move) => [move.Id, move.End]));
    const noteEnd = Note === null ? undefined : ends.get(Note.Id);
    if (Note !== null && noteEnd === null) {
      // Text being written outlives its line, unlike stock's.
      Object.assign(Note, placeIn(base.split(LINE_BREAK), Note), { Lines: null });
    } else if (Note !== null && noteEnd !== undefined && noteEnd !== null) {
      Note.Start = Math.max(1, noteEnd - (Note.End - Note.Start));
      Note.End = noteEnd;
      Note.Lines = linesAt(contents, Note);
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
      const held = { Start: record.startIndex + 1, End: record.endIndex + 1, Lines: record.diff };
      const onItsLines = linesAt(base, placeIn(base.split(LINE_BREAK), held)) === record.diff;
      const drawn = recordOf(
        Path,
        {
          Id: record.contextId,
          Start: Math.max(1, end - (record.endIndex - record.startIndex)),
          End: end,
          Text: record.text,
        },
        contents,
      );
      // Its code went in a change on disk, or was too long to hold whole.
      const moved = onItsLines ? drawn : { ...drawn, diff: record.diff };
      if (moved.endIndex !== record.endIndex || moved.diff !== record.diff)
        yield* replaceContextRecord(draft, moved);
    }
  },
  { redactArgs: true },
);
