import type { FileTreeBatchOperation } from "@pierre/trees";

// Follows apps/web/src/components/files/fileTreePathReconciliation.ts. A folder's path here ends
// in a slash, as Pierre's tree has it.

// A batched change reworks its folder's siblings, while a rebuild reworks every path. Stock
// measured a rebuild winning somewhere between 200 and 500 changes on flat folders of 50,000 and
// 332,000 entries.
const REBUILD_COST_IN_FOLDER_CHANGES = 300;

function parentOf(path: string): string {
  const end = path.endsWith("/") ? path.length - 1 : path.length;
  return path.slice(0, Math.max(0, path.lastIndexOf("/", end - 1)));
}

function countByParent(paths: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const parent = parentOf(path);
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  return counts;
}

const depth = (path: string) => path.split("/").filter(Boolean).length;
const byDepth = (paths: readonly string[]) =>
  paths
    .map((path) => ({ path, depth: depth(path) }))
    .sort((left, right) => left.depth - right.depth)
    .map((held) => held.path);

function insideRemoved(path: string, removed: ReadonlySet<string>): boolean {
  for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1))
    if (removed.has(path.slice(0, slash + 1))) return true;
  return false;
}

/** The changes that turn one listing into the next, each folder before what is in it. */
export function treePathUpdates(
  previous: readonly string[],
  next: readonly string[],
): FileTreeBatchOperation[] {
  const held = new Set(previous);
  const wanted = new Set(next);
  const removedFolders = new Set<string>();
  const updates: FileTreeBatchOperation[] = [];
  for (const path of byDepth(previous.filter((held) => !wanted.has(held)))) {
    if (insideRemoved(path, removedFolders)) continue;
    const folder = path.endsWith("/");
    updates.push({ type: "remove", path, ...(folder ? { recursive: true } : {}) });
    if (folder) removedFolders.add(path);
  }
  for (const path of byDepth(next.filter((wanted) => !held.has(wanted))))
    updates.push({ type: "add", path });
  return updates;
}

export function rebuildsTree(
  previous: readonly string[],
  next: readonly string[],
  updates: readonly FileTreeBatchOperation[],
): boolean {
  if (updates.length <= REBUILD_COST_IN_FOLDER_CHANGES) return false;
  const before = countByParent(previous);
  const after = countByParent(next);
  let work = 0;
  for (const update of updates) {
    if (update.type === "move") continue;
    const parent = parentOf(update.path);
    work += Math.max(before.get(parent) ?? 0, after.get(parent) ?? 0);
  }
  return work > REBUILD_COST_IN_FOLDER_CHANGES * Math.max(previous.length, next.length);
}
