// Follows GuideExcerpt.logic.ts and excerptSlice in GuideExcerpt.tsx, in
// apps/web/src/components/pullRequest/guide.
import type { FileDiffContentsLoader, FileDiffMetadata, SelectionSide } from "@pierre/diffs";
import {
  type DiffRow,
  excerptExpansionOldContents,
  excerptRows,
  fileDiffRows,
  rowsToPatch,
} from "@t3tools/client-runtime/review-guide-tour";
import type { PullRequestReviewGuideExcerpt } from "@t3tools/contracts";

import { fileDiffPath, renderablePatch } from "./diffRendering";

export interface IExcerptSlice {
  FileDiff: FileDiffMetadata;
  Rows: readonly DiffRow[];
  /** How many of the file's diff lines there are, of which `Rows` are shown. */
  Total: number;
  /** The line numbers drawn on each side. */
  Drawn: Record<SelectionSide, ReadonlySet<number>>;
}

const numbers = (rows: readonly DiffRow[], side: "newLine" | "oldLine") =>
  new Set(rows.flatMap((row) => row[side] ?? []));

/** The part of a file's diff an excerpt shows, or null when the diff doesn't have its lines. */
export function excerptSlice(
  file: FileDiffMetadata,
  excerpt: PullRequestReviewGuideExcerpt,
): IExcerptSlice | null {
  const all = fileDiffRows(file);
  const rows = excerptRows(all, excerpt);
  const { path, side, start, end } = excerpt;
  const parsed = renderablePatch(
    rowsToPatch(path, file.prevName ?? fileDiffPath(file), rows),
    `pull-request-guide-excerpt:${path}:${side}:${start}-${end}`,
  );
  const FileDiff = parsed?.Kind === "files" ? parsed.Files[0] : undefined;
  if (FileDiff === undefined) return null;
  return {
    FileDiff,
    Rows: rows,
    Total: all.length,
    Drawn: { additions: numbers(rows, "newLine"), deletions: numbers(rows, "oldLine") },
  };
}

/**
 * Reads the lines around an excerpt, or null where there are none to show. The old side read
 * leaves out the file's other changes, which the excerpt's own patch doesn't know about.
 */
export function excerptLoader(
  excerpt: PullRequestReviewGuideExcerpt,
  file: FileDiffMetadata,
  rows: readonly DiffRow[],
  loadFile: FileDiffContentsLoader,
): FileDiffContentsLoader | null {
  if (file.type === "new" || file.type === "deleted") return null;
  if (rows.some((row) => row.hunk !== rows[0]?.hunk)) return null;
  return async () => {
    const loaded = await loadFile(file);
    const contents = excerptExpansionOldContents(loaded.newFile.contents, rows);
    if (contents === null) return loaded;
    const { side, start, end } = excerpt;
    return {
      newFile: loaded.newFile,
      oldFile: {
        name: loaded.oldFile?.name ?? loaded.newFile.name,
        contents,
        cacheKey: `${loaded.newFile.cacheKey ?? loaded.newFile.name}:excerpt:${side}:${start}-${end}`,
      },
    };
  };
}
