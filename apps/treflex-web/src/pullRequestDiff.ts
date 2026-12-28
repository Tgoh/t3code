// Follows the rules of PullRequestCodeTab.tsx, pullRequestDiff.logic.ts and
// pullRequestFilesViewed.logic.ts in apps/web/src/components/pullRequest, pullRequestDiffFold.ts in
// packages/client-runtime, and resolveDiffReviewAnchor in apps/web/src/reviewCommentContext.ts.
import type { FileDiffMetadata, SelectedLineRange, SelectionSide } from "@pierre/diffs/types";
import type {
  PullRequestDiffSide,
  PullRequestFileViewedState,
  PullRequestOmittedFileStat,
  PullRequestReviewPosition,
} from "@t3tools/contracts";
import { isTestChangedFile } from "@t3tools/shared/changedFileKind";
import type { DiffExcerptLine } from "@t3tools/shared/diffExcerpt";
import { unquoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
import {
  type PullRequestAnchorRange,
  pullRequestDiffPathMatches,
  resolvePullRequestAnchorRange,
} from "@t3tools/shared/pullRequestAnchor";

import { fileDiffRows, patchRows } from "./diffNoteRows";

/** A page of a pull request's changes. */
export interface IDiffSlice {
  /** What asked for it: null for the first. */
  Cursor: string | null;
  Patch: string;
  /** Some files' lines were left out. */
  Truncated: boolean;
  /** What asks for the page after it, or null for the last. */
  Next: string | null;
  Omitted: PullRequestOmittedFileStat[];
  /** On the first page: a file left out can be read by itself. */
  WithheldReadable: boolean;
}

/** The pages with one just read, which drops those after it when it changed: they were for the old one. */
export function withSlice(slices: readonly IDiffSlice[], slice: IDiffSlice): IDiffSlice[] | null {
  const at = slices.findIndex((held) => held.Cursor === slice.Cursor);
  if (at === -1) return [...slices, slice];
  if (JSON.stringify(slices[at]) === JSON.stringify(slice)) return null;
  return [...slices.slice(0, at), slice];
}

export const nextCursor = (slices: readonly IDiffSlice[]): string | null =>
  slices.at(-1)?.Next ?? null;

const EMPTY_FOLDS = { Override: null, Choices: {} };

interface IFoldGroup {
  /** Every file folded or unfolded at once, except those chosen since. */
  Override: "folded" | "expanded" | null;
  /** Files folded (true) or unfolded by hand, by path. */
  Choices: Record<string, boolean>;
}

/** Tests keep their own, so folding every file while tests are hidden leaves them as they were. */
export interface IDiffFolds {
  Source: IFoldGroup;
  Test: IFoldGroup;
}

export const getDefaultFolds = (): IDiffFolds => ({
  Source: { ...EMPTY_FOLDS, Choices: {} },
  Test: { ...EMPTY_FOLDS, Choices: {} },
});

const groupOf = (path: string) => (isTestChangedFile(path) ? "Test" : "Source");

export function isFolded(
  folds: IDiffFolds | undefined,
  path: string,
  held: {
    /** Files start folded, by the person's setting. */
    ByDefault: boolean;
    Viewed: boolean;
  },
): boolean {
  const group = folds?.[groupOf(path)] ?? EMPTY_FOLDS;
  const override = group.Override ?? (held.ByDefault ? "folded" : null);
  const chosen = (group.Choices as Record<string, boolean>)[path];
  return chosen ?? (override === null ? held.Viewed : override === "folded");
}

export function foldFile(folds: IDiffFolds, path: string, folded: boolean): void {
  folds[groupOf(path)].Choices[path] = folded;
}

/** Has a ticked file fold and an unticked one unfold, whatever was chosen for it before. */
export function foldAsViewed(
  folds: IDiffFolds,
  path: string,
  viewed: boolean,
  byDefault: boolean,
): void {
  const group = folds[groupOf(path)];
  if (group.Override === null && !byDefault) delete group.Choices[path];
  else group.Choices[path] = viewed;
}

/** `shownTests` are the tests on screen while the rest are hidden, or null when none are hidden. */
export function foldAll(
  folds: IDiffFolds,
  folded: boolean,
  shownTests: readonly string[] | null,
): void {
  const Override = folded ? "folded" : "expanded";
  folds.Source = { Override, Choices: {} };
  if (shownTests === null) folds.Test = { Override, Choices: {} };
  else for (const path of shownTests) folds.Test.Choices[path] = folded;
}

/** A tick pressed here, until a read could have seen it. */
export interface IViewedPress {
  Viewed: boolean;
  /** The file's version in the diff it was pressed on, when that names one. */
  Revision?: string;
  Press: number;
  State: "queued" | "sent" | "saved";
}

export interface IFilesViewed {
  /** Null until they're read. */
  States: Record<string, PullRequestFileViewedState> | null;
  Truncated: boolean;
  Error?: string;
  Pressed: Record<string, IViewedPress>;
  LastPress: number;
}

export const getDefaultViewed = (): IFilesViewed => ({
  States: null,
  Truncated: false,
  Pressed: {},
  LastPress: 0,
});

type IViewedMarks = Pick<IFilesViewed, "States" | "Pressed">;

export const isViewed = ({ States, Pressed }: IViewedMarks, path: string): boolean =>
  Pressed[path]?.Viewed ?? States?.[path] === "viewed";

/** Pushed to since it was ticked. */
export const isStale = ({ States, Pressed }: IViewedMarks, path: string): boolean =>
  Pressed[path] === undefined && States?.[path] === "dismissed";

export const countViewed = (held: IViewedMarks): number =>
  [...new Set([...Object.keys(held.States ?? {}), ...Object.keys(held.Pressed)])].filter((path) =>
    isViewed(held, path),
  ).length;

/** The files from the one last ticked to this one, or just this one. */
export function tickedRange(
  paths: readonly string[],
  path: string,
  last: string | null,
): readonly string[] {
  const at = paths.indexOf(path);
  if (at === -1) return [];
  const from = last === null ? -1 : paths.indexOf(last);
  if (from === -1) return [path];
  return paths.slice(Math.min(at, from), Math.max(at, from) + 1);
}

type IHunk = Pick<
  FileDiffMetadata["hunks"][number],
  "additionStart" | "additionCount" | "deletionStart" | "deletionCount"
>;

const holdsLine = (hunk: IHunk, side: PullRequestDiffSide, line: number): boolean =>
  side === "left"
    ? line >= hunk.deletionStart && line < hunk.deletionStart + hunk.deletionCount
    : line >= hunk.additionStart && line < hunk.additionStart + hunk.additionCount;

/** Whether a conversation on this line has somewhere to be drawn. */
export const isLineInDiff = (
  file: { hunks: readonly IHunk[] },
  side: PullRequestDiffSide,
  line: number,
): boolean => file.hunks.some((hunk) => holdsLine(hunk, side, line));

export const viewerSide = (side: PullRequestDiffSide): SelectionSide =>
  side === "left" ? "deletions" : "additions";

export interface IDiffPoint {
  Side: PullRequestDiffSide;
  Line: number;
}

export function positionPoint(position: PullRequestReviewPosition): IDiffPoint {
  switch (position.kind) {
    case "added":
      return { Side: "right", Line: position.newLine };
    case "deleted":
      return { Side: "left", Line: position.oldLine };
    case "context":
      return position.side === "left"
        ? { Side: "left", Line: position.oldLine }
        : { Side: "right", Line: position.newLine };
  }
}

/** Where a point is drawn: in one column an unchanged line has only its new side. */
export function drawnPoint(file: FileDiffMetadata, point: IDiffPoint, split: boolean): IDiffPoint {
  if (split || point.Side === "right") return point;
  const row = fileDiffRows(file).find((held) => held.oldLineNumber === point.Line);
  return row?.newLineNumber == null ? point : { Side: "right", Line: row.newLineNumber };
}

function rowAt(
  rows: readonly DiffExcerptLine[],
  line: number,
  side: SelectionSide | undefined,
): number {
  const onOld = () => rows.findIndex((row) => row.oldLineNumber === line);
  const onNew = () => rows.findIndex((row) => row.newLineNumber === line);
  if (side === "deletions") return onOld();
  const found = onNew();
  return found === -1 && side === undefined ? onOld() : found;
}

function positionOf(
  file: FileDiffMetadata,
  row: DiffExcerptLine | undefined,
  side: SelectionSide | undefined,
): PullRequestReviewPosition | null {
  if (row === undefined) return null;
  const { oldLineNumber: oldLine, newLineNumber: newLine } = row;
  if (oldLine === null) return newLine === null ? null : { kind: "added", newLine };
  if (newLine === null) return { kind: "deleted", oldLine };
  // A host refuses a whole review over one comment between the hunks.
  if (!isLineInDiff(file, "right", newLine)) return null;
  return { kind: "context", oldLine, newLine, side: side === "deletions" ? "left" : "right" };
}

const hunkOf = (file: FileDiffMetadata, position: PullRequestReviewPosition): number =>
  file.hunks.findIndex((hunk) =>
    position.kind === "deleted"
      ? holdsLine(hunk, "left", position.oldLine)
      : holdsLine(hunk, "right", position.newLine),
  );

export interface ILineAnchor {
  Position: PullRequestReviewPosition;
  /** The first line of a range, for a host that takes one. */
  StartPosition?: PullRequestReviewPosition;
}

/**
 * Where a comment on the picked lines goes, or null when a host would refuse it there. With
 * `ranged`, lines of one hunk keep their first line; otherwise it's on the line picked last.
 */
export function lineAnchor(
  file: FileDiffMetadata,
  range: SelectedLineRange,
  ranged: boolean,
): ILineAnchor | null {
  const rows = fileDiffRows(file);
  const endSide = range.endSide ?? range.side;
  const endAt = rowAt(rows, range.end, endSide);
  const last = positionOf(file, rows[endAt], endSide);
  if (last === null) return null;
  const startAt = rowAt(rows, range.start, range.side);
  const first = ranged ? positionOf(file, rows[startAt], range.side) : null;
  if (first === null || startAt === endAt) return { Position: last };
  const [start, end] = startAt < endAt ? [first, last] : [last, first];
  const hunk = hunkOf(file, end);
  return hunk !== -1 && hunkOf(file, start) === hunk
    ? { Position: end, StartPosition: start }
    : { Position: last };
}

/** Each file's part of a patch. A line of a hunk always starts with a marker, so never with `diff`. */
const patchBlocks = (patch: string): string[] =>
  patch.split(/^(?=diff --git )/mu).filter((block) => block.startsWith("diff --git "));

const withoutPrefix = (token: string): string =>
  unquoteGitPatchPath(token.replace(/\t$/u, "")).replace(/^[ab]\//u, "");

/** A file's path in the patch's own headers: the new one, or a deleted file's old one. */
function blockPath(block: string): string | null {
  const head = block.split(/^@@ /mu, 1)[0]!;
  const header = (name: string) => new RegExp(`^${name} (.+?)\\r?$`, "mu").exec(head)?.[1];
  const [before, after] = [header("---"), header("\\+\\+\\+")];
  const named = after === "/dev/null" ? before : after;
  if (named !== undefined) return withoutPrefix(named);
  const renamed = header("rename to") ?? header("copy to");
  if (renamed !== undefined) return unquoteGitPatchPath(renamed);
  // Without either, both names are the same, so each is half of what's left.
  const names = /^diff --git (.+?)\r?$/mu.exec(head)?.[1] ?? "";
  return names === "" ? null : withoutPrefix(names.slice((names.length + 1) / 2));
}

/** The files a set of pages holds lines or a header of. */
export const slicePaths = (slices: readonly IDiffSlice[]): ReadonlySet<string> =>
  new Set(slices.flatMap(({ Patch }) => patchBlocks(Patch).flatMap((b) => blockPath(b) ?? [])));

export interface ILinkedLines {
  Path: string;
  Range: SelectedLineRange | null;
}

/** The file and lines a link to a pull request's changes names, or null when no page here has it. */
export function linkedLines(
  slices: readonly IDiffSlice[],
  digest: string,
  range: PullRequestAnchorRange | null,
): ILinkedLines | null {
  for (const { Patch } of slices) {
    for (const block of patchBlocks(Patch)) {
      const Path = blockPath(block);
      if (Path === null || !pullRequestDiffPathMatches(digest, Path)) continue;
      if (range === null) return { Path, Range: null };
      const { start, side, end, endSide } = resolvePullRequestAnchorRange(range, (line) =>
        patchRows(block).some((row) => row.change === "delete" && row.oldLineNumber === line),
      );
      return {
        Path,
        Range: { start, side: viewerSide(side), end, endSide: viewerSide(endSide) },
      };
    }
  }
  return null;
}
