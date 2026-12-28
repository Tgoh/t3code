import { projectCommitUrl } from "@t3tools/client-runtime/change-request-links";
import {
  isRelativePathInsideFolder,
  repositorySectionForPath,
  turnDiffSections,
} from "@t3tools/client-runtime/state/thread-repositories";
import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { isTestChangedFile } from "@t3tools/shared/changedFileKind";
import { isWorkspaceImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { isAbsolutePath } from "@t3tools/shared/path";
import type { FileDiffMetadata } from "@pierre/diffs/types";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, lazy, Loading, Match, Show, Switch } from "solid-js";
import { useInFlight, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import {
  comparePaths,
  type IDiffPanel,
  type IDiffScope,
  isGitScope,
  loadDiff,
  loadPatches,
  readFileContents,
  repositoryFileTarget,
  retryPatch,
} from "./Diff";
import DiffCodeView, { type IDiffNotes } from "./DiffCodeView";
import { expandedFiles } from "./diffFileContents";
import { DiffImage } from "./DiffImage";
import {
  beginDiffNote,
  diffComments,
  diffNote,
  diffSectionId,
  dropDiffNote,
  finishDiffNote,
  writeDiffNote,
} from "./DiffNotes";
import {
  compactCount,
  diffLineStat,
  fileDiffEntries,
  fileDiffPath,
  gitPatch,
  type IRenderablePatch,
  renderablePatch,
  renderablePatchSections,
} from "./diffRendering";
import { BaseRefPicker, CommitsMenu, shortSha } from "./DiffToolbarPickers";
import { diffTreeFiles, sameTreeFiles } from "./diffTree";
import type { IShownFile } from "./DiffViewer";
import Environment from "./Environment";
import { ExplorerPane } from "./ExplorerPane";
import { useFieldVoice } from "./FieldDictation";
import type { IJump } from "./fileJump";
import { joinHostPath } from "./filePath";
import { diffPathForWorkspace, draftFileResource, workspaceMediaResource } from "./filePreview";
import {
  ArrowRight,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FlaskConicalOff,
  FolderTree,
  Pilcrow,
  Rows3,
  TextWrap,
} from "./icons";
import { createListedDiffs } from "./listedDiff";
import { OpenFileItems, useCanOpenFiles } from "./OpenFileItems";
import { diffTurns } from "./OpenThread";
import ThreadSession from "./ThreadSession";
import { shortTimestamp } from "./timestamps";
import { recordedPatch, toolCallDiff } from "./toolCallDiff";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import {
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  openMenuFromKeys,
} from "./ui/Menu";
import { ADDED_TEXT, DIFF_COUNTS, REMOVED_TEXT } from "./ui/notes";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Skeleton } from "./ui/Skeleton";
import { toastManager } from "./ui/toastStore";
import { Toggle } from "./ui/Toggle";
import { Toggle as GroupToggle, ToggleGroup } from "./ui/ToggleGroup";
import {
  chooseDiffScope,
  compareDiffWith,
  diffFolderIdentity,
  diffGitCwd,
  diffGitRepositories,
  diffRepositoriesError,
  diffRepositoryRoot,
  diffSettings,
  fileSearchRoot,
  openDiff,
  openDiffCommit,
  openFile as openFileAction,
  projectName,
  refreshDiff,
  pickGitRepository,
  removeContextRecord,
  selectDiffGitRepository,
  selectDiffRepository,
  setDiffFilesCollapsed,
  toggleDiffWhitespace,
} from "./ThreadSession";
import { codeScheme } from "./codeThemes";
import { codeTheme, setPreferences } from "./Preferences";
import { openInEditor } from "./Environment";
import { timestampFormat, wordWrap, writeSetting } from "./Settings";

const DiffFileTree = lazy(() => import("./DiffFileTree"));

// Follows apps/web/src/components/DiffPanel.tsx and DiffPanelShell.tsx. ThreadView loads this
// module with the first diff, so Pierre's parser and viewer stay out of the main bundle.

const ALL_REPOSITORIES = "__all_repositories__";
const THREAD_FOLDER = "__thread_folder__";
const EMPTY_STATE =
  "flex flex-1 items-center justify-center px-5 text-center text-xs text-muted-foreground/70";
const NOTICE =
  "shrink-0 border-b border-border/70 bg-muted/40 px-3 py-1.5 text-[0.6875rem] text-muted-foreground";
const PICKER_CHEVRON = "size-3.5 shrink-0 opacity-70";

const LOADING: Record<IDiffScope, string> = {
  turn: "Loading checkpoint diff...",
  "tool-call": "Loading tool call diff...",
  unstaged: "Loading uncommitted changes...",
  branch: "Loading changes...",
  commit: "Loading commit...",
};

const TREE_WIDTH = 256;
const TREE_SHARE = 0.4;

/** A patch lists its files in Git's byte order, which puts `a10` before `a2`. */
const inPathOrder = (patch: IRenderablePatch | null): IRenderablePatch | null =>
  patch?.Kind === "files"
    ? {
        ...patch,
        Files: patch.Files.toSorted((a, b) => comparePaths(fileDiffPath(a), fileDiffPath(b))),
      }
    : patch;

const joinPath = (root: string, path: string) => `${root.replace(/[\\/]+$/, "")}/${path}`;

function Counts(props: { additions: number; deletions: number }) {
  return (
    <span class={DIFF_COUNTS}>
      <span class={ADDED_TEXT}>+{compactCount(props.additions)}</span>{" "}
      <span class={REMOVED_TEXT}>-{compactCount(props.deletions)}</span>
    </span>
  );
}

type ISkeletonWidth = "short" | "medium" | "long";

const FILE_TITLE_WIDTH: Record<ISkeletonWidth, string> = {
  short: "h-3 w-2/5 max-w-52",
  medium: "h-3 w-1/2 max-w-64",
  long: "h-3 w-3/5 max-w-72",
};

const CODE_LINE_WIDTH: Record<ISkeletonWidth, string> = {
  short: "h-2.5 w-3/5",
  medium: "h-2.5 w-2/3",
  long: "h-2.5 w-4/5",
};

function DiffFileHeaderSkeleton(props: { titleWidth: ISkeletonWidth }) {
  return (
    <div class="flex h-8 items-center gap-2 px-2 pr-3">
      <div class="flex size-5 shrink-0 items-center justify-center">
        <Skeleton class="size-2.5" />
      </div>
      <Skeleton class="size-5 shrink-0" />
      <Skeleton shape="pill" class={FILE_TITLE_WIDTH[props.titleWidth]} />
      <div class="ml-auto flex shrink-0 items-center gap-2">
        <Skeleton shape="pill" class="h-3 w-5" />
        <Skeleton shape="pill" class="h-3 w-5" />
      </div>
    </div>
  );
}

function DiffCodeLineSkeleton(props: { width: ISkeletonWidth }) {
  return (
    <div class="flex items-center gap-3">
      <Skeleton shape="pill" class="h-2.5 w-5 shrink-0" />
      <Skeleton shape="pill" class={CODE_LINE_WIDTH[props.width]} />
    </div>
  );
}

export function DiffLoadingState(props: { label: string }) {
  return (
    <div
      class="min-h-0 flex-1 overflow-hidden bg-background"
      role="status"
      aria-live="polite"
      aria-label={props.label}
    >
      <DiffFileHeaderSkeleton titleWidth="medium" />
      <div class="flex h-6 items-center gap-2 px-2 pr-3">
        <div class="h-px flex-1 bg-border/40" />
        <Skeleton shape="pill" class="h-2.5 w-24" />
        <div class="h-px flex-1 bg-border/40" />
      </div>
      <div class="space-y-2 px-3 py-2">
        <DiffCodeLineSkeleton width="medium" />
        <DiffCodeLineSkeleton width="long" />
        <DiffCodeLineSkeleton width="short" />
      </div>
      <DiffFileHeaderSkeleton titleWidth="short" />
      <DiffFileHeaderSkeleton titleWidth="long" />
      <span class="sr-only">{props.label}</span>
    </div>
  );
}

function Picker(props: {
  label: string;
  ariaLabel: string;
  variant: "secondary" | "ghost-muted";
  class?: string;
  menuClass?: string;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  return (
    <>
      <Button
        ref={setTrigger}
        size="xs"
        variant={props.variant}
        class={props.class}
        aria-label={props.ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => setOpen(!open())}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <span class="truncate">{props.label}</span>
        <ChevronDown class={PICKER_CHEVRON} />
      </Button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <MenuPopup
            anchor={anchor()}
            align="start"
            class={props.menuClass ?? ""}
            onClose={() => setOpen(false)}
          >
            {props.children}
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

export function DiffPanel(props: { panel: IDiffPanel }) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionDiffSettings = useSelect(diffSettings, session);
  const sessionDiffGitRepositories = useSelect(diffGitRepositories, session);
  const sessionDiffRepositoriesError = useSelect(diffRepositoriesError, session);
  const sessionDiffGitCwd = useSelect(diffGitCwd, session);
  const sessionDiffFolderIdentity = useSelect(diffFolderIdentity, session);
  const sessionProjectName = useSelect(projectName, session);
  const sessionFileSearchRoot = useSelect(fileSearchRoot, session);
  const sessionDiffRepositoryRoot = useSelect(diffRepositoryRoot, session);
  const sessionState = useEntity(session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const openThread = () => environmentState().Replica.OpenThreads[sessionState().ThreadId];
  const environmentWordWrap = useSelect(wordWrap, environment);
  const environmentCodeTheme = useSelect(codeTheme, environment);
  const environmentTimestampFormat = useSelect(timestampFormat, environment);
  const panel = () => props.panel;
  const settings = () => sessionDiffSettings();
  const turns = createMemo(() => {
    const held = openThread();
    return held === undefined ? [] : diffTurns(held);
  });
  const gitRepositories = () => sessionDiffGitRepositories();
  const gitRepository = () => pickGitRepository(gitRepositories(), panel().GitRepository);
  const ofSide = () => panel().ThreadId !== sessionState().ThreadId;
  const latestTurn = () => turns()[0]?.TurnCount ?? null;
  const [wrapOverride, setWrapOverride] = createSignal<boolean | null>(null);
  const wrap = () => wrapOverride() ?? environmentWordWrap();
  const folderName = () => sessionProjectName() ?? "Project folder";

  const sections = createMemo(() =>
    panel().Scope === "turn" && panel().Text !== null
      ? turnDiffSections(
          { diff: panel().Text ?? "", repositories: panel().Repositories },
          folderName(),
        )
      : [],
  );
  // Sections only matter when a repository changed; otherwise the turn has its one patch.
  const repositorySections = () =>
    sections().some((section) => section.repositoryPath !== null) ? sections() : [];
  const selectedSection = () =>
    repositorySections().find((section) => section.key === panel().Repository) ?? null;
  const gitScope = () => isGitScope(panel().Scope);
  const toolCall = createMemo(() => {
    const held = panel().ToolCall;
    return panel().Scope === "tool-call" && held != null
      ? toolCallDiff(held, sessionFileSearchRoot() ?? undefined)
      : null;
  });
  const cacheScope = () => `diff-panel:${environmentCodeTheme()}`;
  const listDiffs = createListedDiffs();
  // Plain copies: each patch that lands runs through every file, which is slow on tracked state.
  const files = createMemo(() => panel().Files?.map((file) => ({ ...file })));
  const patches = createMemo(() =>
    Object.fromEntries(
      Object.entries(panel().Patches).map(([path, held]) => [path, { ...held }] as const),
    ),
  );
  const collapsed = createMemo(() => ({ ...panel().Collapsed }));
  const listed = createMemo(() => {
    const held = files();
    return held === undefined ? null : listDiffs(held, patches(), cacheScope());
  });
  const patch = createMemo((): IRenderablePatch | null => {
    const held = listed();
    if (held !== null) return { Kind: "files", Files: held.flatMap((file) => file.Blocks) };
    if (gitScope()) return inPathOrder(gitPatch(panel().Text, cacheScope()));
    if (panel().Scope === "tool-call")
      return inPathOrder(recordedPatch(toolCall()?.Patch, cacheScope(), panel().IgnoreWhitespace));
    const shown = selectedSection() === null ? repositorySections() : [selectedSection()!];
    if (shown.length > 0) {
      return inPathOrder(
        renderablePatchSections(
          shown.map((section) => ({
            Key: section.key,
            RelativePath: section.relativePath,
            Diff: section.diff,
          })),
          cacheScope(),
        ),
      );
    }
    return inPathOrder(renderablePatch(panel().Text, cacheScope()));
  });
  const entries = createMemo(() => {
    const held = patch();
    return held?.Kind === "files" ? fileDiffEntries(held.Files, gitScope() ? "git" : "turn") : [];
  });
  const omittedFiles = () =>
    toolCall() !== null && patch()?.Kind === "files"
      ? Math.max(0, (panel().ToolCall?.changes?.length ?? 0) - entries().length)
      : 0;
  const listedByPath = createMemo(
    () => new Map(listed()?.map((file) => [file.File.Path, file] as const)),
  );
  // Follows `revealDiffFile` in stock's DiffPanel.tsx: the file a view opened the diff at shows
  // expanded until it's collapsed by hand.
  const revealed = createMemo(() => {
    const file = panel().File;
    if (file === null) return null;
    return entries().find((entry) => fileDiffPath(entry.FileDiff) === file)?.Key ?? null;
  });
  const preferences = () => environmentState().Local.Preferences;
  const foldedKeys = createMemo(() => {
    const chosen = collapsed();
    const opened = revealed();
    const byDefault = settings().FilesCollapsed && panel().Scope !== "tool-call";
    return new Set(
      entries()
        .filter(({ Key }) => chosen[Key] ?? (Key === opened ? false : byDefault))
        .map((entry) => entry.Key),
    );
  });
  const testPaths = createMemo(() => {
    const paths =
      files()?.map((file) => file.Path) ?? entries().map((entry) => fileDiffPath(entry.FileDiff));
    return new Set(paths.filter(isTestChangedFile));
  });
  const testFiles = () => testPaths().size;
  // Follows `repositoryFileTarget` and `openDiffFile` in stock's DiffPanel.tsx and
  // openDiffFilePrimaryAction in apps/web/src/diffFileActions.ts: the Files preview reads below the
  // thread's folder, so a repository outside it opens in the editor.
  const outsideFolder = (path: string): string | null => {
    const match = repositorySectionForPath(repositorySections(), path);
    if (match === null || isRelativePathInsideFolder(match.section.relativePath)) return null;
    const cwd = gitRepositories().Repositories.find(
      (held) => held.RepositoryPath === match.section.repositoryPath,
    )?.Cwd;
    return cwd === undefined ? match.path : joinPath(cwd, match.path);
  };
  const workspacePath = (path: string, projectRoot: string): string | null => {
    const inSection = repositorySectionForPath(repositorySections(), path) !== null;
    return diffPathForWorkspace({
      filePath: path,
      workspaceRoot: projectRoot,
      repositoryRoot:
        inSection || panel().Scope === "tool-call"
          ? undefined
          : (sessionDiffRepositoryRoot() ?? undefined),
    });
  };
  /** Where a file is on the server's disk, or null when that isn't known. */
  const absolutePath = (path: string): string | null => {
    const projectRoot = sessionFileSearchRoot();
    if (projectRoot === null) return null;
    const repository = gitScope() ? gitRepository() : null;
    if (repository !== null) return joinHostPath(repository.Cwd, path);
    const outside = outsideFolder(path);
    if (outside !== null) return isAbsolutePath(outside) ? outside : null;
    const inside = workspacePath(path, projectRoot);
    return inside === null ? null : joinHostPath(projectRoot, inside);
  };
  // Only these scopes end at the working tree, the one version of an image that can be shown.
  const workingTreeImage = (path: string): string | null =>
    (panel().Scope === "branch" || panel().Scope === "unstaged") &&
    isWorkspaceImagePreviewPath(path)
      ? absolutePath(path)
      : null;
  const shownFiles = createMemo(() => {
    const hiddenTests = preferences().DiffHidesTests ? testPaths() : null;
    const openedAtPath = panel().File;
    const byPath = listedByPath();
    const folded = foldedKeys();
    const read = patches();
    const seen = new Set<string>();
    return entries().flatMap((entry): IShownFile[] => {
      const { FileDiff: fileDiff } = entry;
      const path = fileDiffPath(fileDiff);
      if (path !== openedAtPath && hiddenTests?.has(path)) return [];
      const file = byPath.get(path);
      const repeated = seen.has(path) || (file?.Blocks.length ?? 0) > 1;
      seen.add(path);
      const isFolded = folded.has(entry.Key);
      const unread = file !== undefined && !file.HasLines;
      return [
        {
          Entry: entry,
          Collapsed: isFolded || unread,
          Wanted: unread && !isFolded && read[path] === undefined,
          Stat:
            file === undefined || repeated
              ? null
              : { additions: file.File.Additions, deletions: file.File.Deletions },
          Problem: file?.Problem ?? null,
          Image:
            !unread &&
            fileDiff.hunks.length === 0 &&
            fileDiff.type !== "deleted" &&
            workingTreeImage(path) !== null
              ? path
              : null,
        },
      ];
    });
  });
  const treeFiles = createMemo(
    () => diffTreeFiles(shownFiles().map((file) => file.Entry.FileDiff)),
    { equals: sameTreeFiles },
  );
  const allCollapsed = () =>
    shownFiles().length > 0 && shownFiles().every((file) => foldedKeys().has(file.Entry.Key));
  const stat = createMemo(() => {
    const held = files();
    if (held === undefined) return diffLineStat(entries().map((entry) => entry.FileDiff));
    return {
      additions: held.reduce((sum, file) => sum + file.Additions, 0),
      deletions: held.reduce((sum, file) => sum + file.Deletions, 0),
    };
  });

  const [treePick, setTreePick] = createSignal<(IJump & { Panel: string }) | null>(null);
  // A pick's ids start at 1, so it never reads as the file the diff opened at.
  const jump = createMemo((): IJump | null => {
    const pick = treePick();
    if (pick !== null && pick.Panel === panel().$Id) return pick;
    const key = revealed();
    return key === null ? null : { Key: key, Id: 0 };
  });
  const openedAt = createMemo((): IJump | null => {
    const file = panel().File;
    return file === null ? null : { Key: file, Id: 0 };
  });
  const pickFile = (path: string) => {
    const key = shownFiles().find((file) => fileDiffPath(file.Entry.FileDiff) === path)?.Entry.Key;
    if (key === undefined) return;
    void dispatch(setDiffFilesCollapsed, session, [key], false);
    if (panel().Files !== undefined) void dispatch(loadPatches, panel(), [path]);
    setTreePick((held) => ({ Key: key, Id: (held?.Id ?? 0) + 1, Panel: panel().$Id }));
  };
  const [rowWidth, setRowWidth] = createSignal(0);
  const measure = cleanupRef((row: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setRowWidth(row.clientWidth));
    observer.observe(row);
    return () => observer.disconnect();
  });
  const treeWidth = () =>
    preferences().DiffTreeWidth ?? Math.min(TREE_WIDTH, rowWidth() * TREE_SHARE);
  const showTests = () => void dispatch(setPreferences, environment, { DiffHidesTests: false });

  const scopeLabel = () => {
    const held = panel();
    if (held.Scope === "branch") return "Changes";
    if (held.Scope === "unstaged") return "Uncommitted";
    if (held.Scope === "commit") return held.Commit?.Subject ?? "Commit";
    if (held.Scope === "tool-call") return "Tool call";
    // The server records no checkpoints for a side chat, so only a subagent's turn shows here.
    if (ofSide()) return `Subagent turn ${held.TurnCount ?? "?"}`;
    if (held.TurnCount !== null && held.TurnCount === latestTurn()) return "Latest turn";
    return `Turn ${held.TurnCount ?? "?"}`;
  };
  const scopeValue = () => {
    const held = panel();
    if (held.Scope !== "turn") return held.Scope;
    if (ofSide()) return "";
    return held.TurnCount === latestTurn() ? "latest" : `turn:${held.TurnCount}`;
  };
  const chooseScope = (value: string) => {
    if (value === "branch" || value === "unstaged" || value === "latest")
      void dispatch(chooseDiffScope, session, value);
    else if (value.startsWith("turn:"))
      void dispatch(openDiff, session, "turn", Number(value.slice(5)));
  };
  // A file without lines shows folded whatever was chosen for it, so a click always unfolds it.
  const toggleFile = (key: string) => {
    const file = shownFiles().find((held) => held.Entry.Key === key);
    if (file === undefined) return;
    void dispatch(setDiffFilesCollapsed, session, [key], !file.Collapsed);
    if (file.Collapsed && panel().Files !== undefined)
      void dispatch(loadPatches, panel(), [fileDiffPath(file.Entry.FileDiff)]);
  };
  const imageResource = (path: string) => {
    const cwd = sessionFileSearchRoot() ?? "";
    const resource = workspaceMediaResource("image", panel().ThreadId, path, cwd);
    return sessionState().NewThreadProjectId === null ? resource : draftFileResource(resource, cwd);
  };
  const openFile = (path: string) => {
    const projectRoot = sessionFileSearchRoot();
    if (projectRoot === null) return;
    const repository = gitScope() ? gitRepository() : null;
    if (repository !== null) {
      const target = repositoryFileTarget(path, repository.Cwd, projectRoot);
      if ("Workspace" in target) void dispatch(openFileAction, session, target.Workspace, null);
      else void dispatch(openInEditor, environment, target.Editor, projectRoot, undefined, true);
      return;
    }
    const outside = outsideFolder(path);
    if (outside !== null) {
      void dispatch(openInEditor, environment, outside, projectRoot, undefined, true);
      return;
    }
    const inside = workspacePath(path, projectRoot);
    if (inside !== null) void dispatch(openFileAction, session, inside, null);
  };
  const canOpenFiles = useCanOpenFiles();
  const [menu, setMenu] = createSignal<{
    Name: string;
    Path: string;
    At: { X: number; Y: number };
  } | null>(null);
  const showMenu = (name: string, at: { X: number; Y: number }) => {
    const path = absolutePath(name);
    if (path !== null && canOpenFiles()) setMenu({ Name: name, Path: path, At: at });
  };
  const loadFile = async (fileDiff: FileDiffMetadata) => {
    const name = fileDiffPath(fileDiff);
    const read = await dispatch(readFileContents, panel(), {
      ChangeType: fileDiff.type,
      OldPath: fileDiff.prevName ?? name,
      NewPath: name,
    });
    if (read === undefined) throw new Error("The diff closed before its file was read.");
    const files = "Error" in read ? null : expandedFiles(fileDiff, read);
    if (files !== null) return files;
    const reason =
      "Error" in read
        ? read.Error
        : "This file changed since the diff was loaded. Refresh the diff to expand it.";
    toastManager.add({ type: "error", title: "Couldn't expand the diff", description: reason });
    throw new Error(reason);
  };
  const lastRead = createMemo((held?: number) => panel().ReadAt || (held ?? 0));
  // Follows `comparisonHeadRef` and `comparisonBaseRef` in stock's DiffPanel.tsx.
  const headRef = () =>
    panel().HeadRef ?? (gitRepository() === null ? openThread()?.Thread?.branch : null) ?? "HEAD";
  const baseRef = () => panel().BaseRef ?? panel().ComparesWith ?? "Automatic";
  const gitCheckout = createMemo(() => {
    const cwd = sessionDiffGitCwd();
    return cwd === null ? null : { EnvironmentId: environmentState().EnvironmentId, Cwd: cwd };
  });
  // The project's remote is its own folder's; another repository's commits aren't on it.
  const commitUrl = (sha: string) =>
    gitRepository() === null ? projectCommitUrl(sessionDiffFolderIdentity(), sha) : null;
  const sectionTitle = () => {
    const held = panel();
    if (held.Scope === "turn") return `Turn ${held.TurnCount ?? "?"}`;
    if (held.Scope === "commit")
      return held.Commit?.Subject ?? `Commit ${shortSha(held.Commit?.Sha ?? "")}`;
    return scopeLabel();
  };
  const sectionId = createMemo(() => diffSectionId(panel(), turns()));
  const comments = createMemo(() => diffComments(sessionState(), sectionId()), {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const written = () => diffNote(panel(), sectionId());
  // Without its text, so typing draws only the card again.
  const writing = createMemo(() => {
    const note = written();
    return note && { FileKey: note.FileKey, Record: { ...note.Record } };
  });
  const notes: IDiffNotes = {
    get Section() {
      return { Id: sectionId(), Title: sectionTitle() };
    },
    get Comments() {
      return comments();
    },
    get Writing() {
      return writing();
    },
    get Text() {
      return written()?.Text ?? "";
    },
    Begin: (FileKey, Record) => void dispatch(beginDiffNote, panel(), { FileKey, Record }),
    Write: (text) => void dispatch(writeDiffNote, panel(), text),
    Cancel: () => void dispatch(dropDiffNote, panel()),
    Finish: (record, text) => void dispatch(finishDiffNote, session, record, text),
    Delete: (id) => void dispatch(removeContextRecord, session, id),
    Voice: useFieldVoice(() => {
      const note = written();
      return note && { Kind: "diffNote", NoteId: note.Record.contextId };
    }),
  };
  const loading = useInFlight(loadDiff, () => props.panel);
  const refreshing = createMemo(
    () => loading() || Object.values(panel().Patches).some((held) => held.State === "reading"),
  );

  return (
    <>
      <div
        class="@container/diff-header flex min-h-10 shrink-0 items-center border-b border-border/60 bg-background"
        data-surface-subheader
      >
        <div class="flex w-full min-w-0 items-center justify-between gap-2 px-2 @max-[30rem]/diff-header:flex-wrap @max-[30rem]/diff-header:gap-y-1 @max-[30rem]/diff-header:py-1.5">
          <div class="@container/diff-refs flex min-w-0 flex-1 items-center gap-3">
            <Picker
              label={scopeLabel()}
              ariaLabel={`Diff scope: ${scopeLabel()}`}
              variant="secondary"
              class={
                repositorySections().length > 0 || panel().Scope === "commit"
                  ? "max-w-full min-w-14 shrink"
                  : "max-w-full"
              }
            >
              <>
                <MenuRadioGroup value={scopeValue()} onValueChange={chooseScope}>
                  <MenuRadioItem value="branch" closeOnClick>
                    Changes
                  </MenuRadioItem>
                  <MenuRadioItem value="unstaged" closeOnClick>
                    Uncommitted
                  </MenuRadioItem>
                  <Show when={turns().length > 0}>
                    <MenuRadioItem value="latest" closeOnClick>
                      Latest turn
                    </MenuRadioItem>
                  </Show>
                </MenuRadioGroup>
                <Show when={turns().length > 0}>
                  <MenuSub>
                    <MenuSubTrigger>Turn</MenuSubTrigger>
                    <MenuSubPopup>
                      <MenuRadioGroup
                        value={
                          panel().Scope === "turn" && !ofSide() ? `turn:${panel().TurnCount}` : ""
                        }
                        onValueChange={chooseScope}
                      >
                        <For each={turns()}>
                          {(turn) => (
                            <MenuRadioItem value={`turn:${turn.TurnCount}`} closeOnClick>
                              <span class="flex items-center gap-2">
                                <span>Turn {turn.TurnCount}</span>
                                <span class="ml-auto text-xs text-muted-foreground tabular-nums">
                                  {shortTimestamp(turn.CompletedAt, environmentTimestampFormat())}
                                </span>
                              </span>
                            </MenuRadioItem>
                          )}
                        </For>
                      </MenuRadioGroup>
                    </MenuSubPopup>
                  </MenuSub>
                </Show>
                <Show when={gitCheckout()}>
                  {(checkout) => (
                    <CommitsMenu
                      checkout={checkout()}
                      baseRef={panel().ComparesWith ?? null}
                      selected={panel().Scope === "commit" ? (panel().Commit?.Sha ?? null) : null}
                      urlOf={commitUrl}
                      onPick={(commit) => {
                        if (commit === null) void dispatch(openDiff, session, "branch", null);
                        else void dispatch(openDiffCommit, session, commit.Sha, commit.Subject);
                      }}
                    />
                  )}
                </Show>
              </>
            </Picker>
            <Show when={panel().Scope === "commit" && panel().Commit?.Sha}>
              {(sha) => (
                <Show
                  when={commitUrl(sha())}
                  fallback={
                    <span class="shrink-0 font-mono text-xs text-muted-foreground">
                      {shortSha(sha())}
                    </span>
                  }
                >
                  {(url) => (
                    <a
                      href={url()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="shrink-0 font-mono text-xs text-muted-foreground underline underline-offset-4"
                      data-tip={url()}
                    >
                      {shortSha(sha())}
                    </a>
                  )}
                </Show>
              )}
            </Show>
            <Show when={gitScope() && gitRepositories().Repositories.length > 0}>
              <Picker
                label={gitRepository()?.Name ?? folderName()}
                ariaLabel={`Repository: ${gitRepository()?.Name ?? folderName()}`}
                variant="ghost-muted"
                class="max-w-48 min-w-14 shrink"
                menuClass="max-h-80 max-w-72"
              >
                <MenuRadioGroup
                  value={gitRepository()?.RepositoryPath ?? THREAD_FOLDER}
                  onValueChange={(value) =>
                    void dispatch(
                      selectDiffGitRepository,
                      session,
                      value === THREAD_FOLDER ? null : value,
                    )
                  }
                >
                  <Show when={gitRepositories().FolderIsRepository}>
                    <MenuRadioItem value={THREAD_FOLDER} closeOnClick>
                      <span class="min-w-0 truncate">{folderName()}</span>
                    </MenuRadioItem>
                  </Show>
                  <For each={gitRepositories().Repositories}>
                    {(repository) => (
                      <MenuRadioItem value={repository.RepositoryPath} closeOnClick>
                        <span class="min-w-0 truncate">{repository.Name}</span>
                      </MenuRadioItem>
                    )}
                  </For>
                </MenuRadioGroup>
              </Picker>
            </Show>
            <Show when={repositorySections().length > 0}>
              <Picker
                label={selectedSection()?.name ?? "All repositories"}
                ariaLabel={`Repository: ${selectedSection()?.name ?? "All repositories"}`}
                variant="ghost-muted"
                class="max-w-48 min-w-14 shrink"
                menuClass="max-h-80 max-w-72"
              >
                <MenuRadioGroup
                  value={selectedSection()?.key ?? ALL_REPOSITORIES}
                  onValueChange={(value) =>
                    void dispatch(
                      selectDiffRepository,
                      session,
                      value === ALL_REPOSITORIES ? null : value,
                    )
                  }
                >
                  <MenuRadioItem value={ALL_REPOSITORIES} closeOnClick>
                    All repositories
                  </MenuRadioItem>
                  <For each={repositorySections()}>
                    {(section) => (
                      <MenuRadioItem value={section.key} closeOnClick>
                        <span class="flex min-w-0 items-center gap-3">
                          <span class="min-w-0 truncate">{section.name}</span>
                          <Show
                            when={
                              section.relativePath !== "" && section.relativePath !== section.name
                            }
                          >
                            <span class="ml-auto min-w-0 truncate text-xs text-muted-foreground">
                              {section.relativePath}
                            </span>
                          </Show>
                        </span>
                      </MenuRadioItem>
                    )}
                  </For>
                </MenuRadioGroup>
              </Picker>
            </Show>
            <Show when={panel().Scope === "branch"}>
              <span
                class="flex max-w-full min-w-0 items-center gap-2 overflow-hidden text-xs text-muted-foreground"
                role="group"
                aria-label={`Comparing ${headRef()} against ${baseRef()}`}
              >
                <span
                  class="max-w-48 min-w-0 truncate @max-[20rem]/diff-refs:hidden"
                  data-tip={`${headRef()} → ${baseRef()}`}
                >
                  {headRef()}
                </span>
                <ArrowRight class="size-3.5 shrink-0 opacity-70 @max-[20rem]/diff-refs:hidden" />
                <span class="hidden @max-[20rem]/diff-refs:inline">vs</span>
                <Show
                  when={gitCheckout()}
                  fallback={<span class="max-w-48 min-w-0 truncate">{baseRef()}</span>}
                >
                  {(checkout) => (
                    <BaseRefPicker
                      checkout={checkout()}
                      label={baseRef()}
                      head={headRef()}
                      selected={panel().ComparesWith ?? null}
                      onPick={(ref) => void dispatch(compareDiffWith, session, ref)}
                    />
                  )}
                </Show>
              </span>
            </Show>
          </div>
          <Show when={entries().length > 0}>
            <span class="shrink-0 text-[0.625rem]">
              <Counts additions={stat().additions} deletions={stat().deletions} />
            </span>
          </Show>
          <div class="flex shrink-0 items-center gap-1 @max-[30rem]/diff-header:basis-full @max-[30rem]/diff-header:justify-end">
            <Show when={gitScope()}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={refreshing() ? "Refreshing diff" : "Refresh diff"}
                data-tip={refreshing() ? "Refreshing diff…" : "Refresh diff"}
                onClick={() => dispatch(refreshDiff, session)}
              >
                <RefreshIcon size="sm" refreshing={refreshing()} />
              </Button>
            </Show>
            <Show when={shownFiles().length > 0}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={allCollapsed() ? "Expand all files" : "Collapse all files"}
                data-tip={allCollapsed() ? "Expand all files" : "Collapse all files"}
                onClick={() =>
                  void dispatch(
                    setDiffFilesCollapsed,
                    session,
                    shownFiles().map((file) => file.Entry.Key),
                    !allCollapsed(),
                  )
                }
              >
                <Show when={allCollapsed()} fallback={<ChevronsDownUp class="size-3.5" />}>
                  <ChevronsUpDown class="size-3.5" />
                </Show>
              </Button>
            </Show>
            <ToggleGroup
              aria-label="Diff layout"
              class="shrink-0"
              variant="segmented"
              value={[settings().Split ? "split" : "stacked"]}
              onValueChange={(value) => {
                const next = value[0];
                if (next === "stacked" || next === "split") {
                  void dispatch(writeSetting, environment, {
                    Store: "client",
                    Patch: { diffLayout: next },
                  });
                }
              }}
            >
              <GroupToggle aria-label="Stacked diff view" value="stacked">
                <Rows3 class="size-3.5" />
              </GroupToggle>
              <GroupToggle aria-label="Split diff view" value="split">
                <Columns2 class="size-3.5" />
              </GroupToggle>
            </ToggleGroup>
            <Toggle
              variant="ghost"
              size="sm"
              pressed={wrap()}
              aria-label={wrap() ? "Disable diff line wrapping" : "Enable diff line wrapping"}
              data-tip={wrap() ? "Disable line wrapping" : "Enable line wrapping"}
              onClick={() => setWrapOverride(!wrap())}
            >
              <TextWrap class="size-3.5" />
            </Toggle>
            <Toggle
              variant="ghost"
              size="sm"
              pressed={panel().IgnoreWhitespace}
              aria-label={
                panel().IgnoreWhitespace ? "Show whitespace changes" : "Hide whitespace changes"
              }
              data-tip={
                panel().IgnoreWhitespace ? "Show whitespace changes" : "Hide whitespace changes"
              }
              onClick={() => dispatch(toggleDiffWhitespace, session)}
            >
              <Pilcrow class="size-3.5" />
            </Toggle>
            <Show when={testFiles() > 0}>
              <Toggle
                variant="ghost"
                size="sm"
                pressed={preferences().DiffHidesTests}
                aria-label="Hide test files"
                data-tip={
                  preferences().DiffHidesTests
                    ? `Show ${testFiles()} hidden test ${testFiles() === 1 ? "file" : "files"}`
                    : "Hide test files"
                }
                onClick={() =>
                  void dispatch(setPreferences, environment, {
                    DiffHidesTests: !preferences().DiffHidesTests,
                  })
                }
              >
                <FlaskConicalOff class="size-3.5" />
              </Toggle>
            </Show>
            <Show when={shownFiles().length > 0}>
              <Toggle
                variant="ghost"
                size="sm"
                pressed={preferences().DiffTreeOpen}
                aria-label={preferences().DiffTreeOpen ? "Hide file tree" : "Show file tree"}
                data-tip={preferences().DiffTreeOpen ? "Hide file tree" : "Show file tree"}
                onClick={() =>
                  void dispatch(setPreferences, environment, {
                    DiffTreeOpen: !preferences().DiffTreeOpen,
                  })
                }
              >
                <FolderTree class="size-3.5" />
              </Toggle>
            </Show>
          </div>
        </div>
      </div>
      <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <Show when={panel().Incomplete && (entries().length > 0 || panel().Error !== undefined)}>
          <p class={NOTICE}>
            {panel().Error === undefined
              ? "Showing tracked changes. Checking untracked files..."
              : "Showing tracked changes. Untracked changes could not be loaded. Refresh to retry."}
          </p>
        </Show>
        <Show
          when={
            toolCall()?.Truncated || (panel().Truncated === true && panel().Files === undefined)
          }
        >
          <p class={NOTICE}>This preview exceeds the size limit. Changes shown are incomplete.</p>
        </Show>
        <Show when={omittedFiles() > 0}>
          <p class={NOTICE}>
            This tool call changed {panel().ToolCall?.changes?.length} files. The recorded patch
            omits {omittedFiles()} of them.
          </p>
        </Show>
        <Show when={gitScope() && sessionDiffRepositoriesError()}>
          {(error) => (
            <div class="px-3 pt-2">
              <p class="mb-2 text-[0.6875rem] text-error/80">
                Couldn't list the project's other repositories: {error()}
              </p>
            </div>
          )}
        </Show>
        <Show when={panel().Error}>
          <div class="px-3 pt-2">
            <p class="mb-2 text-[0.6875rem] text-error/80">{panel().Error}</p>
          </div>
        </Show>
        <Switch>
          <Match
            when={
              panel().Scope === "turn" && !ofSide() && turns().length === 0 && panel().Text !== null
            }
          >
            <div class={EMPTY_STATE}>No completed turns yet.</div>
          </Match>
          <Match when={testFiles() > 0 && shownFiles().length === 0}>
            <div class={`${EMPTY_STATE} flex-wrap gap-2`}>
              <p>
                {testFiles()} test {testFiles() === 1 ? "file" : "files"} hidden
              </p>
              <Button size="xs" variant="link" onClick={showTests}>
                Show test files
              </Button>
            </div>
          </Match>
          <Match when={patch()?.Kind === "files"}>
            <div ref={measure} class="flex min-h-0 flex-1 overflow-hidden">
              <div class="min-h-0 min-w-0 flex-1">
                <DiffCodeView
                  files={shownFiles()}
                  split={settings().Split}
                  wrap={wrap()}
                  scheme={environmentCodeTheme()}
                  listed={listed() !== null}
                  reveal={jump()}
                  onToggle={toggleFile}
                  onOpen={openFile}
                  onWanted={(paths) => void dispatch(loadPatches, panel(), paths)}
                  onRetry={(path) => void dispatch(retryPatch, panel(), path)}
                  onMenu={showMenu}
                  copiedPath={(path) =>
                    formatFilePathForClipboard(path, sessionFileSearchRoot() ?? undefined)
                  }
                  loadFile={gitScope() ? loadFile : null}
                  notes={notes}
                  image={(name) => (
                    <Show when={workingTreeImage(name)} keyed>
                      {(path) => (
                        <DiffImage
                          resource={imageResource(path)}
                          name={name}
                          revision={lastRead()}
                        />
                      )}
                    </Show>
                  )}
                />
                <Presence when={menu()} keyed>
                  {(held) => (
                    <MenuPopup
                      anchor={held().At}
                      align="start"
                      sideOffset={0}
                      label={held().Name}
                      onClose={() => setMenu(null)}
                    >
                      <OpenFileItems path={held().Path} />
                    </MenuPopup>
                  )}
                </Presence>
              </div>
              <Show when={preferences().DiffTreeOpen}>
                <ExplorerPane
                  beside={true}
                  resizeLabel="Resize Changes files"
                  rowWidth={rowWidth()}
                  width={treeWidth()}
                  onWidth={(width) =>
                    dispatch(setPreferences, environment, { DiffTreeWidth: width })
                  }
                >
                  <Loading>
                    <DiffFileTree
                      label={`${scopeLabel()} files`}
                      files={treeFiles()}
                      scheme={codeScheme(environmentCodeTheme())}
                      selected={openedAt()}
                      onSelect={pickFile}
                    />
                  </Loading>
                </ExplorerPane>
              </Show>
            </div>
          </Match>
          <Match when={patch()} keyed>
            {(raw) =>
              raw.Kind === "raw" ? (
                <div class="min-h-0 flex-1 overflow-auto p-2">
                  <div class="space-y-2">
                    <p class="text-[0.6875rem] text-muted-foreground/75">{raw.Reason}</p>
                    <pre
                      class="max-h-[72vh] overflow-auto rounded-md border border-border/70 bg-background/70 p-3 font-mono text-[0.6875rem] leading-relaxed text-muted-foreground/90 data-wrap:whitespace-pre-wrap data-wrap:wrap-break-word"
                      data-wrap={wrap() ? "" : undefined}
                    >
                      {raw.Text}
                    </pre>
                  </div>
                </div>
              ) : null
            }
          </Match>
          <Match when={(toolCall()?.Content.length ?? 0) > 0}>
            <div class="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-xs">
              <p class="text-muted-foreground">
                The provider recorded file content without a diff.
              </p>
              <For each={toolCall()?.Content}>
                {(content) => (
                  <div class="space-y-1">
                    <p class="text-muted-foreground">{content.Label}</p>
                    <pre
                      class="overflow-auto font-mono text-[0.6875rem] data-wrap:whitespace-pre-wrap data-wrap:wrap-break-word"
                      data-wrap={wrap() ? "" : undefined}
                    >
                      {content.Text === "" ? "Empty content." : content.Text}
                    </pre>
                  </div>
                )}
              </For>
            </div>
          </Match>
          <Match
            when={(panel().Text === null || panel().Incomplete) && panel().Error === undefined}
          >
            <DiffLoadingState label={LOADING[panel().Scope]} />
          </Match>
          <Match when={panel().Scope === "tool-call" && toolCall()?.Patch === undefined}>
            <div class={EMPTY_STATE}>
              <p>No patch available for this selection.</p>
            </div>
          </Match>
          <Match when={panel().Text !== null && !panel().Incomplete}>
            <div class={EMPTY_STATE}>
              <p>No net changes in this selection.</p>
            </div>
          </Match>
          <Match when={panel().Error !== undefined}>
            <div class={EMPTY_STATE}>
              <p>No patch available for this selection.</p>
            </div>
          </Match>
        </Switch>
      </div>
    </>
  );
}

export default DiffPanel;
