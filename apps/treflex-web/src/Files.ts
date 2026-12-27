import {
  needsWorkspaceBasenameLookup,
  pickCaseInsensitiveLinkMatch,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  type WorkspaceEntryCandidate,
  workspaceLinkLookupQuery,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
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

import { isFolder, loadFile } from "./FilePanel";
import { isWorkspaceMediaPath } from "./filePreview";
import { refreshTree } from "./FileTree";
import type { IEnvironment } from "./Environment";
import {
  assetUrlEffect,
  fileKindsEffect,
  openInEditorEffect,
  searchEntriesEffect,
} from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import {
  bringForward,
  FILES_SURFACE,
  fileOf,
  fileSurfaceId,
  type IRightPanel,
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
} from "./ThreadSession";

/** Opens the workspace's folder browser in its own tab. */
export const openFiles = action(function* openFiles(draft: IThreadSession): ActionGenerator {
  yield* openFile(draft, ".", null);
});

/** Opens a file picked in the folder browser, in the one preview tab or, with `keep`, in its own. */
export const openTreeFile = action(function* openTreeFile(
  draft: IThreadSession,
  path: string,
  keep: boolean,
): ActionGenerator {
  yield* openFileAt(draft, path, null, { FromTree: true, Preview: !keep });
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
): ActionGenerator {
  draft.Panels.Right.Explorer = !draft.Panels.Right.Explorer;
  yield* panelChanged(draft);
});

/** Reads the folder browser again, and the file beside it. */
export const refreshFiles = action(function* refreshFiles(draft: IThreadSession): ActionGenerator {
  const { Right } = draft.Panels;
  if (Right.Tree !== null && shownTree(Right) !== null) yield* handOff(refreshTree(Right.Tree));
  const file = fileOf(Right);
  if (file === null || isFolder(file) || file.Source.Kind !== "workspace") return;
  file.Revision += 1;
  if (!isWorkspaceMediaPath(file.Source.Path)) yield* handOff(loadFile(file));
});

/** Opens a path in one editor, or with "file-manager" in its default app, whatever is preferred. */
export const openWithEditor = action(function* openWithEditor(
  draft: IEnvironment,
  path: string,
  editor: string,
  failureTitle: string,
): OpenGenerator {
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

/** A URL that downloads a file, or null when the server didn't sign one. */
export const signDownload = action(function* signDownload(
  draft: IEnvironment,
  cwd: string,
  path: string,
): OpenGenerator<string | null> {
  const [failure, asset] = yield* attempt(
    open(
      assetUrlEffect({
        EnvironmentId: draft.EnvironmentId,
        Resource: { _tag: "draft-workspace-file", cwd, path, disposition: "attachment" },
      }),
    ),
    ServerError,
  );
  return failure ? null : asset.Url;
});

const panelMark = (panel: IRightPanel): string =>
  JSON.stringify([panel.Open, panel.FrontId, fileOf(panel)?.RevealId ?? null]);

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

// Follows findWorkspaceFileMatch in apps/web/src/components/ChatMarkdown.tsx, without its last
// fallback, the folders the agent worked in.
/** The file a link names loosely, or null to open the path as written. */
function* findLinkedFile(
  draft: IThreadSession,
  cwd: string,
  path: string,
): OpenGenerator<string | null> {
  const environmentId = draft.EnvironmentId;
  if (workspaceLinkLookupQuery(path, cwd) === null) return null;
  const bare = needsWorkspaceBasenameLookup(path);
  const kind = yield* kindAt(environmentId, resolveWorkspaceFilePath(path, cwd));
  if (kind === "directory" || (!bare && kind !== null)) return null;
  const own = yield* open(searchForLink(environmentId, cwd, path));
  const match = pickWorkspaceLinkMatch(path, cwd, own.entries);
  // Another project's file never stands in for one that is where the link says.
  if (match !== null || kind !== null) return match;
  const replica = yield* getData(draft, "Replica");
  const ownProject = yield* select(projectId, draft);
  const roots = Object.values(replica?.Shell.Projects ?? {}).flatMap((project) =>
    project.id !== ownProject && project.archivedAt == null && project.workspaceRoot !== cwd
      ? [project.workspaceRoot]
      : [],
  );
  const outcomes = yield* open(
    parallelSettled(...roots.map((root) => searchForLink(environmentId, root, path))),
  );
  const others = outcomes.map((outcome) => {
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  });
  return (
    pickProjectLinkMatch(path, [own, ...others]) ?? pickCaseInsensitiveLinkMatch(path, own, others)
  );
}

/**
 * Opens a link from a reply, which may name a file by its bare name or a path from some folder
 * below the root. Whatever the person opens in the panel meanwhile wins.
 */
export const openLinkedFile = action(
  function* openLinkedFile(
    draft: IThreadSession,
    path: string,
    lookupPath: string,
    line: number | null,
  ): OpenGenerator {
    const cwd = yield* select(searchRoot, draft);
    if (cwd === null) return;
    const before = panelMark(draft.Panels.Right);
    const match = yield* findLinkedFile(draft, cwd, lookupPath);
    const selection = yield* getData(draft, "Selection");
    if (selection?.SelectedThreadId !== draft.ThreadId || panelMark(draft.Panels.Right) !== before)
      return;
    yield* openFile(draft, match ?? path, line);
  },
  { whileRunning: "restart" },
);
