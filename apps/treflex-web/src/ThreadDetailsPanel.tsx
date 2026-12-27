import { changeRequestTerminologyFor } from "@t3tools/client-runtime/state/vcs";
import type { ProjectScript, VcsStatusResult } from "@t3tools/contracts";
import {
  useInFlight,
  useResource,
  useDispatch,
  useEntity,
  useProvider,
  useSelect,
} from "treflex-solid";
import { Dynamic, type JSX } from "@solidjs/web";
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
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
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  CloudDownload,
  CloudUpload,
  CornerLeftUp,
  ExternalLink,
  FileDiff,
  Folder,
  GitBranch,
  GitBranchPlus,
  GitCommitHorizontal,
  GitFork,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestDraft,
  Info,
  MessagesSquare,
  Play,
  Plus,
  SlidersHorizontal,
  SquarePen,
} from "./icons";
import { createSideThreadTrigger } from "./sideThreadTrigger";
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
import {
  type ILineage,
  type ILineageRelation,
  type ILineageRow,
  lineageStatusLabel,
  threadLineage,
} from "./lineage";
import { lineageTitles } from "./lineageTitles";
import type { IOpenThread } from "./OpenThread";
import { useOverlays } from "./overlays";
import type { IBranchRef } from "./Infrastructure/sourceControlEffects";
import ThreadDetails, {
  BranchList,
  blockedByWorktree,
  branchMatchesQuery,
  cancelGitAction,
  changesTotals,
  getDefaultBranchList,
  initGit,
  type IThreadDetails,
  loadBranches,
  SwitchingBranch,
  useBranchList,
  createBranch,
  refreshStatus,
  selectBranch,
} from "./ThreadDetails";
import { PublishRepositoryDialog } from "./PublishRepositoryDialog";
import { latestTaskSteps } from "./checklist";
import { contextWindow } from "./compaction";
import { DETAILS_ITEMS, detailsDensity, detailsVisibility } from "./detailsItems";
import { ThreadDetailsItemsMenu } from "./ThreadDetailsItemsMenu";
import { SourceControlIcon } from "./sourceControlIcon";
import {
  ContextSection,
  LimitsSection,
  MachineLoadSection,
  TasksSection,
} from "./ThreadDetailsRows";
import { ServersSection } from "./ThreadDetailsServers";
import { MachineRow, WorkspaceRow } from "./ThreadDetailsWorkspace";
import { chooseBase, draftWorkspace, worktreePending } from "./newThreadWorkspace";
import {
  ACTION,
  ICON_ACTION,
  INERT_ROW,
  LABEL,
  ROW,
  ROW_BASE,
  SECTION,
  SUB_HEADING,
  TINT,
  UNDIVIDED_SECTION,
} from "./threadDetailsStyles";
import ThreadSession, {
  diffGitRepositories,
  mergeBack,
  mergeBackRunId,
  openDiff,
  runScript as runScriptAction,
  saveScripts,
  send,
} from "./ThreadSession";
import { AgentElapsed, useTick } from "./AgentElapsed";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import { SectionHeaderStatus } from "./ui/CollapsibleSectionHeader";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxListVirtualized,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxStatus,
  ComboboxTrigger,
} from "./ui/Combobox";
import { MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, openMenuFromKeys } from "./ui/Menu";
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
import { createScrollEnds, getVirtualizedScrollFadeClassName } from "./ui/ScrollArea";
import { Skeleton } from "./ui/Skeleton";
import { Spinner } from "./ui/Spinner";
import { Textarea } from "./ui/Textarea";
import { ADDED_TEXT, DIFF_COUNTS, REMOVED_TEXT } from "./ui/notes";
import {
  editors,
  openInEditor,
  openMode,
  openSideThread,
  preferEditor,
  selectThread,
} from "./Environment";

const COMMIT_DIALOG_TITLE = "Commit changes";
const COMMIT_DIALOG_DESCRIPTION =
  "Review and confirm your commit. Leave the message blank to auto-generate one.";

const STATUS_ROW =
  "grid min-h-8 w-full min-w-0 cursor-default grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[1.125rem] items-center gap-x-2.5 rounded-[8px] border border-transparent px-2.5 py-1.5 text-left text-[13px] font-medium text-[color-mix(in_srgb,var(--foreground)_80%,transparent)] [&>svg]:size-4 [&>svg.brand-icon]:text-foreground [&>svg:not(.brand-icon)]:text-muted-foreground";
const ERROR = "mx-2.5 mt-0.5 mb-1 text-[12px] text-error-foreground wrap-anywhere";
const NOTE = "m-0 px-2 py-1.5 text-xs";
const BRANCH_SCROLLER =
  "min-h-0 max-h-56 scrollbar-gutter-stable overflow-x-hidden overscroll-y-contain ps-1 pe-0 py-2";

const actionContext = (status: VcsStatusResult | null): IActionContext => ({
  RefName: status?.refName ?? null,
  IsDefaultRef: status?.isDefaultRef ?? false,
  HasWorkingTreeChanges: status?.hasWorkingTreeChanges ?? false,
  ChangeRequest: changeRequestTerminologyFor(status).shortLabel,
});

const formatCount = (count: number) =>
  count >= 10_000 ? `${Math.round(count / 1000)}k` : String(count);

interface IMenuAnchor {
  /** The row the menu opens under, as wide as it. */
  Row: HTMLElement;
  Trigger: HTMLElement;
}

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

// Follows the row ThreadDetailsPrRow shows without the host's own details, in
// apps/web/src/components/chat/ThreadDetailsPrRow.tsx.
function PullRequestRow(props: { pr: NonNullable<VcsStatusResult["pr"]>; term: string }) {
  const draft = () => props.pr.isDraft === true;
  return (
    <a
      class={ROW}
      href={props.pr.url}
      target="_blank"
      rel="noopener"
      aria-label={`${props.term} #${props.pr.number}, ${draft() ? "draft" : "open"}: ${props.pr.title}`}
      data-tip={`${props.term} #${props.pr.number} - ${draft() ? "Draft" : "Open"}: ${props.pr.title}`}
    >
      <Show
        when={draft()}
        fallback={
          <span class="flex flex-none text-emerald-600 dark:text-emerald-300/90">
            <GitPullRequestArrow class="size-4" />
          </span>
        }
      >
        <GitPullRequestDraft />
      </Show>
      <span class={LABEL}>
        #{props.pr.number}: {props.pr.title}
      </span>
    </a>
  );
}

function EditorIcon(props: { editor: string }) {
  return (
    <Show when={editorIcon(props.editor, navigator.platform)} fallback={<Folder />}>
      {(icon) => <Dynamic component={icon()} class="brand-icon" />}
    </Show>
  );
}

function SplitRow(props: {
  label: string;
  icon: JSX.Element;
  disabled?: boolean;
  tip?: string | undefined;
  menuLabel: string;
  menuDisabled?: boolean;
  onRun: () => void;
  onMenu: (anchor: IMenuAnchor) => void;
}) {
  let group!: HTMLDivElement;
  return (
    <div
      class="group/split flex w-full items-center rounded-[8px] hover:bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)]"
      role="group"
      ref={group}
    >
      <button
        class={`${ROW_BASE} ${ACTION} w-full flex-1 rounded-[8px_0_0_8px] px-2.5 py-0`}
        aria-disabled={props.disabled === true ? "true" : undefined}
        data-tip={props.tip}
        onClick={() => {
          if (props.disabled !== true) props.onRun();
        }}
      >
        {props.icon}
        <span class={LABEL}>{props.label}</span>
      </button>
      <span
        class="h-4 w-px flex-none bg-transparent group-hover/split:bg-[color-mix(in_srgb,var(--border)_65%,transparent)] group-has-[[data-popup-open]]/split:bg-[color-mix(in_srgb,var(--border)_65%,transparent)]"
        aria-hidden="true"
      />
      <button
        class={`${ROW_BASE} ${ACTION} w-8 justify-center rounded-[0_8px_8px_0] p-0`}
        aria-label={props.menuLabel}
        aria-haspopup="menu"
        aria-expanded="false"
        disabled={props.menuDisabled === true}
        onClick={(event) => props.onMenu({ Row: group, Trigger: event.currentTarget })}
        onKeyDown={(event) => {
          const trigger = event.currentTarget;
          openMenuFromKeys(event, () => props.onMenu({ Row: group, Trigger: trigger }));
        }}
      >
        <ChevronDown />
      </button>
    </div>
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
          <div class="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 rounded-[12px] border border-border bg-[color-mix(in_srgb,var(--muted)_72%,transparent)] p-3 text-[14px]">
            <span class="text-muted-foreground">Branch</span>
            <span class="flex justify-between font-medium">
              {props.status.refName ?? "(detached HEAD)"}
              <Show when={props.status.isDefaultRef}>
                <span class="font-normal text-warning-foreground">Default branch</span>
              </Show>
            </span>
            <span class="text-muted-foreground">Files</span>
            <ul class="col-span-full m-0 flex max-h-48 list-none flex-col gap-0.5 overflow-y-auto p-0">
              <For each={files()}>
                {(file) => (
                  <li class="flex items-center gap-1.5">
                    <label class="flex min-w-0 flex-1 items-center gap-2 font-mono text-[12px]">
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

function AddScriptDialog(props: {
  onClose: () => void;
  onAdd: (name: string, command: string) => void;
}) {
  const [name, setName] = createSignal("");
  const [command, setCommand] = createSignal("");
  const ready = () => name().trim() !== "" && command().trim() !== "";
  const formId = createUniqueId();
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Add project script</DialogTitle>
          <DialogDescription>
            Scripts run in this thread's terminal, from its working folder.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            class="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!ready()) return;
              props.onAdd(name().trim(), command().trim());
              props.onClose();
            }}
          >
            <div class="space-y-1.5">
              <Label for="script-name">Name</Label>
              <Input
                id="script-name"
                value={name()}
                onInput={(event) => setName(event.currentTarget.value)}
              />
            </div>
            <div class="space-y-1.5">
              <Label for="script-command">Command</Label>
              <Textarea
                id="script-command"
                value={command()}
                onInput={(event) => setCommand(event.currentTarget.value)}
              />
            </div>
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button form={formId} type="submit" disabled={!ready()}>
            Add script
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

const newScriptId = (name: string, scripts: readonly ProjectScript[]) => {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "script";
  let id = base;
  for (let suffix = 2; scripts.some((script) => script.id === id); suffix += 1) {
    id = `${base}-${suffix}`;
  }
  return id;
};

const RELATIONS: Record<ILineageRelation, { Icon: Component; Name: string; Untitled: string }> = {
  parent: { Icon: CornerLeftUp, Name: "parent thread", Untitled: "Parent thread" },
  parentAgent: { Icon: CornerLeftUp, Name: "parent agent", Untitled: "Parent agent" },
  fork: { Icon: GitFork, Name: "fork", Untitled: "Fork" },
  transfer: { Icon: GitFork, Name: "context transfer", Untitled: "Context transfer" },
  subagent: { Icon: Bot, Name: "subagent", Untitled: "Subagent" },
  remote: { Icon: Bot, Name: "subagent", Untitled: "Subagent" },
  sideChat: { Icon: MessagesSquare, Name: "side chat", Untitled: "Side chat" },
};

const LINEAGE_INITIAL_COUNT = 6;
const LINEAGE_PAGE_COUNT = 12;
const STATUS_TEXT =
  "flex-none text-[11px] font-normal text-muted-foreground tabular-nums group-data-failed/lineage:text-destructive";

const isFailed = (status: string | null) => status === "failed" || status === "error";

function LineageRow(props: {
  row: ILineageRow;
  onMerge?: (() => void) | undefined;
  merging?: boolean;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const session = useProvider(ThreadSession);
  const sessionMergeBackRunId = useSelect(mergeBackRunId, session);
  const relation = () => RELATIONS[props.row.Relation];
  const title = () => props.row.Title ?? relation().Untitled;
  const remote = () => props.row.Remote;
  const agent = () => {
    const held = props.row.Agent;
    return held !== null && !isFailed(props.row.Status) && held.StartedAt !== null ? held : null;
  };
  const canMerge = () => sessionMergeBackRunId() !== null;
  const side = untrack(
    () => props.row.Relation === "subagent" || props.row.Relation === "sideChat",
  );
  const trigger = createSideThreadTrigger(
    (intent) => void dispatch(openSideThread, environment, props.row.ThreadId, intent),
  );
  const open = () => {
    if (remote() === null) void dispatch(selectThread, environment, props.row.ThreadId);
  };
  return (
    <li
      class="group/lineage flex items-center"
      data-failed={isFailed(props.row.Status) ? "" : undefined}
    >
      <button
        class={ROW}
        aria-disabled={remote() !== null ? "true" : undefined}
        data-tip={
          remote() !== null
            ? `${title()}: runs on ${remote()}`
            : `Open ${relation().Name}: ${title()}`
        }
        {...(side ? trigger.handlers : { onClick: open })}
      >
        <Dynamic component={relation().Icon} />
        <span class={LABEL}>{title()}</span>
        <Show when={remote() === null && props.row.Agent === null}>
          <ArrowRight class="size-3! flex-none opacity-0 group-hover/lineage:opacity-100" />
        </Show>
        <Show when={remote()}>
          {(label) => (
            <span class="max-w-1/2 flex-none truncate text-[11px] font-normal text-muted-foreground">
              on {label()}
            </span>
          )}
        </Show>
        <Show when={!props.onMerge}>
          <span class={STATUS_TEXT}>
            <Show when={agent()} fallback={lineageStatusLabel(props.row.Status)}>
              {(held) => <AgentElapsed agent={held()} />}
            </Show>
          </span>
        </Show>
      </button>
      <Show when={props.onMerge}>
        {(onMerge) => (
          <>
            <button
              class={ICON_ACTION}
              aria-label={`Merge back to ${title()}`}
              aria-disabled={!canMerge() || props.merging ? "true" : undefined}
              data-tip={
                canMerge()
                  ? `Merge this conversation back into ${title()}`
                  : "Complete a run in this fork before merging it back"
              }
              onClick={() => {
                if (canMerge() && !props.merging) onMerge()();
              }}
            >
              <Show when={props.merging} fallback={<GitMerge />}>
                <Spinner size="xs" />
              </Show>
            </button>
            <span class={`${STATUS_TEXT} pr-2.5 pl-2`}>{lineageStatusLabel(props.row.Status)}</span>
          </>
        )}
      </Show>
      {side ? trigger.menu() : null}
    </li>
  );
}

function LineageList(props: { rows: ILineageRow[]; label: string }) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const merging = useInFlight(mergeBack, () => sessionState());
  const [shown, setShown] = createSignal(LINEAGE_INITIAL_COUNT);
  const hidden = () => props.rows.length - Math.min(shown(), props.rows.length);
  return (
    <Show when={props.rows.length > 0}>
      <ul class="m-0 max-h-[13.5rem] list-none overflow-y-auto p-0" aria-label={props.label}>
        <For each={props.rows.slice(0, shown())}>
          {(row) => (
            <LineageRow
              row={row}
              merging={merging()}
              onMerge={
                row.MergeTarget ? () => void dispatch(mergeBack, session, row.ThreadId) : undefined
              }
            />
          )}
        </For>
      </ul>
      <Show when={hidden() > 0}>
        <button class={ROW} onClick={() => setShown((count) => count + LINEAGE_PAGE_COUNT)}>
          <Plus />
          <span class="text-muted-foreground">
            Show {Math.min(hidden(), LINEAGE_PAGE_COUNT)} more
          </span>
        </button>
      </Show>
    </Show>
  );
}

function LineageGroups(props: { lineage: ILineage }) {
  const [previousOpen, setPreviousOpen] = createSignal(false);
  const previousFailed = () => props.lineage.Previous.filter((row) => isFailed(row.Status)).length;
  return (
    <>
      <LineageList
        rows={[...props.lineage.Related, ...props.lineage.Active]}
        label="Related threads"
      />
      <Show when={props.lineage.Previous.length > 0}>
        <button
          class={ROW}
          aria-expanded={previousOpen() ? "true" : "false"}
          onClick={() => setPreviousOpen(!previousOpen())}
        >
          <Bot />
          <span class={LABEL}>Previous agents</span>
          <Show when={previousFailed() > 0}>
            <SectionHeaderStatus>{previousFailed()} failed</SectionHeaderStatus>
          </Show>
          <Show when={!previousOpen()}>
            <span class="flex-none text-[11px] font-normal text-muted-foreground tabular-nums">
              {props.lineage.Previous.length}
            </span>
          </Show>
          <ChevronDown
            class={`size-3.5! transition-transform ${previousOpen() ? "" : "-rotate-90"}`}
          />
        </button>
        <Show when={previousOpen()}>
          <LineageList rows={props.lineage.Previous} label="Previous agents" />
        </Show>
      </Show>
    </>
  );
}

const sideChatsRunning = (lineage: ILineage) =>
  lineage.SideChats.filter((row) => row.Status === "running").length;

function LineageSection(props: { threadId: string; lineage: boolean; sideChats: boolean }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const input = createMemo(() => {
    const open = environmentState().Replica.OpenThreads[props.threadId];
    if (open?.Thread == null) return null;
    return {
      thread: open.Thread,
      subagents: Object.values(open.Subagents),
      contextTransfers: Object.values(open.ContextTransfers),
      shells: Object.values(environmentState().Replica.Shell.Threads),
    };
  });
  const untitled = createMemo(
    () => {
      const held = input();
      return held === null ? [] : threadLineage({ ...held, titles: null }).Lookup;
    },
    { equals: (left, right) => left.join(",") === right.join(",") },
  );
  const lineage = createMemo(() => {
    const held = input();
    const open = environmentState().Replica.OpenThreads[props.threadId];
    if (held === null || open === undefined) return null;
    return threadLineage({ ...held, titles: lineageTitles(open, untitled()) });
  });
  const hasLineage = (held: ILineage) =>
    props.lineage &&
    (held.Related.length > 0 ||
      held.Active.length > 0 ||
      held.Previous.length > 0 ||
      held.Running > 0);
  const hasSideChats = (held: ILineage) => props.sideChats && held.SideChats.length > 0;
  const visible = () => {
    const held = lineage();
    return held !== null && (hasLineage(held) || hasSideChats(held));
  };
  return (
    <Show when={visible() && lineage()}>
      {(held) => (
        <section class={SECTION} aria-label="Lineage" data-details-grows>
          <Show when={hasLineage(held())}>
            {/* A lone "Previous agents" row names itself, as stock's does. */}
            <Show
              when={held().Running > 0 || held().Related.length > 0 || held().Active.length > 0}
            >
              <h3 class={SUB_HEADING}>
                {held().Running > 0 ? `Lineage · ${held().Running} running` : "Lineage"}
              </h3>
            </Show>
            <Show when={props.threadId} keyed>
              {(_threadId: string) => <LineageGroups lineage={held()} />}
            </Show>
          </Show>
          <Show when={hasSideChats(held())}>
            <h3 class={SUB_HEADING}>
              {sideChatsRunning(held()) > 0
                ? `Side chats · ${sideChatsRunning(held())} running`
                : "Side chats"}
            </h3>
            <LineageList rows={held().SideChats} label="Side chats" />
          </Show>
        </section>
      )}
    </Show>
  );
}

function BranchPicker(props: {
  trigger: HTMLElement;
  value: string | null;
  query: string;
  loading: boolean;
  empty: boolean;
  error: string | null;
  onQuery: (query: string) => void;
  onClose: () => void;
  children: JSX.Element;
}) {
  const { ends: scrollEnds, track: trackScroll } = createScrollEnds();
  return (
    <Combobox value={props.value}>
      <ComboboxPopup
        anchor={props.trigger}
        class="flex flex-col w-(--anchor-width)"
        onClose={props.onClose}
      >
        <ComboboxSearchInput
          placeholder="Search refs..."
          value={props.query}
          onInput={(event) => props.onQuery(event.currentTarget.value)}
        />
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <ComboboxEmpty>
            <Show when={props.empty}>No refs found.</Show>
          </ComboboxEmpty>
          <div class="relative flex min-h-0 w-full max-h-56 flex-1 flex-col overflow-hidden">
            <ComboboxListVirtualized class="flex size-full min-h-0 min-w-0 flex-col">
              <div
                ref={trackScroll}
                class={`${BRANCH_SCROLLER} ${getVirtualizedScrollFadeClassName(scrollEnds())}`}
                style={{ "overflow-y": "auto" }}
              >
                {props.children}
              </div>
            </ComboboxListVirtualized>
          </div>
          <Show when={props.loading}>
            <ComboboxStatus>Loading refs...</ComboboxStatus>
          </Show>
          <Show when={props.error}>{(error) => <ComboboxStatus>{error()}</ComboboxStatus>}</Show>
        </div>
      </ComboboxPopup>
    </Combobox>
  );
}

interface IBranchMenuProps {
  trigger: HTMLElement;
  value: string | null;
  /** Picks what a new worktree starts from, and checks nothing out. */
  selectsBase: boolean;
  onClose: () => void;
}

const BranchMenuBody = (props: IBranchMenuProps) => {
  const details = useProvider(ThreadDetails);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const detailsState = useEntity(details);
  const list = useBranchList(() => ({
    EnvironmentId: detailsState().EnvironmentId,
    Cwd: detailsState().Cwd,
  }));
  const loading = useInFlight(loadBranches, () => list.state);
  const [query, setQuery] = createSignal("");
  const cwd = () => detailsState().Cwd;
  const exactBranch = () => {
    const trimmed = query().trim();
    return list.state.Branches?.find((ref) => ref.Name === trimmed);
  };
  const matching = createMemo(() =>
    (list.state.Branches ?? []).filter((ref) => branchMatchesQuery(ref.Name, query())),
  );
  const badge = (ref: IBranchRef) =>
    ref.Current
      ? "current"
      : blockedByWorktree(ref, cwd())
        ? "worktree"
        : ref.IsRemote
          ? "remote"
          : ref.IsDefault
            ? "default"
            : null;
  return (
    <BranchPicker
      trigger={props.trigger}
      value={props.value}
      query={query()}
      loading={loading() && list.state.Branches === null}
      empty={
        list.state.Error === null && list.state.Branches?.length === 0 && query().trim() === ""
      }
      error={list.state.Error}
      onQuery={(next) => {
        setQuery(next);
        list.load(next);
      }}
      onClose={props.onClose}
    >
      <For each={matching()}>
        {(ref) => {
          const blocked = () => !props.selectsBase && blockedByWorktree(ref, cwd());
          const row = () => (
            <ComboboxItem
              value={ref.Name}
              disabled={blocked()}
              onClick={() => {
                if (props.selectsBase) void dispatch(chooseBase, session, ref.Name);
                else void dispatch(selectBranch, details, ref);
                props.onClose();
              }}
            >
              <div class="flex w-full min-w-0 items-center justify-between gap-2">
                <span class="min-w-0 flex-1 truncate">{ref.Name}</span>
                <Show when={badge(ref)}>
                  {(held) => (
                    <span class="shrink-0 text-3xs text-muted-foreground/45">{held()}</span>
                  )}
                </Show>
              </div>
            </ComboboxItem>
          );
          return (
            <Show when={blocked()} fallback={row()}>
              <span
                class="block w-full cursor-not-allowed"
                data-tip={`Checked out in ${ref.WorktreePath}`}
                data-tip-side="left"
              >
                {row()}
              </span>
            </Show>
          );
        }}
      </For>
      <Show when={!props.selectsBase && query().trim() !== "" && exactBranch() === undefined}>
        <ComboboxItem
          value={`__create_new_branch__:${query().trim()}`}
          onClick={() => {
            void dispatch(createBranch, details, query());
            props.onClose();
          }}
        >
          <span class="truncate">Create new ref "{query().trim()}"</span>
        </ComboboxItem>
      </Show>
    </BranchPicker>
  );
};
const BranchMenu = (props: IBranchMenuProps) => {
  const value = useProvider(BranchList, getDefaultBranchList);
  return (
    <BranchList value={value}>
      <BranchMenuBody {...props} />
    </BranchList>
  );
};

interface IDetailsProps {
  /** The thread's branch, which stands in for git status until status arrives. */
  branch: string | null;
  scripts: readonly ProjectScript[];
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
  const switchingBranch = useInFlight(SwitchingBranch, () => detailsState());
  const running = useResource(() => detailsState(), "Details/GitProgress");
  const busy = () => gitBusy(running.value());
  const git = () => status.value()?.Status ?? null;
  const cwd = () => detailsState().Cwd;
  const [menu, setMenu] = createSignal<{
    Kind: "editor" | "git" | "scripts";
    Anchor: IMenuAnchor;
  } | null>(null);
  // A fresh object per open, so a reopen during the exit remounts the picker and reloads.
  const [branchPicker, setBranchPicker] = createSignal<{ Trigger: HTMLElement } | null>(null);
  const [committing, setCommitting] = createSignal(false);
  const [publishing, setPublishing] = createSignal(false);
  const [addingScript, setAddingScript] = createSignal(false);
  const [choosing, setChoosing] = createSignal<{ X: number; Y: number } | null>(null);
  createEffect(
    () => props.shown,
    (shown) => {
      if (shown) return;
      setMenu(null);
      setBranchPicker(null);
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
  const sending = useInFlight(send, () => sessionState());
  const pending = useSelect(worktreePending, session);
  const selectsBase = () => draft()?.SelectsBase === true;
  const showsBase = () => selectsBase() || pending();
  const folderIsRepo = () =>
    draft()?.IsScratch !== true && (git()?.isRepo ?? props.branch !== null);
  const offersWorkspaces = () => draft()?.OffersModes ?? folderIsRepo();
  // With the machine row hidden, this one still says where the thread runs.
  const showsWorkspace = () =>
    full() && visible().workspace && (offersWorkspaces() || !visible().environment);
  const showsScripts = () => visible().scripts && !isDraft();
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
  const branchName = () => {
    const status = git();
    return status === null || showsBase() ? props.branch : status.refName;
  };
  const branchLabel = () => {
    const name = branchName();
    if (!showsBase()) return name ?? "Detached HEAD";
    if (name !== null) return `From ${name}`;
    // The server doesn't say which base a worktree is being made from.
    return pending() ? "New branch" : "Select ref";
  };
  const preferredLabel = () => {
    const preferred = environmentEditors().Preferred;
    return preferred === null
      ? "Open in editor"
      : `Open in ${editorLabel(preferred, navigator.platform)}`;
  };
  // Follows OpenInPicker in apps/web/src/components/chat/OpenInPicker.tsx, whose editors run on the
  // server's machine only when this client is on it.
  const editorUnavailable = () =>
    editorUnavailableReason(environmentOpenMode(), environmentState().Label);
  const closeMenu = () => setMenu(null);
  const toggleMenu = (kind: "editor" | "git" | "scripts", anchor: IMenuAnchor) => {
    if (menu()?.Anchor.Trigger === anchor.Trigger) closeMenu();
    else setMenu({ Kind: kind, Anchor: anchor });
  };
  const openEditor = (editor: string | null) => {
    const target = editor ?? environmentEditors().Preferred;
    if (target !== null) void dispatch(preferEditor, environment, target);
    void dispatch(openEditorAction, work, target);
  };
  // Changed files are named from the repository's root, which needn't be the thread's folder.
  const fileOpener = (root: string | undefined) =>
    root === undefined ||
    editorUnavailable() !== null ||
    environmentEditors().Available.length === 0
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
  const runScript = (script: ProjectScript) => {
    closeMenu();
    void dispatch(runScriptAction, session, script);
  };
  const openBranches = (trigger: HTMLElement) =>
    setBranchPicker(branchPicker() === null ? { Trigger: trigger } : null);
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
              <MachineRow
                badged={!visible().workspace && offersWorkspaces()}
                canOpen={editorUnavailable() === null}
              />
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
              <Show
                when={props.scripts[0]}
                fallback={
                  <button class={ROW} onClick={() => setAddingScript(true)}>
                    <Plus />
                    <span class={LABEL}>Add project script</span>
                  </button>
                }
              >
                {(first) => (
                  <SplitRow
                    label={first().name}
                    icon={<Play />}
                    tip={first().command}
                    menuLabel="Project scripts"
                    onRun={() => runScript(first())}
                    onMenu={(anchor) => toggleMenu("scripts", anchor)}
                  />
                )}
              </Show>
              <Show when={sessionState().ScriptError}>
                {(error) => <p class={ERROR}>{error()}</p>}
              </Show>
            </Show>
          </section>
        </Show>

        <Show when={folderIsRepo() && (visible().branch || showsGitActions() || showsChanges())}>
          <section class={full() ? SECTION : UNDIVIDED_SECTION} aria-label="Version Control">
            <Show when={visible().branch}>
              <ComboboxTrigger
                class={ROW}
                aria-label={`Branch: ${branchName() === null && !showsBase() ? "detached HEAD" : branchLabel()}`}
                disabled={props.running || switchingBranch() || sending()}
                data-tip={
                  props.running ? "Wait for the turn to finish to switch branches." : undefined
                }
                onOpen={openBranches}
              >
                <GitBranch />
                <span class={LABEL}>{switchingBranch() ? "Switching…" : branchLabel()}</span>
                <ChevronDown class="ml-auto" />
              </ComboboxTrigger>
              <Show when={!showsBase() && openPullRequest()}>
                {(pr) => <PullRequestRow pr={pr()} term={terminology().shortLabel} />}
              </Show>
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
              <Show
                when={isDraft()}
                fallback={
                  <button class={ROW} onClick={() => void dispatch(openDiff, session, null, null)}>
                    <ChangesLabel totals={totals()} failed={statusError() !== null} />
                  </button>
                }
              >
                <div class={INERT_ROW}>
                  <ChangesLabel totals={totals()} failed={statusError() !== null} />
                </div>
              </Show>
            </Show>
          </section>
        </Show>
        <Show when={canInit() && visible().gitActions}>
          <section class={full() ? SECTION : UNDIVIDED_SECTION} aria-label="Version Control">
            <button
              class={ROW}
              disabled={initializing()}
              onClick={() => void dispatch(initGit, details)}
            >
              <GitBranchPlus />
              <span class={LABEL}>{initializing() ? "Initializing..." : "Initialize Git"}</span>
            </button>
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
              </Show>
              <Show when={open.Kind === "scripts"}>
                <For each={props.scripts}>
                  {(script) => (
                    <MenuItem data-tip={script.command} onClick={() => runScript(script)}>
                      <Play />
                      <MenuItemLabel>{script.name}</MenuItemLabel>
                    </MenuItem>
                  )}
                </For>
                <MenuSeparator />
                <MenuItem onClick={() => setAddingScript(true)}>
                  <Plus />
                  <MenuItemLabel>Add project script</MenuItemLabel>
                </MenuItem>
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

      <Presence when={branchPicker()} keyed>
        {(open) => (
          <BranchMenu
            trigger={open().Trigger}
            value={branchName()}
            selectsBase={selectsBase()}
            onClose={() => setBranchPicker(null)}
          />
        )}
      </Presence>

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

      <Presence when={addingScript()}>
        {() => (
          <AddScriptDialog
            onClose={() => setAddingScript(false)}
            onAdd={(name, command) =>
              void dispatch(saveScripts, session, [
                ...props.scripts,
                {
                  id: newScriptId(name, props.scripts),
                  name,
                  command,
                  icon: "play",
                  runOnWorktreeCreate: false,
                },
              ])
            }
          />
        )}
      </Presence>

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
  anchor: HTMLElement | undefined;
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
      ref={setCard}
      class={`w-[280px] overflow-y-auto rounded-[16px] data-[shown=false]:invisible data-[shown=false]:-translate-y-2 data-[shown=false]:opacity-0 in-[.panel-motion]:motion-safe:transition-[translate,opacity,visibility] in-[.panel-motion]:motion-safe:duration-200 in-[.panel-motion]:motion-safe:ease-in-out border border-[color-mix(in_srgb,var(--foreground)_10%,transparent)] bg-[color-mix(in_srgb,var(--popover)_var(--glass-opacity),transparent)] shadow-[0_10px_25px_-5px_rgb(0_0_0/12%)] backdrop-blur-(--glass-blur) backdrop-saturate-(--glass-saturation) ${props.inline ? "absolute top-3 right-3 z-30 max-h-[calc(100%-24px)]" : "fixed z-70 max-h-[calc(100dvh-6.5rem)] max-w-[calc(100vw-16px)]"}`}
      role="region"
      aria-label="Thread details"
      data-shown={props.shown ? "true" : "false"}
      inert={!props.shown}
      style={props.inline ? undefined : { top: `${place().Top}px`, right: `${place().Right}px` }}
    >
      {props.children}
    </aside>
  );
}
