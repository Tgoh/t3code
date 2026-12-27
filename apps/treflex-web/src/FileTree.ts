import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  entity,
  handOff,
  open,
  type OpenGenerator,
  parallelSettled,
  select,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  type IFileEntry,
  type IProjectEntries,
  listEntriesEffect,
  searchEntriesEffect,
} from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { rememberedFoldersEffect, rememberFoldersEffect } from "./Infrastructure/fileTreeMemory";
import { ServerError } from "./Infrastructure/serverError";
import { type IRightPanel, type IShownTree, shownTree } from "./RightPanel";

// Follows useDirectoryEntries.ts, fileTreeExpansion.ts, loadFileAncestors.ts and FileBrowserPanel.tsx
// in apps/web/src/components/files. Folder paths here have no trailing slash, and the root is "".

export interface IFolder {
  /** Null until its first listing lands. */
  Entries: IFileEntry[] | null;
  Error: string | null;
  /** A refresh hasn't read it again yet; `revalidateFolders` does once its rows are on screen. */
  Stale: boolean;
  /** The read that is out. */
  Reading: number | null;
  /** A refresh arrived during a read, which may have missed the change behind it. */
  Again: boolean;
}

/** The folder browser of one root folder. */
export interface IFileTree extends Entity<IFileTree> {
  EnvironmentId: string;
  Root: string;
  /** The root is a folder outside the workspace, where only listed folders are searched. */
  Host: boolean;
  Folders: Record<string, IFolder>;
  /** Counts the reads started, which names each one. */
  Reads: number;
  Expanded: Record<string, true>;
  /** Folders just opened, with how many only-child folders may still open below each. */
  Opening: Record<string, number>;
  /** Folders listed from now on open too. */
  ExpandAll: boolean;
  Query: string;
  Searching: boolean;
  Hits: IFileEntry[];
  HitsTruncated: boolean;
  SearchError: string | null;
  /** Counts the refreshes, each of which has the rows on screen report their folders again. */
  Refreshes: number;
  /** The workspace changed while the tree was off screen, so its next showing refreshes it. */
  Stale: boolean;
  /** Names the reveal last done, so that a refresh doesn't open folders the person closed. */
  Revealed: string | null;
}

export default createProvider<IFileTree>("FileTree");

// A symlink to its own parent lists itself as an only child without end.
const MAX_FOLDERS_OPENED_WITH_PARENT = 16;
const SEARCH_DEBOUNCE_MS = 120;
const SEARCH_LIMIT = 200;
const FOLDERS_READ_TOGETHER = 48;

export const parentFolder = (path: string): string =>
  path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The folders above a path, from the root's child down. */
export function ancestorFolders(path: string): string[] {
  const segments = path.split("/");
  return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join("/"));
}

const memoryRoot = (tree: IFileTree) => `${tree.EnvironmentId}:${tree.Root}`;

export function* newFileTree(
  environmentId: string,
  root: string,
  host: boolean,
): ActionGenerator<IFileTree> {
  const remembered = yield* rememberedFoldersEffect({ Root: `${environmentId}:${root}` });
  return yield* entity<IFileTree>({
    EnvironmentId: environmentId,
    Root: root,
    Host: host,
    Folders: {},
    Reads: 0,
    Expanded: Object.fromEntries(remembered.map((path) => [path, true] as const)),
    Opening: {},
    ExpandAll: false,
    Query: "",
    Searching: false,
    Hits: [],
    HitsTruncated: false,
    SearchError: null,
    Refreshes: 0,
    Stale: false,
    Revealed: null,
  });
}

/** Marks a folder as being read, and answers with the read's number. */
function beginRead(draft: IFileTree, path: string): number {
  const held = draft.Folders[path];
  draft.Reads += 1;
  draft.Folders[path] = {
    Entries: held?.Entries ?? null,
    Error: held?.Error ?? null,
    Stale: false,
    Reading: draft.Reads,
    Again: false,
  };
  return draft.Reads;
}

function* startRead(draft: IFileTree, path: string): ActionGenerator {
  beginRead(draft, path);
  yield* handOff(readFolder(draft, path));
}

/** Lists a folder that hasn't been, or whose listing failed. */
function* loadFolder(draft: IFileTree, path: string): ActionGenerator {
  const held = draft.Folders[path];
  if (held === undefined || (held.Reading === null && (held.Error !== null || !held.Entries)))
    yield* startRead(draft, path);
}

function* rereadFolder(draft: IFileTree, path: string): ActionGenerator {
  const held = draft.Folders[path];
  if (held?.Reading != null) {
    held.Stale = false;
    held.Again = true;
  } else yield* startRead(draft, path);
}

const sameEntries = (held: readonly IFileEntry[] | null, next: readonly IFileEntry[]): boolean =>
  held?.length === next.length &&
  held.every((entry, index) => {
    const other = next[index]!;
    return (
      entry.path === other.path && entry.kind === other.kind && entry.ignored === other.ignored
    );
  });

/** Forgets the folders under `path` that its new listing no longer holds. */
function dropMissing(draft: IFileTree, path: string, entries: readonly IFileEntry[]): boolean {
  const present = new Set(
    entries.flatMap((entry) => (entry.kind === "directory" ? [entry.path] : [])),
  );
  const prefix = path === "" ? "" : `${path}/`;
  const missing = (folder: string) => {
    if (folder === path || !folder.startsWith(prefix)) return false;
    const slash = folder.indexOf("/", prefix.length);
    return !present.has(slash === -1 ? folder : folder.slice(0, slash));
  };
  for (const held of [draft.Folders, draft.Opening])
    for (const folder of Object.keys(held)) if (missing(folder)) delete held[folder];
  const closed = Object.keys(draft.Expanded).filter(missing);
  for (const folder of closed) delete draft.Expanded[folder];
  return closed.length > 0;
}

const readFolder = action(function* readFolder(draft: IFileTree, path: string): OpenGenerator {
  const read = draft.Folders[path]?.Reading ?? null;
  const outcome = yield* open(listFolder(draft.EnvironmentId, draft.Root, path));
  const changed = yield* landListing(draft, path, read, outcome);
  if (changed) yield* rememberFolders(draft);
  if (draft.ExpandAll) yield* handOff(readExpanded(draft));
});

type IListing =
  | readonly [failure: ServerError, listing: undefined]
  | readonly [failure: null, listing: IProjectEntries];

const listFolder = (environmentId: string, root: string, path: string) =>
  attempt(
    listEntriesEffect({ EnvironmentId: environmentId, Cwd: root, Folder: path }),
    ServerError,
  );

/** Takes a folder's listing, and answers whether folders opened or closed with it. */
function* landListing(
  draft: IFileTree,
  path: string,
  read: number | null,
  [failure, listing]: IListing,
): ActionGenerator<boolean> {
  const folder = draft.Folders[path];
  if (folder === undefined || folder.Reading !== read) return false;
  folder.Reading = null;
  let changed = false;
  if (failure) {
    folder.Error = failure.message;
    delete draft.Opening[path];
  } else {
    folder.Error = null;
    const entries = listing.Entries.filter((entry) => parentFolder(entry.path) === path);
    if (!sameEntries(folder.Entries, entries)) folder.Entries = entries;
    changed = dropMissing(draft, path, entries);
    for (const entry of entries) {
      if (entry.kind !== "directory") continue;
      if (draft.ExpandAll) {
        if (entry.ignored || draft.Expanded[entry.path]) continue;
        draft.Expanded[entry.path] = true;
        changed = true;
      } else if (draft.Expanded[entry.path]) yield* loadFolder(draft, entry.path);
    }
    if (yield* openOnlyChild(draft, path)) changed = true;
  }
  if (folder.Again) yield* startRead(draft, path);
  return changed;
}

/** The next open folders that have never been listed. */
function* unlistedFolders(draft: IFileTree): SelectorGenerator<string[]> {
  const found: string[] = [];
  for (const { Entries } of Object.values(draft.Folders))
    for (const entry of Entries ?? []) {
      if (entry.kind !== "directory" || !draft.Expanded[entry.path]) continue;
      if (draft.Folders[entry.path] !== undefined) continue;
      found.push(entry.path);
      if (found.length === FOLDERS_READ_TOGETHER) return found;
    }
  return found;
}

/**
 * Lists open folders in groups while everything is opening. Each landing has the whole tree worked
 * out again, so landing them one by one freezes the page on a repo of thousands of folders.
 */
const readExpanded = action(
  function* readExpanded(draft: IFileTree): OpenGenerator {
    for (;;) {
      const paths = yield* select(unlistedFolders, draft);
      if (paths.length === 0) return;
      const reads = paths.map((path) => beginRead(draft, path));
      const outcomes = yield* open(
        parallelSettled(...paths.map((path) => listFolder(draft.EnvironmentId, draft.Root, path))),
      );
      let changed = false;
      for (const [index, outcome] of outcomes.entries()) {
        if (!outcome.ok) throw outcome.error;
        if (yield* landListing(draft, paths[index]!, reads[index]!, outcome.value)) changed = true;
      }
      if (changed) yield* rememberFolders(draft);
    }
  },
  { whileRunning: "ignore" },
);

function* rememberFolders(draft: IFileTree): ActionGenerator {
  yield* rememberFoldersEffect({ Root: memoryRoot(draft), Folders: Object.keys(draft.Expanded) });
}

const entryOf = (tree: IFileTree, path: string): IFileEntry | undefined =>
  tree.Folders[parentFolder(path)]?.Entries?.find((entry) => entry.path === path);

/**
 * Pierre draws a chain of only-child folders as one row, which is open when its last folder is, so
 * opening the first opens the rest as they're listed.
 */
function* openOnlyChild(draft: IFileTree, path: string): ActionGenerator<boolean> {
  let opened = false;
  let at = path;
  while (draft.Opening[at] !== undefined) {
    const entries = draft.Folders[at]?.Entries ?? null;
    if (entries === null) break;
    const remaining = draft.Opening[at]!;
    delete draft.Opening[at];
    const child = entries.length === 1 ? entries[0]! : null;
    if (child?.kind !== "directory" || remaining === 0 || draft.Expanded[child.path]) break;
    if (child.ignored && !entryOf(draft, at)?.ignored) break;
    draft.Expanded[child.path] = true;
    draft.Opening[child.path] = remaining - 1;
    opened = true;
    yield* loadFolder(draft, child.path);
    at = child.path;
  }
  return opened;
}

export const loadTree = action(function* loadTree(draft: IFileTree): ActionGenerator {
  yield* loadFolder(draft, "");
});

/** Opens and closes folders, as their rows in the tree already have. */
export const setFoldersExpanded = action(function* setFoldersExpanded(
  draft: IFileTree,
  expanded: string[],
  collapsed: string[],
): ActionGenerator {
  for (const path of collapsed) {
    delete draft.Expanded[path];
    delete draft.Opening[path];
    draft.ExpandAll = false;
  }
  for (const path of expanded) {
    if (draft.Expanded[path]) continue;
    draft.Expanded[path] = true;
    draft.Opening[path] = MAX_FOLDERS_OPENED_WITH_PARENT;
    yield* loadFolder(draft, path);
    yield* openOnlyChild(draft, path);
  }
  yield* rememberFolders(draft);
});

/** Opening everything leaves out folders Git ignores, which can hold tens of thousands of files. */
export const setAllExpanded = action(function* setAllExpanded(
  draft: IFileTree,
  expanded: boolean,
): ActionGenerator {
  draft.ExpandAll = expanded;
  draft.Opening = {};
  if (!expanded) draft.Expanded = {};
  else {
    for (const { Entries } of Object.values(draft.Folders))
      for (const entry of Entries ?? []) {
        if (entry.kind !== "directory" || entry.ignored) continue;
        draft.Expanded[entry.path] = true;
        if (draft.Folders[entry.path]?.Error) yield* loadFolder(draft, entry.path);
      }
    yield* handOff(readExpanded(draft));
  }
  yield* rememberFolders(draft);
});

/** Rereads what the rows on screen come from: each given folder and those above it, once stale. */
export const revalidateFolders = action(function* revalidateFolders(
  draft: IFileTree,
  paths: string[],
): ActionGenerator {
  for (const path of paths)
    for (const folder of [...ancestorFolders(path), path])
      if (draft.Folders[folder]?.Stale) yield* rereadFolder(draft, folder);
});

/** Rereads the root and any folder that failed. The rest are read again once on screen. */
export const refreshTree = action(function* refreshTree(draft: IFileTree): ActionGenerator {
  draft.Refreshes += 1;
  const failed: string[] = [];
  for (const [path, folder] of Object.entries(draft.Folders)) {
    if (path !== "") folder.Stale = true;
    if (folder.Error !== null) failed.push(path);
  }
  yield* rereadFolder(draft, "");
  yield* revalidateFolders(draft, failed);
  if (draft.Query.trim() !== "") yield* handOff(searchTree(draft, draft.Query));
});

/** Tries again the folders whose listing failed, which a dropped connection does to each one. */
export const retryFailedFolders = action(function* retryFailedFolders(
  draft: IFileTree,
): ActionGenerator {
  for (const [path, folder] of Object.entries(draft.Folders))
    if (folder.Error !== null) yield* loadFolder(draft, path);
});

/** Opens the folders above a path, and drops a search that may hide it. */
export const revealInTree = action(function* revealInTree(
  draft: IFileTree,
  path: string,
  isFolder: boolean,
): ActionGenerator {
  clearSearch(draft, "");
  if (path === "") return;
  for (const folder of isFolder ? [...ancestorFolders(path), path] : ancestorFolders(path)) {
    draft.Expanded[folder] = true;
    yield* loadFolder(draft, folder);
  }
  yield* rememberFolders(draft);
});

const revealKey = ({ Path, PathIsFolder, RevealId }: IShownTree): string | null =>
  Path === null ? null : JSON.stringify([Path, PathIsFolder, RevealId]);

/** Makes, refreshes or moves the folder browser the tab on screen shows, if it shows one. */
export function* settleTree(panel: IRightPanel, environmentId: string): ActionGenerator {
  const shown = shownTree(panel);
  if (shown === null) return;
  if (panel.Tree === null || panel.Tree.Root !== shown.Root || panel.Tree.Host !== shown.Host) {
    panel.Tree = yield* newFileTree(environmentId, shown.Root, shown.Host);
    yield* handOff(loadTree(panel.Tree));
  } else if (panel.Tree.Stale) {
    panel.Tree.Stale = false;
    yield* handOff(refreshTree(panel.Tree));
  }
  const key = revealKey(shown);
  if (panel.Tree.Revealed === key) return;
  panel.Tree.Revealed = key;
  if (shown.Path !== null) yield* handOff(revealInTree(panel.Tree, shown.Path, shown.PathIsFolder));
}

/** Marks the path on screen as revealed, for one picked in the tree, whose row is there already. */
export function keepTreePlace(panel: IRightPanel): void {
  const shown = shownTree(panel);
  if (shown !== null && panel.Tree !== null) panel.Tree.Revealed = revealKey(shown);
}

function clearSearch(draft: IFileTree, query: string): void {
  draft.Query = query;
  draft.Searching = false;
  draft.Hits = [];
  draft.HitsTruncated = false;
  draft.SearchError = null;
}

/** Finds files across the workspace, over the folders the tree has listed. */
export const searchTree = action(
  function* searchTree(draft: IFileTree, query: string): OpenGenerator {
    if (query.trim() === "" || draft.Host) {
      clearSearch(draft, query);
      return;
    }
    draft.Query = query;
    draft.Searching = true;
    yield* open(delay(SEARCH_DEBOUNCE_MS));
    if (draft.Query !== query) return;
    const [failure, found] = yield* open(
      attempt(
        searchEntriesEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Root,
          Query: query,
          Limit: SEARCH_LIMIT,
        }),
        ServerError,
      ),
    );
    if (draft.Query !== query) return;
    draft.Searching = false;
    draft.SearchError = failure ? failure.message : null;
    draft.Hits = failure ? [] : found.Entries;
    draft.HitsTruncated = !failure && found.Truncated;
  },
  { whileRunning: "restart" },
);

/** Everything the tree can show: what is listed, then what a search found and the folders above it. */
export function* treeEntries(draft: IFileTree): SelectorGenerator<IFileEntry[]> {
  const shown = new Map<string, IFileEntry>();
  const pending = [""];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    for (const entry of draft.Folders[path]?.Entries ?? []) {
      if (shown.has(entry.path)) continue;
      shown.set(entry.path, entry);
      if (entry.kind === "directory" && draft.Folders[entry.path] !== undefined)
        pending.push(entry.path);
    }
  }
  for (const hit of draft.Hits) {
    for (const path of ancestorFolders(hit.path))
      if (!shown.has(path)) shown.set(path, { path, kind: "directory" });
    if (!shown.has(hit.path)) shown.set(hit.path, hit);
  }
  return [...shown.values()];
}

export interface ITreeStatus {
  Ready: boolean;
  /** Something is being read. */
  Pending: boolean;
  Error: string | null;
  /** Whether "Collapse all" is what the button offers. */
  AllExpanded: boolean;
  HasFolders: boolean;
}

export function* treeStatus(draft: IFileTree): SelectorGenerator<ITreeStatus> {
  let error: string | null = null;
  let folders = 0;
  let closed = 0;
  let pending = false;
  for (const [path, folder] of Object.entries(draft.Folders)) {
    if (folder.Reading !== null) pending = true;
    if (error === null && folder.Error !== null && (path === "" || entryOf(draft, path)))
      error = folder.Error;
    for (const entry of folder.Entries ?? []) {
      if (entry.kind !== "directory" || entry.ignored) continue;
      folders += 1;
      if (!draft.Expanded[entry.path]) closed += 1;
    }
  }
  return {
    Ready: draft.Folders[""]?.Entries != null,
    Pending: pending,
    Error: error ?? draft.SearchError,
    AllExpanded: draft.ExpandAll || (folders > 0 && closed === 0),
    HasFolders: Object.values(draft.Folders).some((folder) =>
      folder.Entries?.some((entry) => entry.kind === "directory"),
    ),
  };
}

/** Open folders whose first listing is still out. */
export function* loadingFolders(draft: IFileTree): SelectorGenerator<string[]> {
  return Object.keys(draft.Folders).filter((path) => {
    const folder = draft.Folders[path]!;
    return folder.Reading !== null && folder.Entries === null;
  });
}
