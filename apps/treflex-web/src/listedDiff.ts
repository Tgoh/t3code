import type { FileDiffMetadata } from "@pierre/diffs/types";

import type { IFilePatch } from "./Diff";
import { filePatchDiffs, unreadFileDiff } from "./diffRendering";
import type { IDiffFile } from "./Infrastructure/sourceControlEffects";

export interface IListedDiff {
  File: IDiffFile;
  /** The file's blocks, or one without lines while none have been read. */
  Blocks: FileDiffMetadata[];
  HasLines: boolean;
  Problem: "failed" | "truncated" | null;
}

interface IParsed {
  Key: string;
  Diff: string | null;
  Blocks: FileDiffMetadata[];
  HasLines: boolean;
}

/** Parses each listed file's patch once, until its patch or `scope` changes. */
export function createListedDiffs() {
  let cache = new Map<string, IParsed>();
  return (
    files: readonly IDiffFile[],
    patches: Record<string, IFilePatch>,
    scope: string,
  ): IListedDiff[] => {
    const next = new Map<string, IParsed>();
    const listed = files.map((file): IListedDiff => {
      const patch = patches[file.Path];
      const diff = patch?.Diff ?? null;
      const key = JSON.stringify([scope, file.PreviousPath, file.ChangeType]);
      let parsed = cache.get(file.Path);
      if (parsed?.Key !== key || parsed.Diff !== diff) {
        const blocks = diff === null ? [] : filePatchDiffs(file, diff, scope);
        parsed = {
          Key: key,
          Diff: diff,
          Blocks: blocks.length > 0 ? blocks : [unreadFileDiff(file)],
          HasLines: blocks.length > 0,
        };
      }
      next.set(file.Path, parsed);
      const failed = patch?.State === "failed" || (patch?.State === "read" && !parsed.HasLines);
      return {
        File: file,
        Blocks: parsed.Blocks,
        HasLines: parsed.HasLines,
        Problem: failed ? "failed" : patch?.Truncated ? "truncated" : null,
      };
    });
    cache = next;
    return listed;
  };
}
