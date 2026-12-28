// Follows diffModel, annotatedFiles and placedThreadIds in
// apps/web/src/components/pullRequest/PullRequestCodeTab.tsx.
import type { FileDiffMetadata } from "@pierre/diffs/types";
import { orderDiffFilesForReview } from "@t3tools/client-runtime/diff-file-order";
import type { PullRequestReviewThread } from "@t3tools/contracts";
import { hasCutLines } from "@t3tools/shared/diffCutLines";

import {
  diffLineStat,
  fileDiffEntries,
  fileDiffPath,
  gitPatch,
  type IFileDiffEntry,
} from "./diffRendering";
import type { IDiffMark, IPlacedMark } from "./DiffViewer";
import type { ILineComment } from "./Infrastructure/pullRequestDrafts";
import type { ILineDraft, IWithheldFile } from "./PullRequestCode";
import {
  drawnPoint,
  type IDiffPoint,
  type IDiffSlice,
  isLineInDiff,
  positionPoint,
  viewerSide,
} from "./pullRequestDiff";
import { hideWhitespaceChanges } from "./toolCallDiff";

/** Why a file has no lines: its host held them back, and asking for them by themselves went so. */
export type IWithheldState = "idle" | "loading" | "error" | "empty";

export interface IReviewFile {
  Entry: IFileDiffEntry;
  Path: string;
  /** The file with its whitespace changes. */
  Source: FileDiffMetadata;
  Stat: { additions: number; deletions: number } | null;
  Withheld: IWithheldState | null;
  /** Some of its lines are cut short. */
  Cut: boolean;
}

export interface IRawPatch {
  Reason: string;
  Text: string;
}

export interface IReviewFiles {
  Files: IReviewFile[];
  /** Pages that didn't read as a diff. */
  Raw: IRawPatch[];
  /** Part of the diff isn't here. */
  Partial: boolean;
}

interface IParsed {
  Files: { Shown: FileDiffMetadata; Source: FileDiffMetadata }[];
  Raw: IRawPatch | null;
}

function parse(patch: string, scope: string, hidesWhitespace: boolean): IParsed {
  const held = gitPatch(patch, scope);
  if (held === null) return { Files: [], Raw: null };
  if (held.Kind === "raw") return { Files: [], Raw: { Reason: held.Reason, Text: held.Text } };
  return {
    Files: held.Files.map((Source) => ({
      Source,
      Shown: hidesWhitespace ? hideWhitespaceChanges(Source) : Source,
    })),
    Raw: null,
  };
}

/** Reads the pages into files, parsing each patch once until its text or how it's shown changes. */
export function createReviewFiles() {
  let cache = new Map<string, IParsed>();
  return (
    slices: readonly IDiffSlice[],
    withheld: Record<string, IWithheldFile>,
    view: { HidesWhitespace: boolean; Scheme: string },
  ): IReviewFiles => {
    const next = new Map<string, IParsed>();
    const read = (patch: string, hidesWhitespace: boolean) => {
      const scope = `pull-request:${view.Scheme}:${hidesWhitespace}`;
      const key = `${scope}:${patch}`;
      const parsed = cache.get(key) ?? parse(patch, scope, hidesWhitespace);
      next.set(key, parsed);
      return parsed;
    };
    const pages = slices.map((slice) => read(slice.Patch, view.HidesWhitespace));
    const omitted = new Map(
      slices.flatMap((slice) => slice.Omitted.map((file) => [file.path, file] as const)),
    );
    const sources = new Map<FileDiffMetadata, FileDiffMetadata>();
    const cut = new Set<FileDiffMetadata>();
    const states = new Map<FileDiffMetadata, IWithheldState>();
    const files = pages.flatMap((page) =>
      page.Files.map(({ Shown, Source }) => {
        sources.set(Shown, Source);
        const path = fileDiffPath(Shown);
        if (Shown.hunks.length > 0) return Shown;
        const held = withheld[path];
        const patch = held?.Patch ?? null;
        // Cut lines can match up to the cut and differ after it, so nothing's hidden here.
        const own = patch === null ? undefined : read(patch, false).Files[0]?.Source;
        if (patch !== null && own !== undefined && own.hunks.length > 0) {
          sources.set(own, own);
          if (hasCutLines(patch)) cut.add(own);
          return own;
        }
        if (omitted.has(path)) {
          const state = () => {
            if (held === undefined) return "idle";
            if (held.Reading) return "loading";
            return held.Error === undefined ? "empty" : "error";
          };
          states.set(Shown, state());
        }
        return Shown;
      }),
    );
    cache = next;
    const Raw = pages.flatMap((page) => page.Raw ?? []);
    return {
      Files: fileDiffEntries(orderDiffFilesForReview(files, fileDiffPath), "git").map((Entry) => {
        const { FileDiff } = Entry;
        const Path = fileDiffPath(FileDiff);
        const Source = sources.get(FileDiff) ?? FileDiff;
        const counted = diffLineStat([Source]);
        const Stat =
          counted.additions === 0 && counted.deletions === 0 ? omitted.get(Path) : counted;
        return {
          Entry,
          Path,
          Source,
          Stat:
            Stat === undefined ? null : { additions: Stat.additions, deletions: Stat.deletions },
          Withheld: states.get(FileDiff) ?? null,
          Cut: cut.has(FileDiff),
        };
      }),
      Raw,
      Partial: Raw.length > 0 || slices.some((slice) => slice.Truncated),
    };
  };
}

/** What's drawn on a line: conversations, comments not sent yet and the one being written. */
export interface IReviewMark extends IDiffMark {
  Threads: string[];
  Pending: string[];
  Writing: boolean;
  /** Below the header: a changed image's address on its host, or why there are no lines. */
  Image?: string;
  Withheld?: { Path: string; State: IWithheldState };
}

export interface IPlacedReview {
  ByFile: Map<string, IPlacedMark<IReviewMark>[]>;
  /** The conversations drawn on a line. */
  Threads: Set<string>;
}

const headerMark = (
  key: string,
  held: Pick<IReviewMark, "Image" | "Withheld">,
): IPlacedMark<IReviewMark> => ({
  side: "additions",
  lineNumber: 0,
  metadata: { Key: `header:${key}`, Threads: [], Pending: [], Writing: false, ...held },
});

export function placeReview(
  files: readonly IReviewFile[],
  review: {
    /** All of them belong to the whole change, whose lines a commit's diff doesn't have. */
    Threads: readonly PullRequestReviewThread[];
    Pending: readonly ILineComment[];
    Draft: Pick<ILineDraft, "FileKey" | "Position"> | null;
    Split: boolean;
    ImageUrl: (file: IReviewFile) => string | null;
  },
): IPlacedReview {
  const placed: IPlacedReview = { ByFile: new Map(), Threads: new Set() };
  for (const file of files) {
    const { Key, FileDiff } = file.Entry;
    const groups = new Map<string, IPlacedMark<IReviewMark>>();
    const at = (point: IDiffPoint): IReviewMark => {
      const { Side, Line } = drawnPoint(FileDiff, point, review.Split);
      const key = `line:${Key}:${Side}:${Line}`;
      const group = groups.get(key) ?? {
        side: viewerSide(Side),
        lineNumber: Line,
        metadata: { Key: key, Threads: [], Pending: [], Writing: false },
      };
      groups.set(key, group);
      return group.metadata;
    };
    for (const thread of review.Threads) {
      if (thread.path !== file.Path || thread.line === null || placed.Threads.has(thread.id))
        continue;
      if (!isLineInDiff(FileDiff, thread.side, thread.line)) continue;
      at({ Side: thread.side, Line: thread.line }).Threads.push(thread.id);
      placed.Threads.add(thread.id);
    }
    for (const comment of review.Pending)
      if (comment.path === file.Path) at(positionPoint(comment.position)).Pending.push(comment.id);
    if (review.Draft?.FileKey === Key) at(positionPoint(review.Draft.Position)).Writing = true;
    const marks = [...groups.values()];
    const image = review.ImageUrl(file);
    if (image !== null) marks.push(headerMark(Key, { Image: image }));
    else if (file.Withheld !== null)
      marks.push(headerMark(Key, { Withheld: { Path: file.Path, State: file.Withheld } }));
    if (marks.length > 0) placed.ByFile.set(Key, marks);
  }
  return placed;
}
