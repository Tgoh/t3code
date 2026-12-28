import type { FileDiffLoadedFiles, FileDiffMetadata } from "@pierre/diffs";
import { useDispatch } from "treflex-solid";

import { expandedFiles } from "./diffFileContents";
import { fileDiffPath } from "./diffRendering";
import { readDiffFile } from "./PullRequestCode";
import { usePage } from "./PullRequestParts";
import { toastManager } from "./ui/toastStore";

/** Says why the lines between a file's hunks can't be shown, and fails Pierre's read of them. */
export function failExpanding(reason: string): never {
  toastManager.add({ type: "error", title: "Couldn't expand the diff", description: reason });
  throw new Error(reason);
}

/** Reads a file of the pull request whole, in one commit or in all of it. */
export function useExpandFile() {
  const { panel } = usePage();
  const dispatch = useDispatch();
  return async (
    fileDiff: FileDiffMetadata,
    commit: string | null,
  ): Promise<FileDiffLoadedFiles> => {
    const newPath = fileDiffPath(fileDiff);
    const file = { changeType: fileDiff.type, oldPath: fileDiff.prevName ?? newPath, newPath };
    const contents = await dispatch(readDiffFile, panel().$Id, file, commit);
    if (contents === undefined) throw new Error("The diff closed before its file was read.");
    if ("Error" in contents) return failExpanding(contents.Error);
    return (
      expandedFiles(fileDiff, contents) ??
      failExpanding("This file changed since the diff was loaded. Refresh the diff to expand it.")
    );
  };
}
