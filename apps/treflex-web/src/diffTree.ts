import type { FileDiffMetadata } from "@pierre/diffs/types";
import type { FileTreeSortComparator, GitStatus } from "@pierre/trees";

import { fileDiffPath } from "./diffRendering";

// Follows apps/web/src/components/diffs/diffFileTree.logic.ts.

export interface IDiffTreeFile {
  Path: string;
  Status: GitStatus;
}

const STATUS: Record<FileDiffMetadata["type"], GitStatus> = {
  new: "added",
  deleted: "deleted",
  "rename-pure": "renamed",
  "rename-changed": "renamed",
  change: "modified",
};

/** Each path once, as modified when its blocks disagree. */
export function diffTreeFiles(files: readonly FileDiffMetadata[]): IDiffTreeFile[] {
  const statuses = new Map<string, GitStatus>();
  for (const file of files) {
    const path = fileDiffPath(file);
    const status = STATUS[file.type];
    const held = statuses.get(path);
    statuses.set(path, held === undefined || held === status ? status : "modified");
  }
  return [...statuses].map(([Path, Status]) => ({ Path, Status }));
}

export const sameTreeFiles = (a: readonly IDiffTreeFile[], b: readonly IDiffTreeFile[]): boolean =>
  a.length === b.length &&
  a.every((file, index) => file.Path === b[index]!.Path && file.Status === b[index]!.Status);

/** Every folder the paths sit in, ending in a slash as Pierre's tree has it. */
export function foldersOf(paths: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const path of paths)
    for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1))
      folders.add(path.slice(0, slash + 1));
  return [...folders];
}

/**
 * The paths as Pierre's tree can hold them. It has no room for a file and a folder with one name,
 * as when a commit turns one into the other, so that file's name gets an invisible suffix.
 */
export function treeNames(paths: readonly string[]) {
  const folders = new Set(foldersOf(paths));
  const taken = new Set(paths);
  const realPaths = new Map<string, string>();
  const names = paths.map((path) => {
    if (!folders.has(`${path}/`)) return path;
    let name = path;
    do name += "\u200b";
    while (taken.has(name));
    realPaths.set(name, path);
    return name;
  });
  return {
    Folders: [...folders],
    Names: names,
    pathOf: (name: string) => realPaths.get(name) ?? name,
  };
}

/** Orders the tree as the diff lists its files, each folder where its first file is. */
export function listedOrder(names: readonly string[]): FileTreeSortComparator {
  const positions = new Map<string, number>();
  names.forEach((name, index) => {
    positions.set(name, index);
    for (let slash = name.indexOf("/"); slash !== -1; slash = name.indexOf("/", slash + 1)) {
      const folder = name.slice(0, slash + 1);
      if (!positions.has(folder)) positions.set(folder, index);
    }
  });
  const position = (path: string) => positions.get(path) ?? Number.MAX_SAFE_INTEGER;
  return (left, right) =>
    position(left.path) - position(right.path) ||
    left.depth - right.depth ||
    left.path.localeCompare(right.path);
}
