import type { FileDiffMetadata, SelectedLineRange, SelectionSide } from "@pierre/diffs/types";
import type { ComposerContextId, ReviewCommentContextRecord } from "@t3tools/contracts";
import { sanitizeComposerContextLabel } from "@t3tools/shared/composerContextReferences";
import {
  DIFF_EXCERPT_TRUNCATION_MARKER,
  type DiffExcerptLine,
  findDiffExcerpt,
} from "@t3tools/shared/diffExcerpt";
import { buildReviewCommentContextRecord } from "@t3tools/shared/reviewCommentFormat";

// Follows the diff half of apps/web/src/reviewCommentContext.ts.

type IRows = readonly DiffExcerptLine[];

interface IRowSpan {
  startIndex: number;
  endIndex: number;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** A side with no lines names the line before the hunk. */
const firstLine = (start: number, count: number) => (count === 0 ? start + 1 : start);

const withoutBreak = (line: string) => line.replace(/\r?\n$|\r$/, "");

/** The rows of one file's patch, or of the lines a comment quotes. */
export function patchRows(patch: string): DiffExcerptLine[] {
  const rows: DiffExcerptLine[] = [];
  let [oldLine, newLine, oldLeft, newLeft] = [0, 0, 0, 0];
  for (const line of patch.split("\n")) {
    if (oldLeft <= 0 && newLeft <= 0) {
      const hunk = HUNK.exec(line);
      if (hunk === null) continue;
      oldLeft = Number(hunk[2] ?? 1);
      newLeft = Number(hunk[4] ?? 1);
      oldLine = firstLine(Number(hunk[1]), oldLeft);
      newLine = firstLine(Number(hunk[3]), newLeft);
      continue;
    }
    const marker = line[0] ?? " ";
    if (marker !== " " && marker !== "+" && marker !== "-") continue;
    const [isOld, isNew] = [marker !== "+", marker !== "-"];
    rows.push({
      change: marker === "+" ? "add" : marker === "-" ? "delete" : "context",
      oldLineNumber: isOld ? oldLine : null,
      newLineNumber: isNew ? newLine : null,
      oldPosition: oldLine,
      newPosition: newLine,
      content: withoutBreak(line.slice(1)),
    });
    if (isOld) [oldLine, oldLeft] = [oldLine + 1, oldLeft - 1];
    if (isNew) [newLine, newLeft] = [newLine + 1, newLeft - 1];
  }
  return rows;
}

function rowsOf(fileDiff: FileDiffMetadata): DiffExcerptLine[] {
  const rows: DiffExcerptLine[] = [];
  const { additionLines, deletionLines, isPartial } = fileDiff;
  let [oldLine, newLine] = [1, 1];
  const push = (change: DiffExcerptLine["change"], content: string | undefined) => {
    const [isOld, isNew] = [change !== "add", change !== "delete"];
    rows.push({
      change,
      oldLineNumber: isOld ? oldLine : null,
      newLineNumber: isNew ? newLine : null,
      oldPosition: oldLine,
      newPosition: newLine,
      content: withoutBreak(content ?? ""),
    });
    if (isOld) oldLine += 1;
    if (isNew) newLine += 1;
  };
  const pushUnchanged = (count: number) => {
    for (let at = 0; at < count; at += 1) push("context", additionLines[newLine - 1]);
  };
  for (const hunk of fileDiff.hunks) {
    const oldStart = firstLine(hunk.deletionStart, hunk.deletionCount);
    const newStart = firstLine(hunk.additionStart, hunk.additionCount);
    if (!isPartial) pushUnchanged(Math.min(oldStart - oldLine, newStart - newLine));
    [oldLine, newLine] = [oldStart, newStart];
    let [oldAt, newAt] = [hunk.deletionLineIndex, hunk.additionLineIndex];
    for (const part of hunk.hunkContent) {
      if (part.type === "context") {
        for (let at = 0; at < part.lines; at += 1)
          push("context", additionLines[newAt + at] ?? deletionLines[oldAt + at]);
        oldAt += part.lines;
        newAt += part.lines;
        continue;
      }
      for (let at = 0; at < part.deletions; at += 1) push("delete", deletionLines[oldAt + at]);
      for (let at = 0; at < part.additions; at += 1) push("add", additionLines[newAt + at]);
      oldAt += part.deletions;
      newAt += part.additions;
    }
  }
  if (!isPartial)
    pushUnchanged(Math.min(deletionLines.length - oldLine + 1, additionLines.length - newLine + 1));
  return rows;
}

const rowCache = new WeakMap<FileDiffMetadata["hunks"], { Lines: string[]; Rows: IRows }>();

/** A file's rows in stacked order, with the lines between its hunks once those have been read. */
export function fileDiffRows(fileDiff: FileDiffMetadata): IRows {
  // Pierre puts the lines it reads for an expansion into the same object.
  const held = rowCache.get(fileDiff.hunks);
  if (held?.Lines === fileDiff.additionLines) return held.Rows;
  const rows = rowsOf(fileDiff);
  rowCache.set(fileDiff.hunks, { Lines: fileDiff.additionLines, Rows: rows });
  return rows;
}

function rowIndex(rows: IRows, line: number, side: SelectionSide | undefined): number {
  const onSide = (key: "oldLineNumber" | "newLineNumber") =>
    rows.findIndex((row) => row[key] === line);
  const [first, second] =
    side === "deletions"
      ? (["oldLineNumber", "newLineNumber"] as const)
      : (["newLineNumber", "oldLineNumber"] as const);
  const found = onSide(first);
  return found === -1 ? onSide(second) : found;
}

// Follows `reviewCommentContextLabel` in apps/web/src/lib/composerContextRecords.ts: the shared
// builder's own label is `a.ts +4`.
function build(
  ...args: Required<Parameters<typeof buildReviewCommentContextRecord>>
): ReviewCommentContextRecord {
  const record = buildReviewCommentContextRecord(...args);
  const range = /^([+-]?)(\d+)(?: to \1(\d+))?$/.exec(record.rangeLabel);
  if (range === null) return record;
  const [, marker, start, end] = range;
  const name = record.filePath.split(/[\\/]/).at(-1) ?? record.filePath;
  const lines = `L${start}${end === undefined ? "" : ` to L${end}`}`;
  return {
    ...record,
    label: sanitizeComposerContextLabel(
      `${name} ${lines}${marker === "-" ? " (before)" : ""}`,
      "review-comment",
    ),
  };
}

/** What a comment on `range` carries, or null when its lines aren't in the diff. */
export function noteRecord(
  rows: IRows,
  range: SelectedLineRange,
  note: { Id: string; SectionId: string; SectionTitle: string; Path: string },
): ReviewCommentContextRecord | null {
  const start = rowIndex(rows, range.start, range.side);
  const end = rowIndex(rows, range.end, range.endSide ?? range.side);
  if (start === -1 || end === -1) return null;
  return build(
    {
      sectionId: note.SectionId,
      sectionTitle: note.SectionTitle,
      filePath: note.Path,
      lines: rows,
      startIndex: Math.min(start, end),
      endIndex: Math.max(start, end),
    },
    "",
    note.Id as ComposerContextId,
  );
}

type IQuoted = Pick<ReviewCommentContextRecord, "diff" | "startIndex" | "endIndex">;

/** Where the quoted lines are now, preferring where they were over a nearer copy. */
function findQuote(rows: IRows, quoted: IQuoted): IRowSpan | null {
  const first = patchRows(quoted.diff)[0];
  const held =
    first === undefined
      ? -1
      : rows.findIndex(
          (row) => row.oldPosition === first.oldPosition && row.newPosition === first.newPosition,
        );
  return findDiffExcerpt(
    rows,
    quoted.diff,
    held === -1 ? quoted.startIndex : held,
    quoted.endIndex - quoted.startIndex + 1,
  );
}

/** The comment moved to the lines it quotes in a refreshed diff, or as it was when they're gone. */
export function movedRecord(
  rows: IRows,
  record: ReviewCommentContextRecord,
): ReviewCommentContextRecord {
  const found = findQuote(rows, record);
  return found === null
    ? record
    : build(
        {
          sectionId: record.sectionId,
          sectionTitle: record.sectionTitle,
          filePath: record.filePath,
          lines: rows,
          ...found,
        },
        record.text,
        record.contextId,
      );
}

function pointOf(row: DiffExcerptLine): { line: number; side: SelectionSide } {
  return row.newLineNumber === null
    ? { line: row.oldLineNumber ?? row.oldPosition, side: "deletions" }
    : { line: row.newLineNumber, side: "additions" };
}

export type INoteRange = Required<SelectedLineRange>;

/**
 * The lines to draw a note under. Once its own lines are gone, that's their old line number if it
 * shows, and with `always` the row nearest it.
 */
export function noteRange(rows: IRows, quoted: IQuoted, always: boolean): INoteRange | null {
  const span = findQuote(rows, quoted) ?? staleSpan(rows, quoted, always);
  const [first, last] = [rows[span?.startIndex ?? -1], rows[span?.endIndex ?? -1]];
  if (first === undefined || last === undefined) return null;
  const [start, end] = [pointOf(first), pointOf(last)];
  return { start: start.line, side: start.side, end: end.line, endSide: end.side };
}

function staleSpan(rows: IRows, quoted: IQuoted, always: boolean): IRowSpan | null {
  const last = patchRows(quoted.diff.replace(DIFF_EXCERPT_TRUNCATION_MARKER, "")).at(-1);
  if (last === undefined) return null;
  const { line, side } = pointOf(last);
  const key = side === "deletions" ? "oldLineNumber" : "newLineNumber";
  let at = rows.findIndex((row) => row[key] === line);
  if (at === -1 && always) {
    const away = (row: DiffExcerptLine) => Math.abs(row.newPosition - last.newPosition);
    for (const [index, row] of rows.entries())
      if (at === -1 || away(row) < away(rows[at]!)) at = index;
  }
  return at === -1 ? null : { startIndex: at, endIndex: at };
}
