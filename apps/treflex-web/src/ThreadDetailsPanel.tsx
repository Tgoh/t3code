import { changeRequestTerminologyFor } from "@t3tools/client-runtime/state/vcs";
import type { EditorId, VcsStatusResult } from "@t3tools/contracts";
import { useResource, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";
import { Dynamic, type JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  omit,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { editorIcon } from "./editorIcons";
import { editorLabel } from "./editors";
import { openWithEditor } from "./Files";
import { EditorLinkHint } from "./OpenInPicker";
import { setPreferences } from "./Preferences";
import { editorUnavailableReason } from "./remoteOpen";
import Environment from "./Environment";
import {
  buildMenuItems,
  defaultBranchDialogCopy,
  featureBranchUnavailableReason,
  gitBusy,
  gitElapsed,
  gitProgressText,
  type IGitMenuItem,
  type IGitQuickAction,
  menuItemDisabledReason,
  resolveQuickAction,
} from "./gitActions";
import {
  Check,
  ChevronDown,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  FileDiff,
  Folder,
  GitBranchPlus,
  GitCommitHorizontal,
  Info,
  SlidersHorizontal,
  SquarePen,
} from "./icons";
import GitWork, {
  commitExcluded,
  type IActionContext,
  type IDefaultBranchChoice,
  chooseDefaultBranch as chooseDefaultBranchAction,
  clearCommit,
  commitFromDialog,
  defaultBranchConfirm,
  openEditor as openEditorAction,
  pull,
  runGitAction,
  setCommitMessage,
  toggleCommitFile,
  type IGitWork,
} from "./GitWork";
import { DetailsIssueRows } from "./LinkedIssueRows";
import { threadIssues } from "./LinkedIssues";
import { LinkedPullRequestRows } from "./LinkedPullRequestRows";
import { detailsPullRequests, threadPullRequests } from "./LinkedPullRequests";
import type { IOpenThread } from "./OpenThread";
import { useOverlays } from "./overlays";
import ThreadDetails, {
  cancelGitAction,
  changesTotals,
  initGit,
  type IThreadDetails,
  refreshStatus,
} from "./ThreadDetails";
import { PublishRepositoryDialog } from "./PublishRepositoryDialog";
import { latestTaskSteps } from "./checklist";
import { contextWindow } from "./compaction";
import { DETAILS_ITEMS, detailsDensity, detailsVisibility } from "./detailsItems";
import { ThreadDetailsItemsMenu } from "./ThreadDetailsItemsMenu";
import { LineageSection } from "./ThreadDetailsLineage";
import { SourceControlIcon } from "./sourceControlIcon";
import {
  ContextSection,
  LimitsSection,
  MachineLoadSection,
  TasksSection,
} from "./ThreadDetailsRows";
import { createScriptsRow } from "./ThreadDetailsScripts";
import { ServersSection } from "./ThreadDetailsServers";
import { type IMenuAnchor, SplitRow } from "./ThreadDetailsSplitRow";
import { MachineRow, WorkspaceRow } from "./ThreadDetailsWorkspace";
import { createBranchPicker } from "./ThreadDetailsBranches";
import { draftWorkspace } from "./newThreadWorkspace";
import { ICON_ACTION, LABEL, ROW, SECTION, TINT, UNDIVIDED_SECTION } from "./threadDetailsStyles";
import ThreadSession, { diffGitRepositories, openDiff } from "./ThreadSession";
import { useTick } from "./AgentElapsed";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import { MenuItem, MenuItemLabel, MenuPopup } from "./ui/Menu";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  focusTextarea,
} from "./ui/Dialog";
import { Presence } from "./ui/Presence";
import { ScrollArea } from "./ui/ScrollArea";
import { Skeleton } from "./ui/Skeleton";
import { Spinner } from "./ui/Spinner";
import { Textarea } from "./ui/Textarea";
import { ADDED_TEXT, DIFF_COUNTS, REMOVED_TEXT } from "./ui/notes";
import { editors, openInEditor, openMode, preferEditor } from "./Environment";

const COMMIT_DIALOG_TITLE = "Commit changes";
const COMMIT_DIALOG_DESCRIPTION =
  "Review and confirm your commit. Leave the message blank to auto-generate one.";

const STATUS_ROW =
  "grid min-h-8 w-full min-w-0 cursor-default grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[1.125rem] items-center gap-x-2.5 rounded-[8px] border border-transparent px-2.5 py-1.5 text-left text-[0.8125rem] font-medium text-[color-mix(in_srgb,var(--foreground)_80%,transparent)] [&>svg]:size-4 [&>svg.brand-icon]:text-foreground [&>svg:not(.brand-icon)]:text-muted-foreground";
const ERROR = "mx-2.5 mt-0.5 mb-1 text-[0.75rem] text-error-foreground wrap-anywhere";
const NOTE = "m-0 px-2 py-1.5 text-xs";

const actionContext = (status: VcsStatusResult | null): IActionContext => ({
  RefName: status?.refName ?? null,
  IsDefaultRef: status?.isDefaultRef ?? false,
  HasWorkingTreeChanges: status?.hasWorkingTreeChanges ?? false,
  ChangeRequest: changeRequestTerminologyFor(status).shortLabel,
});

const formatCount = (count: number) =>
  count >= 10_000 ? `${Math.round(count / 1000)}k` : String(count);

function QuickActionIcon(props: { action: IGitQuickAction; status: VcsStatusResult | null }) {
  const kind = () => {
    const action = props.action;
    if (action.kind === "open_publish") return "push";
    if (action.kind === "run_pull") return "pull";
    if (action.kind === "run_action") {
      if (action.action === "commit") return "commit";
      if (action.action === "push" || action.action === "commit_push") return "push";
      return "forge";
    }
    if (action.label === "Commit") return "commit";
    if (action.label === "Push") return "push";
    return "info";
  };
  return (
    <Switch>
      <Match when={kind() === "commit"}>
        <GitCommitHorizontal />
      </Match>
      <Match when={kind() === "push"}>
        <CloudUpload />
      </Match>
      <Match when={kind() === "pull"}>
        <CloudDownload />
      </Match>
      <Match when={kind() === "forge"}>
        <SourceControlIcon kind={props.status?.sourceControlProvider?.kind} />
      </Match>
      <Match when={kind() === "info"}>
        <Info />
      </Match>
    </Switch>
  );
}

function MenuIcon(props: { item: IGitMenuItem; status: VcsStatusResult | null }) {
  return (
    <Switch>
      <Match when={props.item.icon === "commit"}>
        <GitCommitHorizontal />
      </Match>
      <Match when={props.item.icon === "push"}>
        <CloudUpload />
      </Match>
      <Match when={props.item.icon === "pr"}>
        <SourceControlIcon kind={props.status?.sourceControlProvider?.kind} />
      </Match>
    </Switch>
  );
}

function EditorIcon(props: { editor: string }) {
  return (
    <Show when={editorIcon(props.editor, navigator.platform)} fallback={<Folder />}>
      {(icon) => <Dynamic component={icon()} class="brand-icon" />}
    </Show>
  );
}

function GitElapsed(props: { startedAt: number }) {
  const now = useTick(() => true);
  return (
    <span aria-live="off" class="text-2xs font-normal text-muted-foreground tabular-nums">
      {gitElapsed(props.startedAt, now())}
    </span>
  );
}

function GitStatusRow(props: {
  icon: JSX.Element;
  label: string;
  detail: string | null;
  action: JSX.Element;
}) {
  return (
    <div class={`${STATUS_ROW} ${TINT}`} role="status" aria-atomic="false">
      {props.icon}
      <span class="min-w-0 truncate">{props.label}</span>
      <span class="flex h-4.5 items-center">{props.action}</span>
      <Show when={props.detail}>
        {(detail) => (
          <span
            class="col-start-2 min-w-0 truncate pt-0.5 text-2xs font-normal text-muted-foreground"
            data-tip={detail()}
          >
            {detail()}
          </span>
        )}
      </Show>
    </div>
  );
}

function CommitDialog(props: {
  status: VcsStatusResult;
  /** Undefined where no editor here can open the server's files. */
  onOpenFile: ((path: string) => void) | undefined;
  onClose: () => void;
  onCommit: (featureBranch: boolean, listed: string[]) => void;
}) {
  const work = useProvider(GitWork);
  const dispatch = useDispatch();
  const workState = useEntity(work);
  const excluded = createMemo(
    () => new Set(commitExcluded(workState().Commit, props.status.refName)),
  );
  const files = () => props.status.workingTree.files;
  const selected = () => files().filter((file) => !excluded().has(file.path));
  const cancel = () => {
    void dispatch(clearCommit, work);
    props.onClose();
  };
  const submit = (featureBranch: boolean) => {
    props.onCommit(
      featureBranch,
      files().map((file) => file.path),
    );
    props.onClose();
  };
  const toggle = (path: string) =>
    void dispatch(toggleCommitFile, work, path, props.status.refName);
  return (
    <Dialog onClose={cancel}>
      <DialogPopup initialFocus={focusTextarea}>
        <DialogHeader>
          <DialogTitle>{COMMIT_DIALOG_TITLE}</DialogTitle>
          <DialogDescription>{COMMIT_DIALOG_DESCRIPTION}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div class="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 rounded-[12px] border border-border bg-[color-mix(in_srgb,var(--muted)_72%,transparent)] p-3 text-[0.875rem]">
            <span class="text-muted-foreground">Branch</span>
            <span class="flex justify-between font-medium">
              {props.status.refName ?? "(detached HEAD)"}
              <Show when={props.status.isDefaultRef}>
                <span class="font-normal text-warning-foreground">Default branch</span>
              </Show>
            </span>
            <span class="text-muted-foreground">Files</span>
            <div class="col-span-full h-44 rounded-lg bg-card ring-1 ring-black/5 dark:bg-white/[0.025] dark:ring-white/5">
              <ScrollArea overlayScrollbars>
                <ul class="list-none space-y-1 p-1">
                  <For each={files()}>
                    {(file) => (
                      <li class="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent/50">
                        <label class="flex min-w-0 flex-1 items-center gap-2 font-mono text-[0.75rem]">
                          <Checkbox
                            aria-label={`Include ${file.path}`}
                            checked={!excluded().has(file.path)}
                            onCheckedChange={() => toggle(file.path)}
                          />
                          <span class={LABEL}>{file.path}</span>
                          <span class={DIFF_COUNTS}>
                            <span class={ADDED_TEXT}>+{formatCount(file.insertions)}</span> /{" "}
                            <span class={REMOVED_TEXT}>-{formatCount(file.deletions)}</span>
                          </span>
                        </label>
                        <Show when={props.onOpenFile}>
                          {(openFile) => (
                            <Button
                              variant="ghost"
                              size="icon-micro"
                              aria-label={`Open ${file.path} in editor`}
                              data-tip="Open in editor"
                              onClick={() => openFile()(file.path)}
                            >
                              <SquarePen />
                            </Button>
                          )}
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </ScrollArea>
            </div>
            <span class={`${DIFF_COUNTS} col-span-full justify-self-end`}>
              <span class={ADDED_TEXT}>
                +{formatCount(selected().reduce((sum, file) => sum + file.insertions, 0))}
              </span>
              /
              <span class={REMOVED_TEXT}>
                -{formatCount(selected().reduce((sum, file) => sum + file.deletions, 0))}
              </span>
            </span>
          </div>
          <div class="space-y-1">
            <p class="text-sm font-medium">Commit message (optional)</p>
            <Textarea
              aria-label="Commit message (optional)"
              size="sm"
              placeholder="Leave empty to auto-generate"
              value={workState().Commit.Message}
              onInput={(event) => void dispatch(setCommitMessage, work, event.currentTarget.value)}
            />
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" size="sm" onClick={cancel}>
            Cancel
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={selected().length === 0}
            onClick={() => submit(true)}
          >
            Commit on new branch
          </Button>
          <Button size="sm" disabled={selected().length === 0} onClick={() => submit(false)}>
            Commit
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

interface IDetailsProps {
  /** The thread's branch, which stands in for git status until status arrives. */
  branch: string | null;
  running: boolean;
  shown: boolean;
  /** The room the card has, or 0 before the chat has been measured. */
  height: number;
  onClose?: () => void;
}

const CARD_BORDER = 2;

/** Whether a right-click there belongs to the field, link or selected text under it. */
function keepsOwnMenu(card: HTMLElement, target: EventTarget | null): boolean {
  if (!(target instanceof Element) || !card.contains(target)) return true;
  if (target.closest("input, textarea, [contenteditable], a[href]") !== null) return true;
  const selection = document.getSelection();
  return (
    selection !== null &&
    !selection.isCollapsed &&
    (card.contains(selection.anchorNode) || card.contains(selection.focusNode))
  );
}

/**
 * The card's density for the room it has, from its measured heights. Lists that scroll as they
 * grow don't count, or asking to see more would hide the sections above them.
 */
function createDensity(height: () => number, contentKey: () => string) {
  const [content, setContent] = createSignal<HTMLElement>();
  const [measured, setMeasured] = createSignal({ Key: "", Full: 0, Compact: 0 });
  const heights = () =>
    measured().Key === contentKey() ? measured() : { Key: contentKey(), Full: 0, Compact: 0 };
  const density = createMemo(() => (height() <= 0 ? "full" : detailsDensity(height(), heights())));
  createEffect(
    () => ({ Element: content(), Density: density(), Key: contentKey() }),
    ({ Element: element, Density: at, Key: key }) => {
      if (element === undefined || at === "essential") return;
      const observer = new ResizeObserver(() => {
        const growing = [...element.querySelectorAll<HTMLElement>("[data-details-grows]")];
        const fitting = growing.reduce(
          (sum, list) => sum - list.offsetHeight,
          element.offsetHeight + CARD_BORDER,
        );
        const field = at === "full" ? "Full" : "Compact";
        setMeasured((held) => {
          const same = held.Key === key;
          if (same && held[field] === fitting) return held;
          return { Full: 0, Compact: 0, ...(same ? held : {}), Key: key, [field]: fitting };
        });
      });
      observer.observe(element);
      return () => observer.disconnect();
    },
  );
  return { density, setContent };
}

function ContextWindow(props: { open: IOpenThread }) {
  const usage = useSelect(contextWindow, () => props.open);
  return <Show when={usage()}>{(held) => <ContextSection usage={held()} />}</Show>;
}

function ChangesLabel(props: { totals: ReturnType<typeof changesTotals>; failed: boolean }) {
  return (
    <>
      <FileDiff />
      <span class="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span>Changes</span>
        <Show when={props.totals?.BaseRef !== undefined}>
          <span class="min-w-0 truncate font-normal text-muted-foreground">
            {props.totals?.BaseRef === null ? "Uncommitted" : `vs ${props.totals?.BaseRef}`}
          </span>
        </Show>
        <Show
          when={props.totals}
          fallback={
            <Show when={!props.failed}>
              <span class="ml-auto flex shrink-0 items-center gap-2 self-center ps-2">
                <Skeleton shape="pill" class="h-3 w-5" />
                <Skeleton shape="pill" class="h-3 w-5" />
                <span class="sr-only">Loading totals</span>
              </span>
            </Show>
          }
        >
          {(held) => (
            <span class="ml-auto flex flex-none gap-2 pl-2 font-mono text-muted-foreground tabular-nums">
              <span class={held().Insertions > 0 ? ADDED_TEXT : undefined}>
                +{formatCount(held().Insertions)}
              </span>
              <span class={held().Deletions > 0 ? REMOVED_TEXT : undefined}>
                -{formatCount(held().Deletions)}
              </span>
            </span>
          )}
        </Show>
      </span>
    </>
  );
}

const Body = (props: IDetailsProps) => {
  const details = useProvider(ThreadDetails);
  const dispatch = useDispatch();
  const detailsState = useEntity(details);
  const work = useProvider(GitWork);
  const workState = useEntity(work);
  const workDefaultBranchConfirm = useSelect(defaultBranchConfirm, work);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentEditors = useSelect(editors, environment);
  const environmentOpenMode = useSelect(openMode, environment);
  const status = useResource(() => detailsState(), "Details/Status");
  const running = useResource(() => detailsState(), "Details/GitProgress");
  const busy = () => gitBusy(running.value());
  const git = () => status.value()?.Status ?? null;
  const cwd = () => detailsState().Cwd;
  const [menu, setMenu] = createSignal<{
    Kind: "editor" | "git";
    Anchor: IMenuAnchor;
  } | null>(null);
  const branches = createBranchPicker({
    branch: () => props.branch,
    running: () => props.running,
  });
  const [committing, setCommitting] = createSignal(false);
  const [publishing, setPublishing] = createSignal(false);
  const scripts = createScriptsRow();
  const [choosing, setChoosing] = createSignal<{ X: number; Y: number } | null>(null);
  createEffect(
    () => props.shown,
    (shown) => {
      if (shown) return;
      setMenu(null);
      branches.close();
      scripts.close();
      setChoosing(null);
    },
    { defer: true },
  );

  const visible = createMemo(() => detailsVisibility(environmentState().Local.ClientSettings));
  const { density, setContent } = createDensity(
    () => props.height,
    () =>
      DETAILS_ITEMS.filter((item) => visible()[item.Id])
        .map((item) => item.Id)
        .join(),
  );
  const full = () => density() === "full";
  const showsOpenIn = () =>
    density() !== "essential" && visible().openIn && environmentEditors().Available.length > 0;
  const showsGitActions = () =>
    visible().gitActions && !quiet() && (full() || progress() !== null || notice() !== null);
  const isDraft = () => sessionState().NewThreadProjectId !== null;
  const draft = useSelect(draftWorkspace, session);
  const offersWorkspaces = () => draft()?.OffersModes ?? branches.isRepo();
  // With the machine row hidden, this one still says where the thread runs.
  const showsWorkspace = () =>
    full() && visible().workspace && (offersWorkspaces() || !visible().environment);
  const links = useSelect(threadPullRequests, session);
  const showsLinked = () => detailsPullRequests(links()).Current !== null;
  const showsScripts = () => visible().scripts;
  const showsChanges = () => visible().changes && !quiet();
  // Follows quietEmptyDraft in apps/web/src/components/GitActionsControl.tsx.
  const quiet = () =>
    isDraft() &&
    progress() === null &&
    notice() === null &&
    statusError() === null &&
    quick().disabled &&
    !totals()?.Insertions &&
    !totals()?.Deletions;
  const open = () => environmentState().Replica.OpenThreads[sessionState().ThreadId];
  const steps = createMemo(() => {
    const held = open();
    return visible().tasks && held !== undefined ? latestTaskSteps(held) : null;
  });

  const terminology = () => changeRequestTerminologyFor(git());
  const quick = createMemo(() =>
    resolveQuickAction(
      git(),
      busy(),
      git()?.isDefaultRef ?? false,
      git()?.hasPrimaryRemote ?? false,
    ),
  );
  const menuItems = createMemo(() =>
    buildMenuItems(git(), busy(), git()?.hasPrimaryRemote ?? false),
  );
  const totals = () => changesTotals(git(), detailsState().Changes);
  const statusError = () => status.value()?.Error ?? null;
  const trackedRepositories = useSelect(diffGitRepositories, session);
  // Stock doesn't ask a plain folder that tracks repositories to become one itself.
  const canInit = () =>
    git()?.isRepo === false &&
    draft()?.IsScratch !== true &&
    trackedRepositories().Repositories.length === 0;
  const showsInit = () => canInit() && visible().gitActions;
  const issues = useSelect(threadIssues, session);
  // Without a branch row, linked issues still need somewhere to show.
  const showsLooseIssues = () => visible().branch && !branches.isRepo() && issues().length > 0;
  const initializing = () =>
    running.value()?.isRunning === true && running.value()?.operation === "init";
  const canPublish = () => git()?.isRepo === true && !git()!.hasPrimaryRemote;
  const behindOnly = () => {
    const held = git();
    return (
      held !== null &&
      held.refName !== null &&
      !held.hasWorkingTreeChanges &&
      held.behindCount > 0 &&
      held.aheadCount === 0
    );
  };
  const openPullRequest = () => {
    const pr = git()?.pr;
    return pr?.state === "open" ? pr : null;
  };
  const preferredLabel = () => {
    const preferred = environmentEditors().Preferred;
    return preferred === null
      ? "Open in editor"
      : `Open in ${editorLabel(preferred, navigator.platform)}`;
  };
  // Follows OpenInPicker in apps/web/src/components/chat/OpenInPicker.tsx.
  const editorUnavailable = () =>
    editorUnavailableReason(
      environmentOpenMode(),
      environmentState().Label,
      environmentEditors().Available,
    );
  /** This client is on the server's machine, so what the server opens shows here. */
  const onHost = () => environmentOpenMode() === "local-exec";
  const closeMenu = () => setMenu(null);
  const toggleMenu = (kind: "editor" | "git", anchor: IMenuAnchor) => {
    if (menu()?.Anchor.Trigger === anchor.Trigger) closeMenu();
    else setMenu({ Kind: kind, Anchor: anchor });
  };
  const openEditor = (editor: EditorId | null) => {
    const target = editor ?? environmentEditors().Preferred;
    const folder = cwd();
    if (target !== null) void dispatch(preferEditor, environment, target);
    if (onHost() || target === null || folder === null) {
      void dispatch(openEditorAction, work, target);
      return;
    }
    void dispatch(openWithEditor, environment, folder, target, "Unable to open editor", true);
    void dispatch(setPreferences, environment, { EditorLinkOpened: true });
  };
  // Changed files are named from the repository's root, which needn't be the thread's folder.
  const fileOpener = (root: string | undefined) =>
    root === undefined || !onHost() || environmentEditors().Available.length === 0
      ? undefined
      : (path: string) =>
          void dispatch(
            openInEditor,
            environment,
            `${root.replace(/[\\/]+$/, "")}/${path}`,
            null,
            undefined,
            true,
          );

  const runQuick = () => {
    const action = quick();
    if (action.kind === "open_publish") return void setPublishing(true);
    if (action.kind === "run_pull") return void dispatch(pull, work);
    if (action.kind === "run_action" && action.action !== undefined) {
      void dispatch(
        runGitAction,
        work,
        {
          Action: action.action,
          CommitMessage: null,
          FilePaths: null,
          FeatureBranch: false,
          ExpectedBranch: null,
        },
        actionContext(git()),
      );
    }
  };
  const runMenuItem = (item: IGitMenuItem) => {
    closeMenu();
    if (item.disabled) return;
    if (item.dialogAction === "commit") return setCommitting(true);
    void dispatch(
      runGitAction,
      work,
      {
        Action: item.dialogAction === "push" ? "push" : "create_pr",
        CommitMessage: null,
        FilePaths: null,
        FeatureBranch: false,
        ExpectedBranch: null,
      },
      actionContext(git()),
    );
  };
  const pendingCopy = () => {
    const pending = workDefaultBranchConfirm()?.request;
    if (pending === undefined) return null;
    return defaultBranchDialogCopy({
      action: pending.Action,
      branchName: pending.Branch,
      includesCommit: pending.IncludesCommit,
      terminology: terminology(),
    });
  };
  const featureBranchBlock = () => {
    const pending = workDefaultBranchConfirm()?.request;
    return pending === undefined
      ? null
      : featureBranchUnavailableReason({
          action: pending.Action,
          branchName: pending.Branch,
          hasWorkingTreeChanges: git()?.hasWorkingTreeChanges ?? true,
        });
  };
  const chooseDefaultBranch = (choice?: IDefaultBranchChoice) => {
    const entry = workDefaultBranchConfirm();
    if (entry !== null) void dispatch(chooseDefaultBranchAction, work, entry.id, choice);
  };
  const notice = () => workState().Notice;
  const progress = createMemo(() => gitProgressText(running.value()));

  return (
    <div
      onContextMenu={(event) => {
        if (keepsOwnMenu(event.currentTarget, event.target)) return;
        event.preventDefault();
        setChoosing({ X: event.clientX, Y: event.clientY });
      }}
    >
      <div ref={setContent} class="group/details">
        <Show
          when={
            (full() && visible().environment) || showsWorkspace() || showsOpenIn() || showsScripts()
          }
        >
          <section class={SECTION} aria-label="Workspace">
            <Show when={full() && visible().environment}>
              <MachineRow badged={!visible().workspace && offersWorkspaces()} canOpen={onHost()} />
            </Show>
            <Show when={showsWorkspace()}>
              <WorkspaceRow />
            </Show>
            <Show when={showsOpenIn()}>
              <SplitRow
                label={editorUnavailable() === null ? preferredLabel() : "Open in editor"}
                icon={
                  <EditorIcon
                    editor={
                      editorUnavailable() === null ? (environmentEditors().Preferred ?? "") : ""
                    }
                  />
                }
                disabled={editorUnavailable() !== null}
                tip={editorUnavailable() ?? undefined}
                menuLabel="Choose editor"
                onRun={() => openEditor(null)}
                onMenu={(anchor) => toggleMenu("editor", anchor)}
              />
            </Show>
            <Show when={showsScripts()}>
              <scripts.Row />
              <Show when={sessionState().ScriptError}>
                {(error) => <p class={ERROR}>{error()}</p>}
              </Show>
            </Show>
          </section>
        </Show>

        <Show when={!branches.isRepo() && visible().branch && showsLinked()}>
          <section class={full() ? SECTION : UNDIVIDED_SECTION} aria-label="Pull requests">
            <LinkedPullRequestRows branch={null} />
          </section>
        </Show>
        <Show when={branches.isRepo() && (visible().branch || showsGitActions() || showsChanges())}>
          <section class={full() ? SECTION : UNDIVIDED_SECTION} aria-label="Version Control">
            <Show when={visible().branch}>
              <branches.Trigger class={ROW} labelClass={LABEL}>
                <ChevronDown class="ml-auto" />
              </branches.Trigger>
              <Show when={!branches.showsBase()}>
                <LinkedPullRequestRows branch={openPullRequest()} />
              </Show>
              <DetailsIssueRows />
            </Show>
            <Show when={showsGitActions()}>
              <Show
                when={progress() === null && notice() === null}
                fallback={
                  <Show
                    when={progress()}
                    fallback={
                      <GitStatusRow
                        icon={
                          <span class="grid size-4 place-items-center">
                            <Check aria-hidden="true" class="size-3.5 text-success" />
                          </span>
                        }
                        label={notice()?.Title ?? ""}
                        detail={notice()?.Description ?? null}
                        action={
                          <Show when={notice()?.Url}>
                            {(url) => (
                              <a
                                class={ICON_ACTION}
                                href={url()}
                                target="_blank"
                                rel="noopener"
                                aria-label="Open pull request"
                              >
                                <ExternalLink />
                              </a>
                            )}
                          </Show>
                        }
                      />
                    }
                  >
                    {(held) => (
                      <GitStatusRow
                        icon={<Spinner aria-hidden="true" size="md" tone="muted" />}
                        label={held().Status}
                        detail={held().Output}
                        action={
                          <Show
                            when={running.value()?.cancel}
                            fallback={
                              <Show when={held().StartedAt}>
                                {(startedAt) => <GitElapsed startedAt={startedAt()} />}
                              </Show>
                            }
                          >
                            <Button
                              size="xs"
                              variant="ghost-destructive"
                              class="-mr-1.5"
                              onClick={() => void dispatch(cancelGitAction, details)}
                            >
                              Cancel
                            </Button>
                          </Show>
                        }
                      />
                    )}
                  </Show>
                }
              >
                <SplitRow
                  label={quick().label}
                  icon={<QuickActionIcon action={quick()} status={git()} />}
                  disabled={quick().disabled}
                  tip={quick().disabled ? quick().hint : undefined}
                  menuLabel="Git action options"
                  menuDisabled={busy() || (git() === null && statusError() === null)}
                  onRun={runQuick}
                  onMenu={(anchor) => {
                    if (menu() === null) void dispatch(refreshStatus, details);
                    toggleMenu("git", anchor);
                  }}
                />
              </Show>
            </Show>
            <Show when={showsChanges()}>
              <button class={ROW} onClick={() => void dispatch(openDiff, session, null, null)}>
                <ChangesLabel totals={totals()} failed={statusError() !== null} />
              </button>
            </Show>
          </section>
        </Show>
        <Show when={showsInit() || showsLooseIssues()}>
          <section class={full() ? SECTION : UNDIVIDED_SECTION} aria-label="Version Control">
            <Show when={showsLooseIssues()}>
              <DetailsIssueRows />
            </Show>
            <Show when={showsInit()}>
              <button
                class={ROW}
                disabled={initializing()}
                onClick={() => void dispatch(initGit, details)}
              >
                <GitBranchPlus />
                <span class={LABEL}>{initializing() ? "Initializing..." : "Initialize Git"}</span>
              </button>
            </Show>
          </section>
        </Show>

        <Show when={full() && !isDraft() && props.shown && visible().servers}>
          <ServersSection threadId={sessionState().ThreadId} />
        </Show>
        <Show when={full() && !isDraft()}>
          <LineageSection
            threadId={sessionState().ThreadId}
            lineage={visible().lineage}
            sideChats={visible().sideChats}
          />
        </Show>
        <Show when={steps()}>{(held) => <TasksSection steps={held()} density={density()} />}</Show>
        <Show when={visible().usage}>
          <LimitsSection />
        </Show>
        <Show when={visible().context && open()}>{(held) => <ContextWindow open={held()} />}</Show>
        <Show when={props.shown && visible().machineLoad}>
          <MachineLoadSection />
        </Show>

        <div class="p-2 group-has-[section]/details:hidden">
          <button
            class={ROW}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setChoosing({ X: rect.left, Y: rect.bottom });
            }}
          >
            <SlidersHorizontal />
            <span class={LABEL}>Choose what to show</span>
          </button>
        </div>
      </div>

      <Presence when={choosing()} keyed>
        {(point) => (
          <MenuPopup anchor={point()} align="start" side="bottom" onClose={() => setChoosing(null)}>
            <ThreadDetailsItemsMenu />
          </MenuPopup>
        )}
      </Presence>

      <Presence when={menu()} keyed>
        {(held) => {
          const open = held();
          return (
            <MenuPopup
              anchor={open.Anchor.Row}
              trigger={open.Anchor.Trigger}
              align="end"
              class="w-(--anchor-width)"
              onClose={closeMenu}
            >
              <Show when={open.Kind === "editor" ? editorUnavailable() : null}>
                {(reason) => (
                  <MenuItem disabled>
                    <MenuItemLabel>{reason()}</MenuItemLabel>
                  </MenuItem>
                )}
              </Show>
              <Show when={open.Kind === "editor" && editorUnavailable() === null}>
                <For each={environmentEditors().Available}>
                  {(editor) => (
                    <MenuItem onClick={() => openEditor(editor)}>
                      <EditorIcon editor={editor} />
                      <MenuItemLabel>{editorLabel(editor, navigator.platform)}</MenuItemLabel>
                    </MenuItem>
                  )}
                </For>
                <EditorLinkHint />
              </Show>
              <Show when={open.Kind === "git"}>
                <For each={menuItems()}>
                  {(item) => {
                    const reason = () =>
                      menuItemDisabledReason({
                        item,
                        gitStatus: git(),
                        isBusy: busy(),
                        hasPrimaryRemote: git()?.hasPrimaryRemote ?? false,
                      });
                    const row = () => (
                      <MenuItem disabled={item.disabled} onClick={() => runMenuItem(item)}>
                        <MenuIcon item={item} status={git()} />
                        <MenuItemLabel>{item.label}</MenuItemLabel>
                      </MenuItem>
                    );
                    return (
                      <Show when={item.disabled && reason()} fallback={row()}>
                        {(text) => (
                          <span
                            class="block w-full cursor-not-allowed"
                            data-tip={text()}
                            data-tip-side="left"
                          >
                            {row()}
                          </span>
                        )}
                      </Show>
                    );
                  }}
                </For>
                <Show when={canPublish()}>
                  <MenuItem disabled={busy()} onClick={() => setPublishing(true)}>
                    <CloudUpload />
                    <MenuItemLabel>Publish repository...</MenuItemLabel>
                  </MenuItem>
                </Show>
                <Show when={git()?.refName === null}>
                  <p class={`${NOTE} text-warning`}>
                    Detached HEAD: create and check out a branch to enable push and{" "}
                    {terminology().singular} actions.
                  </p>
                </Show>
                <Show when={behindOnly()}>
                  <p class={`${NOTE} text-warning`}>Behind upstream. Pull/rebase first.</p>
                </Show>
                <Show when={statusError()}>
                  {(error) => <p class={`${NOTE} text-destructive`}>{error()}</p>}
                </Show>
              </Show>
            </MenuPopup>
          );
        }}
      </Presence>

      <branches.Menus class="w-(--anchor-width)" />

      <Presence when={committing() && git()}>
        {(held) => (
          <CommitDialog
            status={held()}
            onOpenFile={fileOpener(held().workingTree.rootPath)}
            onClose={() => setCommitting(false)}
            onCommit={(featureBranch, listed) =>
              void dispatch(commitFromDialog, work, featureBranch, listed, actionContext(held()))
            }
          />
        )}
      </Presence>

      <Presence when={publishing()}>
        {() => (
          <PublishRepositoryDialog
            checkout={{ EnvironmentId: detailsState().EnvironmentId, Cwd: cwd() }}
            offered={environmentState().Replica.Config?.settings.offeredSourceControlProviders}
            onClose={() => setPublishing(false)}
          />
        )}
      </Presence>

      <scripts.Popups />

      <Presence when={pendingCopy()}>
        {(copy) => (
          <Dialog onClose={() => chooseDefaultBranch()}>
            <DialogPopup size="xl">
              <DialogHeader>
                <DialogTitle>{copy().title}</DialogTitle>
                <DialogDescription>{copy().description}</DialogDescription>
                <Show when={featureBranchBlock()}>
                  {(reason) => <p class="text-xs text-muted-foreground">{reason()}</p>}
                </Show>
              </DialogHeader>
              <DialogFooter variant="bare" class="sm:flex-wrap sm:items-center">
                <Button
                  variant="outline"
                  size="sm"
                  class="w-full sm:mr-auto sm:w-auto"
                  onClick={() => chooseDefaultBranch()}
                >
                  Abort
                </Button>
                <Button
                  variant="outline"
                  size="sm-multiline"
                  class="w-full max-w-full sm:w-auto"
                  onClick={() => chooseDefaultBranch("continue")}
                >
                  {copy().continueLabel}
                </Button>
                <Button
                  size="sm-multiline"
                  class="w-full max-w-full sm:w-auto"
                  disabled={featureBranchBlock() !== null}
                  onClick={() => chooseDefaultBranch("featureBranch")}
                >
                  Check out feature branch & continue
                </Button>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
        )}
      </Presence>
    </div>
  );
};

const DetailsCard = (props: Parameters<typeof Body>[0] & { state: IThreadDetails }) => {
  return (
    <ThreadDetails value={props.state}>
      <Body {...props} />
    </ThreadDetails>
  );
};

const ThreadDetailsCardBody = (
  props: IDetailsProps & { details: IThreadDetails } & { state: IGitWork },
) => {
  const card = omit(props, "state", "details");
  return <DetailsCard {...card} state={props.details} />;
};
export const ThreadDetailsCard = (
  props: IDetailsProps & { details: IThreadDetails } & { state: IGitWork },
) => {
  return (
    <GitWork value={props.state}>
      <ThreadDetailsCardBody {...props} />
    </GitWork>
  );
};

/**
 * The card's frame: pinned in the chat's corner when it fits there, else a popover under the
 * header toggle, as ThreadDetailsCard in apps/web/src/components/chat/ThreadDetailsCard.tsx does.
 */
export function DetailsSurface(props: {
  inline: boolean;
  shown: boolean;
  /**
   * Under a maximized panel. Clear as well as invisible, because Chromium still paints the
   * blended layer of an invisible VS Code icon, over the panel.
   */
  covered: boolean;
  anchor: HTMLElement | undefined;
  cardRef: (card: HTMLElement) => void;
  onDismiss: () => void;
  children: JSX.Element;
}) {
  const [place, setPlace] = createSignal({ Top: 0, Right: 0 });
  const measure = () => {
    const rect = props.anchor?.getBoundingClientRect();
    if (rect === undefined) return;
    setPlace({ Top: rect.bottom + 8, Right: Math.max(8, window.innerWidth - rect.right - 4) });
  };
  const [card, setCard] = createSignal<HTMLElement>();
  const overlays = useOverlays();
  createEffect(
    () => (props.inline || !props.shown ? null : { Anchor: props.anchor }),
    (open) => {
      if (open === null) return;
      untrack(measure);
      return overlays.push({
        close: () => props.onDismiss(),
        contains: (node) =>
          card()?.contains(node) === true || props.anchor?.contains(node) === true,
      });
    },
  );
  onSettled(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  });
  return (
    <aside
      ref={(element) => {
        setCard(element);
        props.cardRef(element);
      }}
      class={`grid w-(--thread-details-panel-width) grid-rows-[minmax(0,1fr)] overflow-hidden rounded-[16px] data-[shown=false]:invisible data-[shown=false]:-translate-y-2 data-[shown=false]:opacity-0 in-[.panel-motion]:motion-safe:transition-[translate,opacity,visibility] in-[.panel-motion]:motion-safe:duration-(--panel-animation-duration) in-[.panel-motion]:motion-safe:ease-in-out border border-[color-mix(in_srgb,var(--foreground)_10%,transparent)] bg-[color-mix(in_srgb,var(--popover)_var(--glass-opacity),transparent)] shadow-[0_10px_25px_-5px_rgb(0_0_0/12%)] backdrop-blur-(--glass-blur) backdrop-saturate-(--glass-saturation) ${props.covered ? "opacity-0 transition-none!" : ""} ${props.inline ? "absolute top-[calc(12px+var(--find-height,0px))] right-[12px] z-30 max-h-[calc(100%-24px-var(--find-height,0px))]" : "fixed z-70 max-h-[calc(100dvh-6.5rem)] max-w-[calc(100vw-16px)]"}`}
      role="region"
      aria-label="Thread details"
      data-thread-details-card
      data-shown={props.shown ? "true" : "false"}
      inert={!props.shown}
      style={props.inline ? undefined : { top: `${place().Top}px`, right: `${place().Right}px` }}
    >
      <ScrollArea scrollFade overlayScrollbars>
        <div>{props.children}</div>
      </ScrollArea>
    </aside>
  );
}
