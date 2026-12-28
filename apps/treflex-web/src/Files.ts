import {
  agentDelegateWorktrees,
  agentWorkingDirectories,
  needsWorkspaceBasenameLookup,
  pickCaseInsensitiveLinkMatch,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  type WorkspaceEntryCandidate,
  workspaceLinkLookupQuery,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { buildRemoteOpenUrl, type EditorId } from "@t3tools/contracts";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";
import {
  action,
  type ActionGenerator,
  attempt,
  getData,
  handOff,
  open,
  type OpenGenerator,
  parallelSettled,
  select,
} from "treflex";

import { exactLinkPath } from "./fileLinks";
import { isFolder, loadFile } from "./FilePanel";
import { previewsFromUrl } from "./filePreview";
import { refreshTree } from "./FileTree";
import { type IEnvironment, openMode } from "./Environment";
import {
  agentFileEffect,
  assetUrlEffect,
  fileKindsEffect,
  openEditorLinkEffect,
  openInEditorEffect,
  searchEntriesEffect,
  threadFamilyEffect,
} from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";
import { timelineEntries } from "./OpenThread";
import {
  bringForward,
  FILES_SURFACE,
  fileOf,
  fileSurfaceId,
  type IFilesPlace,
  type ISurface,
  shownTree,
  surfaceId,
} from "./RightPanel";
import {
  type IThreadSession,
  newFile,
  openFile,
  openFileAt,
  panelChanged,
  projectId,
  searchRoot,
  settlePanel,
} from "./ThreadSession";

/** Opens the workspace's folder browser in its own tab. */
export const openFiles = action(function* openFiles(draft: IThreadSession): ActionGenerator {
  yield* openFile(draft, ".", null);
});

/**
 * Opens a file link in the panel or the dialog over the chat. A path written as a folder's always
 * opens in the panel.
 */
export const openFileLink = action(function* openFileLink(
  draft: IThreadSession,
  path: string,
  line: number | null,
  place: IFilesPlace,
): ActionGenerator {
  yield* openFileAt(draft, path, line, { Place: /[\\/]$/.test(path) ? "Right" : place });
});

/** Opens a file picked in the folder browser, in the one preview tab or, with `keep`, in its own. */
export const openTreeFile = action(function* openTreeFile(
  draft: IThreadSession,
  path: string,
  keep: boolean,
  place: IFilesPlace = "Right",
): ActionGenerator {
  yield* openFileAt(draft, path, null, { FromTree: true, Preview: !keep, Place: place });
});

// Follows navigateFolder in apps/web/src/rightPanelStore.ts.
/**
 * Shows a folder from a tab's breadcrumbs, in that tab's place unless `keepSource`. `path` is ""
 * for the workspace folder, and `trail` is the deepest path its breadcrumbs go on showing.
 */
export const navigateFolder = action(function* navigateFolder(
  draft: IThreadSession,
  fromId: string,
  path: string,
  trail: string,
  keepSource: boolean,
): ActionGenerator {
  const { Right } = draft.Panels;
  const cwd = yield* select(searchRoot, draft);
  const at = Right.Surfaces.findIndex((held) => surfaceId(held) === fromId);
  if (cwd === null || at === -1) return;
  const source = { Kind: "workspace", Path: path, Cwd: cwd } as const;
  const id = path === "" ? FILES_SURFACE : fileSurfaceId(source);
  if (id !== fromId) {
    const exists = Right.Surfaces.some((held) => surfaceId(held) === id);
    const kept = Right.Surfaces.filter(
      (held, index) =>
        (index !== at || keepSource) && (exists || held.Kind !== "files" || path === ""),
    );
    if (!exists) {
      const target: ISurface =
        path === ""
          ? { Kind: "files", Cwd: cwd, Trail: trail }
          : { Kind: "file", Panel: yield* newFile(draft, source, null, trail) };
      const before = Right.Surfaces.slice(0, at + (keepSource ? 1 : 0)).filter((held) =>
        kept.includes(held),
      ).length;
      kept.splice(before, 0, target);
    }
    Right.Surfaces = kept;
  }
  bringForward(Right, id);
  yield* panelChanged(draft);
});

/** Shows or hides the folder browser beside an open file. */
export const toggleExplorer = action(function* toggleExplorer(
  draft: IThreadSession,
  place: IFilesPlace = "Right",
): ActionGenerator {
  const panel = draft.Panels[place];
  panel.Explorer = !panel.Explorer;
  yield* place === "Right" ? panelChanged(draft) : settlePanel(draft);
});

/** Reads the folder browser again, and the file beside it. */
export const refreshFiles = action(function* refreshFiles(
  draft: IThreadSession,
  place: IFilesPlace,
): ActionGenerator {
  const panel = draft.Panels[place];
  if (panel.Tree !== null && shownTree(panel) !== null) yield* handOff(refreshTree(panel.Tree));
  const file = fileOf(panel);
  if (file === null || isFolder(file) || file.Source.Kind !== "workspace") return;
  file.Revision += 1;
  if (!previewsFromUrl(file.Source.Path)) yield* handOff(loadFile(file));
});

/**
 * Opens a path in one editor, or with "file-manager" in its default app, whatever is preferred. The
 * editor runs on the server's machine or, through a link over SSH, on this one, as `openMode` says.
 */
export const openWithEditor = action(function* openWithEditor(
  draft: IEnvironment,
  path: string,
  editor: EditorId,
  failureTitle: string,
  folder = false,
): OpenGenerator {
  if ((yield* select(openMode, draft)) === "remote-links") {
    const host = draft.Replica.Config?.remoteOpenTargets?.[0];
    const url =
      host && buildRemoteOpenUrl({ editor, ...host, absolutePath: path, isFile: !folder });
    if (url) yield* openEditorLinkEffect({ Url: url });
    else yield* toast({ Kind: "error", Title: failureTitle, Description: path });
    return;
  }
  const [failure] = yield* attempt(
    open(
      openInEditorEffect({
        EnvironmentId: draft.EnvironmentId,
        Path: path,
        Exact: true,
        ProjectRoot: null,
        Stored: editor,
      }),
    ),
    ServerError,
  );
  if (failure) yield* toastFailure(failureTitle, failure);
});

/** A URL that downloads a file, or why the server wouldn't sign one. */
export const signDownload = action(function* signDownload(
  draft: IEnvironment,
  cwd: string,
  path: string,
): OpenGenerator<{ Url: string } | { Refused: string }> {
  const [failure, asset] = yield* attempt(
    open(
      assetUrlEffect({
        EnvironmentId: draft.EnvironmentId,
        Resource: { _tag: "draft-workspace-file", cwd, path, disposition: "attachment" },
      }),
    ),
    ServerError,
  );
  return failure ? { Refused: failure.message } : { Url: asset.Url };
});

const panelMark = ({ Panels }: IThreadSession): string =>
  JSON.stringify(
    [Panels.Right, Panels.Dialog].map((panel) => [
      panel.Open,
      panel.FrontId,
      fileOf(panel)?.RevealId ?? null,
    ]),
  );

function* searchForLink(
  environmentId: string,
  root: string,
  path: string,
): ActionGenerator<{ root: string; entries: WorkspaceEntryCandidate[] }> {
  const query = workspaceLinkLookupQuery(path, root);
  if (query === null) return { root, entries: [] };
  const [failure, found] = yield* attempt(
    searchEntriesEffect({
      EnvironmentId: environmentId,
      Cwd: root,
      Query: query,
      Limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
      Kind: "file",
    }),
    ServerError,
  );
  return { root, entries: failure ? [] : found.Entries };
}

/** What a workspace path names: `undefined` when the server couldn't say. */
function* kindAt(
  environmentId: string,
  path: string,
): OpenGenerator<"file" | "directory" | "other" | null | undefined> {
  const [failure, kinds] = yield* attempt(
    open(fileKindsEffect({ EnvironmentId: environmentId, Paths: [path] })),
    ServerError,
  );
  return failure ? undefined : (kinds[0] ?? null);
}

/** A link's own message, by its row in a thread's timeline. */
export interface IAgentReply {
  ThreadId: string;
  RowId: string;
}

// Follows agentDirectories in apps/web/src/components/chat/TimelineAssistantRows.tsx.
/** The file a reply names from a folder its agent had worked in, or from a subagent's worktree. */
function* findWhereAgentWorked(
  draft: IThreadSession,
  cwd: string,
  path: string,
  reply: IAgentReply,
): OpenGenerator<string | null> {
  const environmentId = draft.EnvironmentId;
  const thread = (yield* getData(draft, "Replica"))?.OpenThreads[reply.ThreadId];
  if (thread === undefined) return null;
  const rows = timelineEntries(thread);
  const row = rows.find((held) => held.sourceItemId === reply.RowId);
  if (row === undefined) return null;
  const { sourceThreadId, sourceItemId } = row;
  const at = row.item.completedAt;
  const completedAt = at === null ? null : DateTime.makeUnsafe(at);
  const visited = agentWorkingDirectories(rows, row, cwd);
  function* findIn(folders: readonly string[]): OpenGenerator<string | null> {
    const Folders = folders.filter((folder) => folder !== cwd);
    if (Folders.length === 0) return null;
    const [failure, found] = yield* attempt(
      open(agentFileEffect({ EnvironmentId: environmentId, Path: path, Folders })),
      ServerError,
    );
    return failure ? null : found;
  }
  const found = yield* findIn(visited);
  if (found !== null) return found;
  // The shell leaves out older settled threads and idle subagents.
  const [failure, family] = yield* attempt(
    open(threadFamilyEffect({ EnvironmentId: environmentId, ThreadId: sourceThreadId })),
    ServerError,
  );
  const listed = (yield* getData(draft, "Replica"))?.Shell.Threads ?? {};
  const threads = { ...listed };
  for (const held of failure ? [] : family.Threads) threads[held.id] ??= held;
  const source = { sourceThreadId, sourceItemId };
  return yield* findIn(
    agentDelegateWorktrees(
      [{ ...source, item: { type: "assistant_message", completedAt } }],
      source,
      [cwd, ...visited],
      Object.values(threads).map((held) => ({
        lineage: held.lineage,
        worktreePath: held.worktreePath,
        createdAt: DateTime.makeUnsafe(held.createdAt),
      })) as Parameters<typeof agentDelegateWorktrees>[3],
    ),
  );
}

// Follows findWorkspaceFileMatch in apps/web/src/components/ChatMarkdown.tsx.
/** The file a link names loosely, or null to open the path as written. */
function* findLinkedFile(
  draft: IThreadSession,
  cwd: string,
  path: string,
  reply: IAgentReply | null,
): OpenGenerator<string | null> {
  const environmentId = draft.EnvironmentId;
  // A `./` path is never searched for, but a folder the agent worked in can have it.
  const exactPath = exactLinkPath(path);
  if (workspaceLinkLookupQuery(exactPath, cwd) === null) return null;
  const bare = needsWorkspaceBasenameLookup(path);
  const kind = yield* kindAt(environmentId, resolveWorkspaceFilePath(exactPath, cwd));
  if (kind === "directory" || (!bare && kind !== null)) return null;
  const own = yield* open(searchForLink(environmentId, cwd, path));
  const match = pickWorkspaceLinkMatch(path, cwd, own.entries);
  // Another project's file never stands in for one that is where the link says.
  if (match !== null || kind !== null) return match;
  const replica = yield* getData(draft, "Replica");
  const ownProject = yield* select(projectId, draft);
  const roots = Object.values(replica?.Shell.Projects ?? {}).flatMap((project) =>
    project.id !== ownProject && project.workspaceRoot !== cwd ? [project.workspaceRoot] : [],
  );
  const outcomes = yield* open(
    parallelSettled(...roots.map((root) => searchForLink(environmentId, root, path))),
  );
  const others = outcomes.map((outcome) => {
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  });
  return (
    pickProjectLinkMatch(path, [own, ...others]) ??
    (reply === null ? null : yield* findWhereAgentWorked(draft, cwd, path, reply)) ??
    pickCaseInsensitiveLinkMatch(path, own, others)
  );
}

/** Where a link's file is on the server's disk, looked for as `openLinkedFile` does. */
export const linkedFilePath = action(function* linkedFilePath(
  draft: IThreadSession,
  path: string,
  lookupPath: string,
  reply: IAgentReply | null,
): OpenGenerator<string> {
  const cwd = yield* select(searchRoot, draft);
  const match = cwd === null ? null : yield* findLinkedFile(draft, cwd, lookupPath, reply);
  return cwd === null || match === null ? path : resolvePathLinkTarget(match, cwd);
});

/**
 * Opens a link, which may name a file by its bare name, a path from some folder below the root, or
 * one from where the agent that wrote `reply` worked. Whatever the person opens in the panel
 * meanwhile wins.
 */
export const openLinkedFile = action(
  function* openLinkedFile(
    draft: IThreadSession,
    path: string,
    lookupPath: string,
    line: number | null,
    reply: IAgentReply | null = null,
    place: IFilesPlace = "Right",
  ): OpenGenerator {
    const cwd = yield* select(searchRoot, draft);
    if (cwd === null) return;
    const before = panelMark(draft);
    const match = yield* findLinkedFile(draft, cwd, lookupPath, reply);
    const selection = yield* getData(draft, "Selection");
    if (selection?.SelectedThreadId !== draft.ThreadId || panelMark(draft) !== before) return;
    yield* openFileLink(draft, match ?? path, line, place);
  },
  { whileRunning: "restart" },
);
