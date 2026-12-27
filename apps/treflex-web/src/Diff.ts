import { reviewFileGroupSize } from "@t3tools/client-runtime/state/review";
import {
  CHECKPOINT_DIFF_TRUNCATED_MARKER,
  type ReviewCommentContextRecord,
  type ReviewDiffChangeType,
} from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import {
  type ActionGenerator,
  attempt,
  closeResource,
  type Entity,
  generateGuid,
  inFlight,
  isEnded,
  open,
  type OpenGenerator,
  openResource,
  handOff,
  named,
  publishToNearest,
  type ResourceDeliveryOf,
  action,
} from "treflex";

import { diffPathForWorkspace } from "./filePreview";
import {
  type IRepositoryDiff,
  threadDiffEffect,
  turnItemEffect,
} from "./Infrastructure/commandEffects";
import { clockNowEffect } from "./Infrastructure/preferences";
import { ServerError } from "./Infrastructure/serverError";
import {
  branchDiffEffect,
  diffFileContentsEffect,
  filePatchesEffect,
  type IBranchDiff,
  type IDiffFile,
  type IDiffSource,
  type IFileContents,
} from "./Infrastructure/sourceControlEffects";
import type { IWireTurnItem } from "./Infrastructure/wire";

type IGitScope = "branch" | "unstaged" | "commit";

/**
 * Stock's diff scopes: a turn, one tool call's edit, the branch's changes ("Changes"), what isn't
 * committed, or a commit.
 */
export type IDiffScope = "turn" | "tool-call" | IGitScope;

export type IFileChange = Extract<IWireTurnItem, { type: "file_change" }>;

export const isGitScope = (scope: IDiffScope): scope is IGitScope =>
  scope !== "turn" && scope !== "tool-call";

/** Stock's `DiffPanelDefaultScope`: the scope picked last, which the diff opens on. */
export type IDiffDefaultScope = "branch" | "unstaged" | "latest-turn";

const movesWithGit = (scope: IDiffScope): scope is "branch" | "unstaged" =>
  scope === "branch" || scope === "unstaged";

export const Status = action(function* Status(
  draft: IDiffPanel,
  message: ResourceDeliveryOf<"Diff/Status">,
) {
  const held = draft.Status;
  if (isEnded(message) || held === undefined || !movesWithGit(draft.Scope)) return;
  if (message.BranchChanges === null) return;
  const revision = draft.Scope === "unstaged" ? message.WorkingTree : message.BranchChanges;
  const last = held.Revision;
  held.Revision = revision;
  if (last === null || last === revision) return;
  yield* handOff(
    loadDiff(draft, {
      Scope: draft.Scope,
      EnvironmentId: held.EnvironmentId,
      Cwd: held.Cwd,
    }),
  );
});

// Git status counts lines, so an edit that keeps a file's counts moves none of its revisions.
export const Return = action(function* Return(
  draft: IDiffPanel,
  message: ResourceDeliveryOf<"Diff/Return">,
) {
  const held = draft.Status;
  if (isEnded(message) || held === undefined || !movesWithGit(draft.Scope)) return;
  const now = yield* clockNowEffect();
  if (now - draft.ReadAt < RETURN_FLOOR_MS || (yield* inFlight(loadDiff, draft))) return;
  const { EnvironmentId, Cwd } = held;
  yield* handOff(loadDiff(draft, { Scope: draft.Scope, EnvironmentId, Cwd }));
});

/** The diff tab. Opening another scope replaces it, which stops its load. */
export interface IDiffPanel extends Entity<IDiffPanel> {
  /** The thread whose turn or tool call shows: the panel's own, or the side thread open beside it. */
  ThreadId: string;
  /** The timeline row whose edit the tool call scope shows. */
  ToolCallId?: string;
  /** That row's whole item: absent until it's read, and null when the server no longer has it. */
  ToolCall?: IFileChange | null;
  Scope: IDiffScope;
  TurnCount: number | null;
  /** Follows the latest turn; on a Git scope, it moves to the first turn to complete. */
  Latest: boolean;
  /** The file a turn diff opened at, named from the thread's folder; it shows expanded. */
  File: string | null;
  /** The repository section a turn diff shows, by key; null shows them all. */
  Repository: string | null;
  /** The tracked repository the branch and working tree scopes read; null is the thread's folder. */
  GitRepository: string | null;
  /** The commit the commit scope shows; its subject arrives with the diff. */
  Commit?: { Sha: string; Subject: string | null };
  /** The branch picked to compare with, kept across scopes; absent leaves it to the server. */
  ComparesWith?: string;
  IgnoreWhitespace: boolean;
  /** Files collapsed or expanded by hand, by file key; the rest follow the setting. */
  Collapsed: Record<string, boolean>;
  /** The whole patch: null until it's read, and "" when `Files` lists what changed instead. */
  Text: string | null;
  Repositories: IRepositoryDiff[];
  /** A Git scope's changed files in the order they show, whose patches are read one by one. */
  Files?: IDiffFile[];
  /** The patches asked for so far, by path. */
  Patches: Record<string, IFilePatch>;
  HeadRef?: string | null;
  BaseRef?: string | null;
  MergeBase?: string;
  /** Lists only tracked files until the read behind it finds the untracked ones. */
  Incomplete?: true;
  Truncated?: boolean;
  Error?: string;
  /** The repository the branch or working tree scope reads, and the status revision it was read at. */
  Status?: { EnvironmentId: string; Cwd: string; Revision: string | null };
  /** When a Git scope's list was last read; 0 from the start of a read until it lands. */
  ReadAt: number;
  /** Its next showing reads it. */
  Stale: boolean;
  /** The comment being written, kept while another scope shows. */
  Note?: IDiffNote;
}

export interface IDiffNote {
  FileKey: string;
  /** The `GitRepository` a Git scope showed, since two can hold a file of the same name. */
  Repository: string | null;
  /** The comment as it was begun, without its text. */
  Record: ReviewCommentContextRecord;
  Text: string;
}

/** One file's patch in a Git scope. A reread keeps the old lines on screen until the new ones land. */
export interface IFilePatch {
  Diff: string | null;
  Truncated: boolean;
  /** The file content `Diff` was read from, or null when that isn't known. */
  Fingerprint: string | null;
  /** The next comparison reads it again even if its file is the same. */
  Again?: true;
  State: "reading" | "read" | "failed";
  /** Tells its latest read from one started before the scope or its whitespace changed. */
  ReadId: string;
  /** The files were compared again while it was being read. */
  Overtaken: boolean;
}

declare module "treflex" {
  interface ResourceRegistry {
    "Diff/Status": { type: "vcsStatus" };
    "Diff/Return": { type: "windowReturn" };
  }
  interface MessageRegistry {
    "Diff/PatchesRead": { ThreadId: string };
  }
}

// Follows `useReviewFilePatches` in apps/web/src/components/diffs/useReviewFilePatches.ts.
const FIRST_FILES = 4;
// Follows LIVE_REFRESH_MIN_INTERVAL_MS in apps/web/src/hooks/useLiveRefresh.ts.
const RETURN_FLOOR_MS = 10_000;
// Follows `diffPreview`'s staleTimeMs in packages/client-runtime/src/state/review.ts.
const STALE_MS = 5_000;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const comparePaths = (a: string, b: string): number => collator.compare(a, b);

const groupSize = (files: readonly IDiffFile[]) =>
  reviewFileGroupSize(
    files.map((file) => ({ additions: file.Additions, deletions: file.Deletions })),
  );

/** The files as groups that one read each answers. Git can take far longer over a rename. */
function readGroups(files: readonly IDiffFile[]): IDiffFile[][] {
  const groups: IDiffFile[][] = [];
  const renamed = files.filter((file) => file.PreviousPath !== null);
  for (let rest of [files.filter((file) => file.PreviousPath === null), renamed]) {
    while (rest.length > 0) {
      const size = Math.max(1, groupSize(rest));
      groups.push(rest.slice(0, size));
      rest = rest.slice(size);
    }
  }
  return groups;
}

/** Reads the patches of listed files that have none yet, or whose last read failed. */
export const loadPatches = action(function* loadPatches(
  draft: IDiffPanel,
  paths: string[],
): ActionGenerator {
  const wanted = new Set(paths);
  const files = (draft.Files ?? []).filter((file) => {
    const held = draft.Patches[file.Path];
    return wanted.has(file.Path) && (held === undefined || held.State === "failed");
  });
  yield* readPatches(draft, files);
});

/** Reads one file's patch again, including one that came back without the file in it. */
export const retryPatch = action(function* retryPatch(
  draft: IDiffPanel,
  path: string,
): ActionGenerator {
  if (draft.Patches[path]?.State === "reading") return;
  yield* readPatches(
    draft,
    (draft.Files ?? []).filter((file) => file.Path === path),
  );
});

function* readPatches(draft: IDiffPanel, files: readonly IDiffFile[]): ActionGenerator {
  if (draft.Status === undefined || files.length === 0) return;
  for (const group of readGroups(files)) {
    const readId = yield* generateGuid();
    for (const file of group) {
      const held = draft.Patches[file.Path];
      draft.Patches[file.Path] = {
        Diff: held?.Diff ?? null,
        Truncated: held?.Truncated ?? false,
        Fingerprint: held?.Fingerprint ?? null,
        State: "reading",
        ReadId: readId,
        Overtaken: false,
      };
    }
    yield* handOff(
      readPatchGroup(
        draft,
        readId,
        group.map((file) => file.Path),
      ),
    );
  }
}

const readPatchGroup = action(function* readPatchGroup(
  draft: IDiffPanel,
  readId: string,
  paths: string[],
): OpenGenerator {
  const { Status: status, Scope: scope } = draft;
  const listed = new Set(paths);
  const files = (draft.Files ?? []).filter((file) => listed.has(file.Path));
  if (status === undefined || !isGitScope(scope) || files.length === 0) {
    for (const path of paths)
      if (draft.Patches[path]?.ReadId === readId) delete draft.Patches[path];
    return;
  }
  const [failure, patches] = yield* attempt(
    open(
      filePatchesEffect({
        EnvironmentId: status.EnvironmentId,
        Cwd: status.Cwd,
        Source: sourceOf(scope),
        ...(scope === "commit" && draft.Commit !== undefined
          ? { CommitSha: draft.Commit.Sha }
          : {}),
        IgnoreWhitespace: draft.IgnoreWhitespace,
        BaseRef: scope === "commit" ? null : (draft.BaseRef ?? null),
        MergeBase: draft.MergeBase ?? null,
        Files: files,
      }),
    ),
    ServerError,
  );
  const found = new Map((failure ? [] : patches).map((patch) => [patch.Path, patch]));
  const current = new Map((draft.Files ?? []).map((file) => [file.Path, file]));
  const again: IDiffFile[] = [];
  for (const path of paths) {
    const held = draft.Patches[path];
    if (held?.ReadId !== readId) continue;
    const read = found.get(path);
    delete held.Again;
    if (read === undefined) {
      held.State = "failed";
      held.Fingerprint = null;
    } else {
      held.State = "read";
      held.Diff = read.Diff;
      held.Truncated = read.Truncated;
      held.Fingerprint = read.Fingerprint;
    }
    const file = current.get(path);
    if (held.Overtaken && file !== undefined && !matches(held, file)) again.push(file);
  }
  if (found.size > 0)
    yield* publishToNearest(draft, "Diff/PatchesRead", { ThreadId: draft.ThreadId });
  yield* readPatches(draft, again);
});

const matches = (patch: IFilePatch, file: IDiffFile) =>
  !patch.Again && patch.Fingerprint !== null && patch.Fingerprint === file.Fingerprint;

/** Reads both sides of a file in a Git scope, for the lines its patch leaves out. */
export const readFileContents = action(function* readFileContents(
  draft: IDiffPanel,
  file: { ChangeType: ReviewDiffChangeType; OldPath: string; NewPath: string },
): OpenGenerator<IFileContents | { Error: string }> {
  const { Status: status, Scope: scope } = draft;
  if (status === undefined || !isGitScope(scope))
    return { Error: "Diff file contents are unavailable for this selection." };
  const [failure, contents] = yield* attempt(
    open(
      diffFileContentsEffect({
        EnvironmentId: status.EnvironmentId,
        Cwd: status.Cwd,
        Source: sourceOf(scope),
        BaseRef: draft.BaseRef ?? null,
        HeadRef: draft.HeadRef ?? null,
        ...file,
      }),
    ),
    ServerError,
  );
  return failure ? { Error: failure.message } : contents;
});

const SOURCES: Record<IGitScope, IDiffSource> = {
  branch: "branch-range",
  unstaged: "working-tree",
  commit: "commit",
};
const sourceOf = (scope: IGitScope): IDiffSource => SOURCES[scope];

/**
 * Follows `repositoryFileTarget` in stock's DiffPanel.tsx: a Git scope of a tracked repository
 * names files from the repository's folder, which the Files preview reads only inside the thread's.
 */
export function repositoryFileTarget(
  path: string,
  repositoryCwd: string,
  threadCwd: string,
): { Workspace: string } | { Editor: string } {
  const folder = workspaceRelativeFilePath(repositoryCwd, threadCwd);
  // A leading `~` reads as the home folder and a POSIX backslash as a separator.
  const readable = folder !== null && !folder.startsWith("~") && !folder.includes("\\");
  const threadPath = !readable ? null : folder === "." ? path : `${folder}/${path}`;
  const workspace =
    threadPath === null
      ? null
      : diffPathForWorkspace({
          filePath: threadPath,
          workspaceRoot: threadCwd,
          repositoryRoot: undefined,
        });
  return workspace === null
    ? { Editor: `${repositoryCwd.replace(/[\\/]+$/, "")}/${path}` }
    : { Workspace: workspace };
}

export type IDiffRequest =
  | { Scope: "turn"; EnvironmentId: string; ThreadId: string; ToTurnCount: number }
  | { Scope: "tool-call"; EnvironmentId: string; ThreadId: string; ItemId: string }
  | { Scope: IGitScope; EnvironmentId: string; Cwd: string };

function* readDiff(draft: IDiffPanel, request: IDiffRequest): OpenGenerator {
  if (request.Scope === "tool-call") {
    const item = yield* turnItemEffect({
      EnvironmentId: request.EnvironmentId,
      ThreadId: request.ThreadId,
      ItemId: request.ItemId,
    });
    draft.ToolCall = item?.type === "file_change" ? item : null;
    draft.Text = "";
    return;
  }
  if (request.Scope === "turn") {
    const diff = yield* threadDiffEffect({
      EnvironmentId: request.EnvironmentId,
      ThreadId: request.ThreadId,
      FromTurnCount: Math.max(0, request.ToTurnCount - 1),
      ToTurnCount: request.ToTurnCount,
      IgnoreWhitespace: draft.IgnoreWhitespace,
    });
    draft.Text = diff.Diff;
    draft.Repositories = diff.Repositories;
    draft.Truncated = [diff.Diff, ...diff.Repositories.map((held) => held.diff)].some((patch) =>
      patch.endsWith(CHECKPOINT_DIFF_TRUNCATED_MARKER),
    );
    return;
  }
  const asked = {
    EnvironmentId: request.EnvironmentId,
    Cwd: request.Cwd,
    Source: sourceOf(request.Scope),
    IgnoreWhitespace: draft.IgnoreWhitespace,
    ...(request.Scope === "branch" && draft.ComparesWith !== undefined
      ? { BaseRef: draft.ComparesWith }
      : {}),
  };
  if (request.Scope === "commit") {
    const { Commit: commit } = draft;
    if (commit === undefined) return;
    const diff = yield* open(branchDiffEffect({ ...asked, CommitSha: commit.Sha }));
    yield* listFiles(draft, diff);
    draft.Commit = { Sha: commit.Sha, Subject: diff.CommitSubject ?? null };
    return;
  }
  // Untracked files can take long to find, so a first read shows the rest without them.
  if (draft.Text !== null && draft.Incomplete === undefined) {
    yield* listFiles(draft, yield* open(branchDiffEffect(asked)));
    return;
  }
  const tracked = yield* open(branchDiffEffect({ ...asked, TrackedOnly: true }));
  yield* listFiles(draft, tracked);
  if (tracked.Incomplete === undefined) return;
  const { CompletionToken } = tracked;
  yield* listFiles(
    draft,
    yield* open(
      branchDiffEffect({ ...asked, ...(CompletionToken === undefined ? {} : { CompletionToken }) }),
    ),
  );
}

/** Takes a new comparison, and reads the patches it leaves missing or out of date. */
function* listFiles(draft: IDiffPanel, diff: IBranchDiff): ActionGenerator {
  const files = diff.Files?.toSorted((a, b) => comparePaths(a.Path, b.Path)) ?? [];
  draft.Text = diff.Diff;
  draft.HeadRef = diff.HeadRef;
  draft.BaseRef = diff.BaseRef;
  draft.Truncated = diff.Truncated;
  if (diff.MergeBase === undefined) delete draft.MergeBase;
  else draft.MergeBase = diff.MergeBase;
  if (diff.Incomplete === undefined) delete draft.Incomplete;
  else draft.Incomplete = true;
  if (files.length > 0) draft.Files = files;
  else delete draft.Files;
  draft.ReadAt = yield* clockNowEffect();

  const listed = new Set(files.map((file) => file.Path));
  // The tracked files alone leave out ones a later answer lists again.
  if (diff.Incomplete === undefined)
    for (const path of Object.keys(draft.Patches))
      if (!listed.has(path)) delete draft.Patches[path];
  const first = new Set(
    files.slice(0, groupSize(files) === files.length ? undefined : FIRST_FILES),
  );
  const wanted = files.filter((file) => {
    const held = draft.Patches[file.Path];
    if (held === undefined) return first.has(file);
    if (held.State !== "reading") return !matches(held, file);
    held.Overtaken = true;
    return false;
  });
  yield* readPatches(draft, wanted);
}

export const loadDiff = action(
  function* loadDiff(draft: IDiffPanel, request: IDiffRequest): OpenGenerator {
    draft.ReadAt = 0;
    const [failure] = yield* attempt(readDiff(draft, request), ServerError);
    if (failure) draft.Error = failure.message;
    else delete draft.Error;
  },
  { whileRunning: "restart" },
);

/** A Git scope's last comparison, which shows on the next visit until a new one lands. */
export interface IKeptDiff {
  Diff: IBranchDiff;
  Patches: Record<string, IFilePatch>;
  /** When it was read, or 0 once something may have changed since. */
  ReadAt: number;
  /** The status revision it was read at, or null when status hadn't said. */
  Revision: string | null;
}

/** Follows `diffIgnoreWhitespace` in apps/web/src/components/DiffPanel.tsx. */
export const ignoresWhitespace = (
  local:
    | {
        IgnoreWhitespace: boolean | null;
        ClientSettings: { diffIgnoreWhitespace: boolean } | null;
      }
    | undefined,
): boolean => local?.IgnoreWhitespace ?? local?.ClientSettings?.diffIgnoreWhitespace ?? true;

/** The most patch text held for a comparison that isn't on screen; past it, the files read again. */
const HELD_PATCH_CHARACTERS = 4_000_000;

export function boundPatches(patches: Record<string, IFilePatch>): Record<string, IFilePatch> {
  let characters = 0;
  for (const patch of Object.values(patches)) characters += patch.Diff?.length ?? 0;
  if (characters <= HELD_PATCH_CHARACTERS) return patches;
  return Object.fromEntries(Object.entries(patches).filter(([, patch]) => patch.State !== "read"));
}

export const keptDiffKey = (
  cwd: string,
  { Scope, ComparesWith, IgnoreWhitespace }: IDiffPanel,
): string =>
  JSON.stringify([
    cwd,
    Scope,
    Scope === "branch" ? (ComparesWith ?? null) : null,
    IgnoreWhitespace,
  ]);

/** What a Git scope's panel holds, by its key, or null while that's incomplete. */
export function keepDiff(panel: IDiffPanel): { Key: string; Kept: IKeptDiff } | null {
  const { Status: status, Text: text } = panel;
  if (
    status === undefined ||
    text === null ||
    panel.Incomplete ||
    panel.Error !== undefined ||
    !movesWithGit(panel.Scope)
  )
    return null;
  return {
    Key: keptDiffKey(status.Cwd, panel),
    Kept: {
      Diff: {
        Diff: text,
        HeadRef: panel.HeadRef ?? null,
        BaseRef: panel.BaseRef ?? null,
        Truncated: panel.Truncated ?? false,
        ...(panel.Files === undefined ? {} : { Files: panel.Files.map((file) => ({ ...file })) }),
        ...(panel.MergeBase === undefined ? {} : { MergeBase: panel.MergeBase }),
      },
      Patches: boundPatches(
        Object.fromEntries(
          Object.entries(panel.Patches)
            .filter(([, patch]) => patch.Diff !== null && patch.State !== "failed")
            .map(([path, { Again: _, ...patch }]) => [path, { ...patch, State: "read" as const }]),
        ),
      ),
      ReadAt: panel.ReadAt,
      Revision: status.Revision,
    },
  };
}

/**
 * Loads a branch or working tree diff and follows its repository's Git status, as stock reads
 * `diffPreview` under `branchChangesStatusRevision` or `workingTreeStatusRevision`: a commit,
 * checkout, pull or terminal edit outside a turn moves status but not the workspace.
 */
export const followDiffStatus = action(function* followDiffStatus(
  draft: IDiffPanel,
  environmentId: string,
  cwd: string,
  kept: IKeptDiff | null = null,
): ActionGenerator {
  if (!isGitScope(draft.Scope)) return;
  const held = draft.Status;
  const followed = held?.EnvironmentId === environmentId && held.Cwd === cwd;
  const recent =
    draft.Text === null &&
    kept !== null &&
    kept.Revision !== null &&
    (yield* clockNowEffect()) - kept.ReadAt < STALE_MS &&
    // Only another load stops one that's still answering for the comparison being left.
    !(yield* inFlight(loadDiff, draft)) &&
    (!followed || held.Revision === kept.Revision);
  if (!followed) {
    // Status that has moved since a recent comparison reads it again when it arrives.
    draft.Status = {
      EnvironmentId: environmentId,
      Cwd: cwd,
      Revision: recent ? kept.Revision : null,
    };
    yield* openResource(draft, "Diff/Status", {
      type: "vcsStatus",
      action: Status,
      params: {
        EnvironmentId: environmentId,
        Cwd: cwd,
      },
    });
    yield* openResource(draft, "Diff/Return", { type: "windowReturn", action: Return, params: {} });
  }
  if (draft.Text === null && kept !== null) {
    draft.Patches = Object.fromEntries(
      Object.entries(kept.Patches).map(([path, patch]) => [path, { ...patch }]),
    );
    const { Files, ...diff } = kept.Diff;
    const files = Files?.map((file) => ({ ...file }));
    yield* listFiles(draft, files === undefined ? diff : { ...diff, Files: files });
    draft.ReadAt = kept.ReadAt;
    if (recent) return;
  }
  yield* handOff(loadDiff(draft, { Scope: draft.Scope, EnvironmentId: environmentId, Cwd: cwd }));
});

/** Stops following Git for a diff that's off screen, whose next showing reads it again. */
export function* unfollowDiff(draft: IDiffPanel): ActionGenerator {
  if (draft.Status === undefined) return;
  yield* closeResource(draft, "Diff/Status");
  yield* closeResource(draft, "Diff/Return");
  delete draft.Status;
  draft.Stale = true;
}

named("Diff", { Return, Status });
