import type { FileDiffLoadedFiles, FileDiffMetadata } from "@pierre/diffs";

import { fileDiffPath } from "./diffRendering";
import type { IFileContents } from "./Infrastructure/sourceControlEffects";

// Follows apps/web/src/lib/diffFileContents.ts.

/** What `git diff -w` ignores: Unicode spaces and the byte-order mark are real changes. */
export const GIT_IGNORED_WHITESPACE = /[ \t\r\n]/g;

// Splits as Pierre's splitFileContents does, so line counts match its own.
function splitLines(contents: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let end = contents.indexOf("\n"); end !== -1; end = contents.indexOf("\n", start)) {
    lines.push(contents.slice(start, end + 1));
    start = end + 1;
  }
  if (start < contents.length) lines.push(contents.slice(start));
  return lines;
}

// `git diff -w` prints context lines from only one side.
const sameLine = (patchLine: string | undefined, fileLine: string | undefined): boolean =>
  patchLine !== undefined &&
  fileLine !== undefined &&
  (patchLine === fileLine ||
    patchLine.replace(GIT_IGNORED_WHITESPACE, "") === fileLine.replace(GIT_IGNORED_WHITESPACE, ""));

const sideEnd = (start: number, count: number): number => start - (count === 0 ? 0 : 1) + count;

function sideMatches(
  patchLines: readonly string[],
  patchIndex: number,
  fileLines: readonly string[],
  start: number,
  count: number,
): boolean {
  const fileIndex = sideEnd(start, count) - count;
  for (let offset = 0; offset < count; offset += 1)
    if (!sameLine(patchLines[patchIndex + offset], fileLines[fileIndex + offset])) return false;
  return true;
}

function reproducesPatch(fileDiff: FileDiffMetadata, contents: IFileContents): boolean {
  const lastHunk = fileDiff.hunks.at(-1);
  if (lastHunk === undefined) return true;
  const oldLines = splitLines(contents.Old);
  const newLines = splitLines(contents.New);
  return (
    fileDiff.hunks.every(
      (hunk) =>
        sideMatches(
          fileDiff.deletionLines,
          hunk.deletionLineIndex,
          oldLines,
          hunk.deletionStart,
          hunk.deletionCount,
        ) &&
        sideMatches(
          fileDiff.additionLines,
          hunk.additionLineIndex,
          newLines,
          hunk.additionStart,
          hunk.additionCount,
        ),
    ) &&
    oldLines.length - sideEnd(lastHunk.deletionStart, lastHunk.deletionCount) ===
      newLines.length - sideEnd(lastHunk.additionStart, lastHunk.additionCount)
  );
}

/**
 * A file's two sides as Pierre takes them to show the lines between hunks, or null when they've
 * changed since the patch was read: Pierre trusts the hunks' positions, so it would draw the wrong
 * lines or throw.
 */
export function expandedFiles(
  fileDiff: FileDiffMetadata,
  contents: IFileContents,
): FileDiffLoadedFiles | null {
  const name = fileDiffPath(fileDiff);
  const key = fileDiff.cacheKey ?? name;
  const newFile = { name, contents: contents.New, cacheKey: `${key}:new` };
  if (fileDiff.type === "rename-pure") return { oldFile: null, newFile };
  if (!reproducesPatch(fileDiff, contents)) return null;
  return {
    oldFile: {
      name: fileDiff.prevName ?? name,
      contents: contents.Old,
      cacheKey: `${key}:old`,
    },
    newFile,
  };
}
