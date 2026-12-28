import { formatWorkingDurationLabel } from "@t3tools/client-runtime/state/models";
import {
  pickSnoozePreset,
  resolveSnoozePresets,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  shouldRecedeThreadListRow,
} from "@t3tools/client-runtime/state/thread-status";
import {
  type EnvironmentMachineKind,
  type ProjectIconColor,
  resolveEnvironmentMachineKind,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import { findSearchTokenRanges, type SearchRange } from "@t3tools/shared/paletteSearch";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { createMemo, createSignal, For, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { useResource, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { ProjectBadge, ProviderIcon } from "./brand";
import { menuPoint } from "./contextMenuKey";
import Environment from "./Environment";
import { Highlighted } from "./Highlighted";
import {
  AlarmClockOff,
  Archive,
  ArrowRightLeft,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock,
  Cloud,
  Ellipsis,
  Folder,
  FolderGit2,
  GitBranch,
  Laptop,
  Mail,
  MessageCircleQuestion,
  Monitor,
  PenLine,
  Pin,
  PinOff,
  RefreshCw,
  Server,
  ShieldQuestion,
  Trash2,
  TriangleAlert,
  Undo2,
  Unplug,
  User,
  UserAlert,
  UserPlus,
} from "./icons";
import { offersGuestLink, openGuestShare } from "./guestShare";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { pressureNote } from "./hostPressure";
import { canChangeProject } from "./moveThread";
import { useNavigation } from "./navigation";
import Shell, {
  activityAt,
  backgroundRows,
  canArchive,
  canMarkUnread,
  canSnooze,
  isAgentsTurn,
  isBusy,
  type ISidebarStatus,
  isSnoozed,
  listStatus,
  onlyBackgroundRuns,
  rowConnection,
  runtimeStatus,
  sidebarStatus,
  statusInput,
  workingStartedAt,
  sidebarRowThreadId,
  subagentRequests,
} from "./Shell";
import { IssueLines } from "./LinkedIssueRows";
import { openThreadPullRequests } from "./LinkedPullRequests";
import { PullRequestLines } from "./PullRequestLines";
import { ThreadIssueBadge } from "./ThreadIssueBadge";
import { ThreadPullRequestBadge } from "./ThreadPullRequestBadge";
import type { IInstanceBadge } from "./modelOptions";
import type { ISweepAction } from "./rowSweep";
import { modelDisplay } from "./ThreadSession";
import { ThreadGroupItems } from "./ThreadGroupItems";
import { GROUP_TINTS } from "./threadGroups";
import { confirmationCopy, type IThreadConfirmation } from "./threadSelection";
import { relativeTime, shortTimestamp, timeUntil } from "./timestamps";
import {
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "./ui/Menu";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button } from "./ui/Button";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { toastManager } from "./ui/toastStore";
import { hoverCard } from "./ui/Tooltip";
import { observeVisibleAnimation } from "./ui/visibleAnimation";
import { longPress, useSidebarSheet } from "./viewport";
import {
  archiveThread,
  deleteThreads,
  regenerateTitles,
  selectThread,
  settleThread,
  settleThreads,
  snoozeThreads,
  threadCommand,
} from "./Environment";
import {
  confirmThreadArchive,
  confirmThreadDelete,
  confirmThreadUnpin,
  snoozePresets,
  timestampFormat,
} from "./Settings";
import { minute } from "./Infrastructure/clock";

const HOVER_LINE =
  "flex min-w-0 items-center gap-2 [&_.provider-icon]:opacity-60 [&_.provider-icon]:grayscale [&_span]:min-w-0 [&_span]:truncate [&_svg.lucide]:size-3";
/** A line of a thread's hover card. */
export const cardLine = `${HOVER_LINE} [&_span]:text-[color-mix(in_srgb,var(--foreground)_75%,transparent)]`;

// Follows resolveThreadProviderStack in packages/client-runtime/src/state/models.ts.
/** The provider instance a thread runs on, which is the picked one until it has run. */
export const runningInstanceId = (thread: IWireThreadShell) =>
  runtimeStatus(thread) === null ? thread.modelSelection.instanceId : thread.providerInstanceId;

const CARD_LINE = "relative flex h-5 min-w-0 items-center gap-1.5";
const TITLE_LINE = "relative flex min-h-5 min-w-0 items-start gap-1.5";
const MARK = "[&_mark]:bg-transparent [&_mark]:font-bold [&_mark]:text-inherit";
// On touch a tap leaves :hover and focus on the card it selected, so there the status stays and
// the actions open by long-press; only keyboard focus swaps them.
const CARD_SLOT =
  "inline-flex h-5 flex-none items-center justify-end group-data-quiet/card:opacity-70 [@media(hover:hover)]:data-clear-actions:min-w-14 group-hover/card:invisible group-focus-visible/card:invisible group-has-[:focus-visible]/card:invisible [@media(hover:hover)]:group-focus-within/card:invisible";
// Laid over the line's end, so showing them can't rewrap the title. The row's tint is see-through in
// dark theme, so covering the title takes the sidebar's surface and grain under the tint.
const CARD_LINE_END =
  "absolute top-0 inline-flex h-5 items-center gap-0.5 bg-(--row-surface) bg-[linear-gradient(var(--row-tint),var(--row-tint)),var(--surface-grain)] bg-size-[256px_256px] pl-1 before:absolute before:inset-y-0 before:right-full before:w-4 before:bg-(--row-surface) before:bg-[linear-gradient(var(--row-tint),var(--row-tint)),var(--surface-grain)] before:bg-size-[256px_256px] before:[mask-image:linear-gradient(to_right,transparent,black)]";
const CARD_ACTIONS = `${CARD_LINE_END} invisible -right-1 group-hover/card:visible group-focus-visible/card:visible group-has-[:focus-visible]/card:visible [@media(hover:hover)]:group-focus-within/card:visible`;
const CARD_ACTION =
  "inline-flex h-5 cursor-pointer items-center gap-1 rounded-sm border-0 bg-transparent px-1 py-0 text-[0.75rem] leading-4 text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3.5";

/** A status the row shows: a ready row shows its time instead. */
export type IShownStatus = Exclude<ISidebarStatus, "ready">;

export const shownStatus = (status: ISidebarStatus): IShownStatus | null =>
  status === "ready" ? null : status;

/** The shell stream's connection, which a busy row shows in place of its status. */
export function useRowConnection() {
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const stream = useResource(() => shellState(), "Shell/Stream");
  return () => rowConnection(stream.status());
}

const isConnection = (status: IShownStatus) =>
  status === "connecting" || status === "reconnecting" || status === "offline";

// Follows resolveThreadStatusPresentation and the connection labels of resolveSidebarThreadStatus
// in apps/web/src/components/sidebar/SidebarThreadRow.tsx.
export const STATUS_TONE: Record<IShownStatus, string> = {
  connecting: "text-muted-foreground",
  reconnecting: "text-muted-foreground",
  offline: "text-muted-foreground",
  preparing: "text-info-foreground",
  working: "text-info-foreground",
  waiting: "text-sidebar-muted-foreground",
  approval: "text-warning-foreground",
  input: "text-(--input-status)",
  action: "text-(--input-status)",
  request: "text-guest-foreground",
  limited: "text-warning-foreground",
  failed: "text-error-foreground",
  done: "text-success-foreground",
};

const STATUS_LABEL: Record<IShownStatus, string> = {
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  offline: "Offline",
  preparing: "Setting up",
  working: "Working",
  waiting: "Waiting",
  approval: "Approval",
  input: "Input",
  action: "Needs you",
  request: "Request",
  limited: "Limited",
  failed: "Failed",
  done: "Done",
};

const pursuesGoal = (status: IShownStatus, thread: IWireThreadShell) =>
  status === "working" && thread.goal?.status === "active";

export const statusLabel = (status: IShownStatus, thread: IWireThreadShell) =>
  pursuesGoal(status, thread) ? "Goal" : STATUS_LABEL[status];

const BACKGROUND_LABEL = "Background work running";

export function StatusIcon(props: { status: IShownStatus }) {
  return (
    <Switch>
      <Match when={isConnection(props.status)}>
        <Unplug />
      </Match>
      <Match when={isBusy(props.status) || props.status === "waiting"}>
        <CircleDashed />
      </Match>
      <Match when={props.status === "approval"}>
        <ShieldQuestion />
      </Match>
      <Match when={props.status === "input"}>
        <MessageCircleQuestion />
      </Match>
      <Match when={props.status === "action"}>
        <UserAlert />
      </Match>
      <Match when={props.status === "request"}>
        <User />
      </Match>
      <Match when={props.status === "failed" || props.status === "limited"}>
        <CircleAlert />
      </Match>
      <Match when={props.status === "done"}>
        <CircleCheck />
      </Match>
    </Switch>
  );
}

function SweepBadge(props: { action: ISweepAction }) {
  return (
    <span
      role="status"
      class="inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border border-primary/40 bg-primary/10 px-1.5 text-2xs font-medium text-primary [&_svg]:size-3"
    >
      <Switch>
        <Match when={props.action === "settle"}>
          <CircleCheck />
          Settle
        </Match>
        <Match when={props.action === "unsettle"}>
          <Undo2 />
          Un-settle
        </Match>
        <Match when={props.action === "unsnooze"}>
          <AlarmClockOff />
          Wake
        </Match>
      </Switch>
    </span>
  );
}

interface IModelDisplay {
  Driver: string | undefined;
  Name: string;
}

export function MachineIcon(props: { kind: EnvironmentMachineKind }) {
  return (
    <Switch fallback={<Server />}>
      <Match when={props.kind === "cloud"}>
        <Cloud />
      </Match>
      <Match when={props.kind === "desktop"}>
        <Monitor />
      </Match>
      <Match when={props.kind === "laptop"}>
        <Laptop />
      </Match>
    </Switch>
  );
}

// Follows ActivityShimmerOverlay in apps/web/src/components/chat/TimelineRowParts.tsx.
/** A title being regenerated: one muted line that a band of light runs across. */
function RegeneratingTitle(props: { title: string }) {
  return (
    <span
      class="relative min-w-0 flex-1 truncate text-[0.875rem] leading-5 font-medium text-muted-foreground"
      aria-busy="true"
      ref={observeVisibleAnimation()}
    >
      {props.title}
      <span
        aria-hidden="true"
        class="live-activity-focus pointer-events-none absolute inset-y-0 select-none"
      >
        <span class="live-activity-focus-counter block">
          <span class="live-activity-focus-aligned block truncate text-foreground">
            {props.title}
          </span>
        </span>
      </span>
      <span role="status" class="sr-only">
        Regenerating title
      </span>
    </span>
  );
}

function ThreadHoverCard(props: {
  thread: IWireThreadShell;
  projectName: string;
  model: IModelDisplay;
  badge: IInstanceBadge | undefined;
  previousProviders: string[];
  status: IShownStatus | null;
  statusText: string;
  background: boolean;
  pressure: string | null;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  // Follows formatWorktreePathForDisplay in apps/web/src/worktreeCleanup.ts.
  const worktree = () => props.thread.worktreePath?.split(/[\\/]/).findLast((part) => part !== "");
  const pullRequests = () => visibleThreadPullRequests(props.thread.pullRequests ?? []);
  return (
    <div class="flex min-w-0 flex-col gap-2 px-1 py-2">
      <div class="truncate leading-tight font-medium">{props.thread.title}</div>
      <div class="grid gap-1.5 pl-0.5 text-muted-foreground">
        <Show when={props.status}>
          {(held) => (
            <div class={`${HOVER_LINE} font-medium ${STATUS_TONE[held()]}`}>
              <StatusIcon status={held()} />
              <span>{props.statusText}</span>
            </div>
          )}
        </Show>
        <Show when={props.background}>
          <div class={cardLine}>
            <CircleDashed />
            <span>{BACKGROUND_LABEL}</span>
          </div>
        </Show>
        <div class={cardLine}>
          <ProjectBadge
            project={environmentState().Replica.Shell.Projects[props.thread.projectId]}
            size={12}
          />
          <span>{props.projectName}</span>
        </div>
        <div class={cardLine}>
          <MachineIcon kind={resolveEnvironmentMachineKind(environmentState().Replica.Config)} />
          <span>{environmentState().Label}</span>
        </div>
        <Show when={props.thread.branch}>
          {(branch) => (
            <div class={cardLine}>
              <GitBranch />
              <MiddleTruncate value={branch()} />
            </div>
          )}
        </Show>
        <Show when={worktree()}>
          {(name) => (
            <div class={cardLine}>
              <FolderGit2 />
              <MiddleTruncate value={name()} />
            </div>
          )}
        </Show>
        <Show when={props.pressure}>
          {(note) => (
            <div class="flex min-w-0 items-start gap-2 text-warning-foreground">
              <TriangleAlert aria-hidden="true" class="mt-0.5 size-3 shrink-0" />
              <span class="min-w-0 wrap-anywhere">{note()}</span>
            </div>
          )}
        </Show>
        <div class={cardLine}>
          <ProviderIcon driver={props.model.Driver} size={12} badge={props.badge} dot />
          <span>
            {props.badge ? `${props.model.Name} · ${props.badge.Name}` : props.model.Name}
          </span>
        </div>
        <Show when={props.previousProviders.length > 0}>
          <div class={cardLine}>
            <ArrowRightLeft />
            <span>Handed off from {props.previousProviders.join(", ")}</span>
          </div>
        </Show>
        <Show when={props.thread.lastError}>
          <div
            class={
              props.thread.lastErrorClass === "usage_limit"
                ? `${HOVER_LINE} text-warning-foreground [&_span]:text-warning-foreground`
                : `${HOVER_LINE} text-error-foreground [&_span]:text-error-foreground`
            }
          >
            <CircleAlert />
            <span>
              {props.thread.lastErrorClass === "usage_limit"
                ? "Usage limit reached"
                : "Error occurred"}
            </span>
          </div>
        </Show>
      </div>
      <Show when={pullRequests().length > 0}>
        <div class="border-t border-border/60 pt-2 pl-0.5 text-muted-foreground">
          <PullRequestLines links={pullRequests()} />
        </div>
      </Show>
      <Show when={props.thread.issues?.length ? props.thread.issues : null}>
        {(issues) => (
          <div class="border-t border-border/60 pt-2 pl-0.5 text-muted-foreground">
            <IssueLines links={issues() as ThreadIssueLink[]} />
          </div>
        )}
      </Show>
    </div>
  );
}

export type ICardSection = "active" | "pinned" | "snoozed" | "settled";

/** Where a row sits under its thread group's heading. */
export interface ICardGroup {
  Last: boolean;
  /** Its group holds the open thread. */
  Active: boolean;
  /** Its group has threads of other projects. */
  Mixed: boolean;
  Tint: ProjectIconColor | undefined;
}

/** The line from a group's heading to one of its rows. */
function GroupBranch(props: { group: ICardGroup }) {
  return (
    <span
      aria-hidden="true"
      class={`pointer-events-none relative w-5 flex-none text-sidebar-foreground ${props.group.Active ? "opacity-40" : "opacity-20"}`}
    >
      <Show when={!props.group.Last}>
        <span class="absolute -top-[5px] bottom-0 left-3 border-l border-current" />
      </Show>
      <span class="absolute -top-[5px] left-3 h-[calc(--spacing(4.25)+5px)] w-2 rounded-bl border-b border-l border-current" />
    </span>
  );
}

export function RenameInput(props: { title: string; onDone: (title: string | null) => void }) {
  const [finished, setFinished] = createSignal(false);
  const [input, setInput] = createSignal<HTMLInputElement>();
  onSettled(() => {
    const element = untrack(input);
    element?.focus();
    element?.select();
  });
  const finish = (title: string | null) => {
    if (finished()) return;
    setFinished(true);
    props.onDone(title);
  };
  return (
    <input
      class="min-w-0 flex-1 rounded-sm border border-input bg-card px-1 py-0 text-[0.875rem] leading-4.5 font-medium outline-none focus:border-foreground"
      aria-label="Thread title"
      value={props.title}
      ref={setInput}
      onClick={(event) => event.stopPropagation()}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(event.currentTarget.value);
        if (event.key === "Escape") finish(null);
      }}
    />
  );
}

export function ThreadCard(props: {
  thread: IWireThreadShell;
  section: ICardSection;
  /** Inside a project folder or a thread group: one line, without the project's name. */
  compact: boolean;
  /** A compact row's linked items and provider go on a second line, when it has any. */
  twoLine?: boolean;
  /** Its place under a thread group's heading, or null outside one. */
  group?: ICardGroup | null;
  showProvider: boolean;
  renaming: boolean;
  second: number;
  onMenu: (x: number, y: number) => void;
  onRenameEnd: () => void;
  /** Starts a drag that reorders the row; a touch drag's long-press also stands in for the menu's. */
  onDragStart?: ((event: PointerEvent) => void) | undefined;
  /** Presses the row, which a mouse or pen can then carry out to a message box. */
  onCarryStart?: ((event: PointerEvent) => void) | undefined;
  dragging?: boolean;
  /** Presses an action button, which a drag across other rows applies to each. */
  onSweepStart?: ((event: PointerEvent, action: ISweepAction) => void) | undefined;
  /** What a sweep over this row would do to it. */
  sweep?: ISweepAction | null;
  /** In the sidebar's multi-selection; a search result never is. */
  multiSelected?: boolean;
  /** Takes a click that changes the multi-selection, returning whether it did. */
  onSelectionClick?: ((event: MouseEvent) => boolean) | undefined;
  /** As a search result: where the title matches, the matching message, and the keyboard's row. */
  search?:
    | {
        ranges: ReadonlyArray<SearchRange>;
        snippet: string | null;
        query: string;
        highlighted: boolean;
        id: string;
        onSelect: () => void;
        onHover: () => void;
      }
    | undefined;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentMinute = useSelect(minute, environment);
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const shellSidebarRowThreadId = useSelect(sidebarRowThreadId, shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const shellBackgroundRows = useSelect(backgroundRows, shell);
  const sidebar = useSidebarSheet();
  const selected = () => shellSidebarRowThreadId() === props.thread.id;
  const now = () => environmentMinute();
  const providers = () => environmentState().Replica.Providers;
  const instanceId = () => runningInstanceId(props.thread);
  const model = () =>
    modelDisplay(providers(), { ...props.thread.modelSelection, instanceId: instanceId() });
  const badge = () => environmentState().Replica.InstanceBadges[instanceId()];
  const projectName = () =>
    shellState().Projects[props.thread.projectId]?.title ?? "Unknown project";
  const select = () => {
    sidebar.choseThread();
    if (props.search) props.search.onSelect();
    else void dispatch(selectThread, environment, props.thread.id);
  };
  const renamed = (title: string | null) => {
    props.onRenameEnd();
    const trimmed = title?.trim();
    // Follows the empty-title warning in apps/web/src/components/Sidebar.tsx.
    if (trimmed === "")
      toastManager.add({ type: "warning", title: "Thread title cannot be empty" });
    else if (trimmed && trimmed !== props.thread.title) {
      dispatch(threadCommand, environment, props.thread.id, { Kind: "rename", Title: trimmed });
    }
  };
  const connection = useRowConnection();
  const rowStatus = () =>
    sidebarStatus(
      props.thread,
      shellSubagentRequests()[props.thread.id],
      connection(),
      shellBackgroundRows()[props.thread.id],
    );
  const status = () => {
    const held = shownStatus(rowStatus());
    return held === "done" && selected() ? null : held;
  };
  const parked = () => props.section === "settled" || props.section === "snoozed";
  const quiet = () => !parked() && isAgentsTurn(rowStatus());
  const background = () =>
    !parked() && (status() === null || status() === "done") && onlyBackgroundRuns(props.thread);
  const pressure = () =>
    connection() === "connected"
      ? pressureNote(environmentState().Replica.Config?.hostPressure, props.thread.id)
      : null;
  const workingFor = () => {
    const started = workingStartedAt(props.thread);
    return started === null ? null : formatWorkingDurationLabel(props.second - Date.parse(started));
  };
  const statusText = () => {
    const held = status();
    if (held === null) return "";
    const elapsed = isBusy(held) || held === "waiting" ? workingFor() : null;
    const label = statusLabel(held, props.thread);
    return elapsed === null ? label : `${label} ${elapsed}`;
  };
  const hover = {
    get thread() {
      return props.thread;
    },
    get projectName() {
      return projectName();
    },
    get model() {
      return model();
    },
    get badge() {
      return badge();
    },
    get previousProviders() {
      return (props.thread.providerInstanceHistory ?? [])
        .filter((held) => held !== instanceId())
        .map((held) => providers().find((provider) => provider.InstanceId === held)?.Name ?? held);
    },
    get status() {
      return status();
    },
    get statusText() {
      return statusText();
    },
    get background() {
      return background();
    },
    get pressure() {
      return pressure();
    },
  };
  const act = (event: MouseEvent, command: IThreadCommand) => {
    event.stopPropagation();
    dispatch(threadCommand, environment, props.thread.id, command);
  };
  const swept = () => props.sweep != null;
  const press = longPress((x, y) => props.onMenu(x, y));
  const title = () => (
    <Switch
      fallback={
        <span
          class={`line-clamp-2 min-w-0 flex-1 text-[0.875rem] wrap-anywhere leading-5 font-medium text-sidebar-foreground group-data-receded/card:font-normal group-data-receded/card:text-[color-mix(in_srgb,var(--sidebar-foreground)_75%,transparent)] group-data-receded/card:group-hover/card:text-sidebar-foreground group-data-read/card:font-normal group-data-quiet/card:font-normal group-data-quiet/card:text-sidebar-muted-foreground ${MARK}`}
        >
          <Show when={props.search} fallback={props.thread.title}>
            {(search) => <Highlighted text={props.thread.title} ranges={search().ranges} />}
          </Show>
        </span>
      }
    >
      <Match when={props.renaming}>
        <RenameInput title={props.thread.title} onDone={renamed} />
      </Match>
      <Match when={props.thread.titleRegeneration != null}>
        <RegeneratingTitle title={props.thread.title} />
      </Match>
    </Switch>
  );
  const openLinkedItems = () => {
    select();
    dispatch(openThreadPullRequests, environment, props.thread.id);
  };
  const issueLinks = () => (props.thread.issues ?? []) as ThreadIssueLink[];
  const hasBadge = () =>
    issueLinks().length > 0 ||
    visibleThreadPullRequests(props.thread.pullRequests ?? []).length > 0;
  /** The linked items' badges share their line with the actions, which would cover them. */
  const badgeInLine = () => props.compact && props.twoLine !== true && hasBadge();
  const linkedItems = () => (
    <>
      <Show when={props.thread.pullRequests}>
        {(links) => (
          <ThreadPullRequestBadge
            links={links()}
            threadId={props.thread.id}
            onOpenList={openLinkedItems}
            onSelect={select}
          />
        )}
      </Show>
      <Show when={issueLinks().length > 0}>
        <ThreadIssueBadge
          links={issueLinks()}
          threadId={props.thread.id}
          onOpenList={openLinkedItems}
          onSelect={select}
        />
      </Show>
    </>
  );
  const provider = () => (
    <Show when={props.showProvider}>
      <span class="flex h-5 flex-none items-center">
        <ProviderIcon driver={model().Driver} size={14} badge={badge()} />
      </span>
    </Show>
  );
  return (
    <li
      class={[
        "data-dragging:opacity-40",
        props.group && [
          "relative flex",
          props.group.Tint !== undefined && [
            "isolate after:absolute after:-top-[5px] after:right-0 after:bottom-0 after:left-0 after:-z-10 in-data-folder-group:after:left-3.5",
            props.group.Last && "after:rounded-b-md",
            GROUP_TINTS[props.group.Tint],
          ],
        ],
      ]}
      id={props.search?.id}
      role={props.search ? "option" : undefined}
      aria-selected={props.search ? (props.search.highlighted ? "true" : "false") : undefined}
      data-thread-item={props.thread.id}
      data-pin-id={props.onDragStart ? props.thread.id : undefined}
      data-pin-folder={props.onDragStart ? props.thread.projectId : undefined}
      data-dragging={props.dragging ? "" : undefined}
    >
      <Show when={props.group}>{(group) => <GroupBranch group={group()} />}</Show>
      <div
        class="group/card block w-full min-w-0 cursor-pointer in-data-thread-over:inset-ring in-data-thread-over:inset-ring-primary/70 rounded-md border-0 bg-(--row-tint) px-2.5 py-2 text-left [--row-tint:transparent] not-data-selected:not-data-multi-selected:hover:[--row-tint:var(--contrast-sidebar-row-hover)] not-data-selected:not-data-multi-selected:focus-visible:[--row-tint:var(--contrast-sidebar-row-hover)] not-data-selected:not-data-multi-selected:has-[:focus-visible]:[--row-tint:var(--contrast-sidebar-row-hover)] data-multi-selected:not-data-selected:[--row-tint:var(--contrast-sidebar-row-selected)] data-multi-selected:not-data-selected:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--sidebar-border)_70%,transparent)] data-compact:py-1.5 data-quiet:[&_.provider-icon]:opacity-60 data-dimmed:opacity-70 data-dimmed:hover:opacity-100 data-highlighted:not-data-selected:[--row-tint:var(--contrast-sidebar-row-hover)] data-highlighted:not-data-selected:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ring)_50%,transparent)] data-selected:[--row-tint:var(--contrast-sidebar-row-active)] data-selected:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--sidebar-border)_70%,transparent)] [@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]"
        role="button"
        tabindex="0"
        data-tip=""
        data-tip-side="right"
        data-tip-align="start"
        ref={hoverCard(ThreadHoverCard, hover)}
        data-compact={props.compact ? "" : undefined}
        data-pinned={props.thread.pinnedAt != null ? "" : undefined}
        data-selected={selected() ? "" : undefined}
        data-multi-selected={props.multiSelected === true || swept() ? "" : undefined}
        aria-pressed={props.onSelectionClick && props.multiSelected === true ? "true" : undefined}
        data-highlighted={props.search?.highlighted === true ? "" : undefined}
        data-quiet={quiet() ? "" : undefined}
        data-read={!parked() && !quiet() && status() === null ? "" : undefined}
        data-receded={
          parked() &&
          shouldRecedeThreadListRow({
            status: listStatus(rowStatus()),
            isUnread: hasUnseenCompletion(statusInput(props.thread, undefined)),
            isWoke: false,
            isActive: selected(),
            isSelected: props.multiSelected === true,
          })
            ? ""
            : undefined
        }
        data-dimmed={
          parked() && !selected() && props.multiSelected !== true && isBusy(rowStatus())
            ? ""
            : undefined
        }
        onClick={(event) => {
          if (press.swallowsClick() || props.onSelectionClick?.(event) === true) return;
          select();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          select();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onMenu(event.clientX, event.clientY);
        }}
        onPointerDown={(event) => {
          if (!props.renaming && !(event.target as Element).closest("button, input")) {
            props.onCarryStart?.(event);
            props.onDragStart?.(event);
            if (props.onDragStart !== undefined && event.pointerType === "touch") return;
          }
          press.onPointerDown(event);
        }}
        onPointerMove={(event) => {
          press.onPointerMove(event);
          if (props.search && !props.search.highlighted) props.search.onHover();
        }}
        onPointerUp={press.onPointerUp}
        onPointerCancel={press.onPointerCancel}
      >
        <span class={props.compact ? TITLE_LINE : CARD_LINE}>
          <Show
            when={props.compact}
            fallback={
              <>
                <ProjectBadge
                  project={environmentState().Replica.Shell.Projects[props.thread.projectId]}
                />
                <span class="min-w-0 flex-1 truncate text-[0.75rem] leading-4 text-secondary-label">
                  {projectName()}
                </span>
              </>
            }
          >
            <Show when={props.group?.Mixed}>
              <span class="flex h-5 flex-none items-center">
                <ProjectBadge
                  project={environmentState().Replica.Shell.Projects[props.thread.projectId]}
                  size={14}
                />
              </span>
            </Show>
            {title()}
            <Show when={props.twoLine !== true}>
              {linkedItems()}
              {provider()}
            </Show>
          </Show>
          {/* Outside the slot, which hover and focus hide from the accessibility tree too. */}
          <span class="sr-only">
            {[statusText(), background() ? BACKGROUND_LABEL : ""].filter(Boolean).join(", ")}
          </span>
          <Show when={pressure()}>
            {(note) => (
              <span class="flex h-5 flex-none items-center">
                <TriangleAlert
                  role="img"
                  aria-label={note()}
                  class="size-3 text-warning-foreground"
                />
              </span>
            )}
          </Show>
          <span
            class={swept() ? `${CARD_SLOT} invisible` : CARD_SLOT}
            data-clear-actions={badgeInLine() && selected() ? "" : undefined}
          >
            <Show
              when={status()}
              fallback={
                <span class="flex-none text-[0.75rem] leading-4 text-secondary-label tabular-nums group-data-read/card:font-medium group-data-read/card:text-success-foreground">
                  {props.section === "snoozed"
                    ? timeUntil(props.thread.snoozedUntil ?? "", now())
                    : relativeTime(activityAt(props.thread) ?? props.thread.updatedAt, now())}
                </span>
              }
            >
              {(held) => (
                <span
                  class={`inline-flex flex-none items-center gap-1 text-[0.75rem] leading-4 font-medium ${STATUS_TONE[held()]}`}
                >
                  <StatusIcon status={held()} />
                  <Show when={pursuesGoal(held(), props.thread)}>
                    <span aria-hidden="true">Goal</span>
                  </Show>
                  <Show when={isBusy(held()) && workingFor()}>
                    {(elapsed) => (
                      <span class="tabular-nums" aria-hidden="true">
                        {elapsed()}
                      </span>
                    )}
                  </Show>
                </span>
              )}
            </Show>
          </span>
          <Show when={props.sweep}>
            {(action) => (
              <span class={`${CARD_LINE_END} right-0`}>
                <SweepBadge action={action()} />
              </span>
            )}
          </Show>
          {/* Hidden rather than removed: a finger's moves go to the button it pressed. */}
          <span class={swept() ? "hidden" : CARD_ACTIONS}>
            <Switch>
              <Match when={props.section === "settled"}>
                <button
                  type="button"
                  class={CARD_ACTION}
                  aria-label="Un-settle thread"
                  data-tip="Un-settle thread"
                  onPointerDown={(event) => props.onSweepStart?.(event, "unsettle")}
                  onClick={(event) => act(event, { Kind: "unsettle" })}
                >
                  <Undo2 />
                </button>
              </Match>
              <Match when={props.section === "snoozed"}>
                <button
                  type="button"
                  class={CARD_ACTION}
                  aria-label="Wake thread now"
                  data-tip="Wake thread now"
                  onPointerDown={(event) => props.onSweepStart?.(event, "unsnooze")}
                  onClick={(event) => act(event, { Kind: "unsnooze" })}
                >
                  <AlarmClockOff />
                </button>
              </Match>
              <Match when={selected()}>
                <button
                  type="button"
                  class={CARD_ACTION}
                  aria-label="Settle thread"
                  data-tip="Settle thread"
                  onPointerDown={(event) => props.onSweepStart?.(event, "settle")}
                  onClick={(event) => {
                    event.stopPropagation();
                    dispatch(settleThread, environment, props.thread.id);
                  }}
                >
                  <Check />
                  <Show when={!badgeInLine()}>Settle</Show>
                </button>
              </Match>
            </Switch>
            <button
              type="button"
              class={CARD_ACTION}
              aria-label="More actions"
              data-tip="More actions"
              onClick={(event) => {
                event.stopPropagation();
                const at = menuPoint(event, "li");
                props.onMenu(at.X, at.Y);
              }}
            >
              <Ellipsis />
            </button>
          </span>
        </span>
        <Show when={!props.compact}>
          <span class={`${TITLE_LINE} mt-1 [&_.provider-icon]:opacity-60`}>
            {title()}
            {linkedItems()}
            {provider()}
          </span>
        </Show>
        <Show when={props.compact && props.twoLine === true && (hasBadge() || props.showProvider)}>
          <span class="mt-0.5 flex min-h-5 min-w-0 items-center justify-end gap-1.5 [&_.provider-icon]:opacity-60">
            {linkedItems()}
            {provider()}
          </span>
        </Show>
        <Show when={props.search?.snippet}>
          {(snippet) => (
            <span class={`mt-1 line-clamp-2 text-[0.75rem] leading-4 text-secondary-label ${MARK}`}>
              <Highlighted
                text={snippet()}
                ranges={findSearchTokenRanges(snippet(), props.search?.query ?? "")}
              />
            </span>
          )}
        </Show>
      </div>
    </li>
  );
}

export function SnoozeSubmenu(props: {
  label: string;
  disabled?: boolean;
  onSnooze: (until: string) => void;
  onCustom: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentMinute = useSelect(minute, environment);
  const environmentPresets = useSelect(snoozePresets, environment);
  const environmentTimestampFormat = useSelect(timestampFormat, environment);
  const presets = createMemo(() =>
    resolveSnoozePresets(new Date(environmentMinute()), {
      presets: environmentPresets(),
      formatTime: (date) => shortTimestamp(date.toISOString(), environmentTimestampFormat()),
    }),
  );
  const pick = (preset: SnoozePreset) => {
    const picked = pickSnoozePreset({
      shown: presets(),
      id: preset.id,
      now: new Date(),
      presets: environmentPresets(),
    });
    if (picked !== undefined) return props.onSnooze(picked.snoozedUntil);
    toastManager.add({
      type: "warning",
      title: "Could not snooze thread",
      description: "That snooze time has passed. Choose another time.",
    });
  };
  return (
    <MenuSub>
      <MenuSubTrigger disabled={props.disabled === true}>
        <Clock />
        {props.label}
      </MenuSubTrigger>
      <MenuSubPopup>
        <For each={presets()}>
          {(preset) => (
            <MenuItem onClick={() => pick(preset)}>
              {preset.label}
              <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
            </MenuItem>
          )}
        </For>
        <MenuSeparator />
        <MenuItem onClick={props.onCustom}>Custom…</MenuItem>
      </MenuSubPopup>
    </MenuSub>
  );
}

export function ThreadMenu(props: {
  thread: IWireThreadShell;
  x: number;
  y: number;
  onRename: () => void;
  onConfirm: (kind: IThreadConfirmation) => void;
  onCustomSnooze: () => void;
  onMove: () => void;
  onGroup: () => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const environmentMinute = useSelect(minute, environment);
  const environmentConfirmThreadUnpin = useSelect(confirmThreadUnpin, environment);
  const environmentConfirmThreadArchive = useSelect(confirmThreadArchive, environment);
  const environmentConfirmThreadDelete = useSelect(confirmThreadDelete, environment);
  const shell = useProvider(Shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const navigation = useNavigation();
  const now = () => environmentMinute();
  const subagent = () => shellSubagentRequests()[props.thread.id];
  const snoozed = () => isSnoozed(props.thread, now(), subagent());
  const settled = () => props.thread.settledOverride === "settled";
  const pinned = () => props.thread.pinnedAt != null;
  const canSnoozeNow = () => !snoozed() && canSnooze(props.thread, subagent(), now());
  const regenerating = () => props.thread.titleRegeneration != null;
  const run = (command: IThreadCommand) =>
    dispatch(threadCommand, environment, props.thread.id, command);
  return (
    <MenuPopup
      anchor={{ X: props.x, Y: props.y }}
      side="bottom"
      align="start"
      sideOffset={0}
      label="Thread actions"
      onClose={props.onClose}
    >
      <Show when={canSnoozeNow()}>
        <SnoozeSubmenu
          label="Snooze"
          onSnooze={(until) => void dispatch(snoozeThreads, environment, [props.thread.id], until)}
          onCustom={props.onCustomSnooze}
        />
      </Show>
      <Show when={snoozed()}>
        <MenuItem onClick={() => run({ Kind: "unsnooze" })}>
          <AlarmClockOff />
          Wake now
        </MenuItem>
      </Show>
      <Show when={canSnoozeNow() || snoozed()}>
        <MenuSeparator />
      </Show>
      <Show
        when={settled()}
        fallback={
          <MenuItem onClick={() => dispatch(settleThread, environment, props.thread.id)}>
            <Check />
            Settle
          </MenuItem>
        }
      >
        <MenuItem onClick={() => run({ Kind: "unsettle" })}>
          <Undo2 />
          Un-settle
        </MenuItem>
      </Show>
      <Show
        when={pinned()}
        fallback={
          <MenuItem onClick={() => run({ Kind: "pin" })}>
            <Pin />
            Pin
            <Show when={navigation.shortcut("thread.pin")}>
              {(shortcut) => <MenuShortcut>{shortcut()}</MenuShortcut>}
            </Show>
          </MenuItem>
        }
      >
        <MenuItem
          onClick={() =>
            environmentConfirmThreadUnpin() ? props.onConfirm("unpin") : run({ Kind: "unpin" })
          }
        >
          <PinOff />
          Unpin
          <Show when={navigation.shortcut("thread.pin")}>
            {(shortcut) => <MenuShortcut>{shortcut()}</MenuShortcut>}
          </Show>
        </MenuItem>
      </Show>
      <ThreadGroupItems threads={[props.thread]} onChoose={props.onGroup} />
      <MenuItem onClick={props.onRename}>
        <PenLine />
        Rename
        <Show when={navigation.shortcut("thread.rename")}>
          {(shortcut) => <MenuShortcut>{shortcut()}</MenuShortcut>}
        </Show>
      </MenuItem>
      <MenuItem
        disabled={regenerating()}
        onClick={() => void dispatch(regenerateTitles, environment, [props.thread.id])}
      >
        <RefreshCw />
        {regenerating() ? "Regenerating…" : "Regenerate title"}
        <Show when={navigation.shortcut("thread.regenerateTitle")}>
          {(shortcut) => <MenuShortcut>{shortcut()}</MenuShortcut>}
        </Show>
      </MenuItem>
      <Show when={canMarkUnread(props.thread)}>
        <MenuItem onClick={() => run({ Kind: "markUnread" })}>
          <Mail />
          Mark unread
        </MenuItem>
      </Show>
      <Show when={offersGuestLink(environmentState())}>
        <MenuItem onClick={() => openGuestShare(props.thread.id)}>
          <UserPlus />
          Share with guest
        </MenuItem>
      </Show>
      <Show when={canChangeProject(environmentState().Replica.Config, props.thread)}>
        <MenuItem disabled={!canArchive(props.thread)} onClick={props.onMove}>
          <Folder />
          Move to project…
        </MenuItem>
      </Show>
      <MenuSeparator />
      <MenuItem
        disabled={!canArchive(props.thread)}
        onClick={() =>
          environmentConfirmThreadArchive()
            ? props.onConfirm("archive")
            : void dispatch(archiveThread, environment, props.thread.id)
        }
      >
        <Archive />
        Archive
      </MenuItem>
      <MenuItem
        variant="destructive"
        onClick={() =>
          environmentConfirmThreadDelete() ? props.onConfirm("delete") : run({ Kind: "delete" })
        }
      >
        <Trash2 />
        Delete
      </MenuItem>
    </MenuPopup>
  );
}

// Follows handleMultiSelectContextMenu in apps/web/src/components/Sidebar.tsx, and
// buildBulkTitleRegenerationContextMenuItem and buildBulkUnpinContextMenuItem in Sidebar.logic.ts.
export function BulkThreadMenu(props: {
  threads: IWireThreadShell[];
  x: number;
  y: number;
  onConfirm: (kind: IThreadConfirmation, threads: IWireThreadShell[]) => void;
  onCustomSnooze: () => void;
  onGroup: () => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentMinute = useSelect(minute, environment);
  const environmentConfirmThreadUnpin = useSelect(confirmThreadUnpin, environment);
  const environmentConfirmThreadDelete = useSelect(confirmThreadDelete, environment);
  const shell = useProvider(Shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const count = () => props.threads.length;
  const ids = () => props.threads.map((thread) => thread.id);
  const pinned = () => props.threads.filter((thread) => thread.pinnedAt != null);
  const unsettled = () => props.threads.filter((thread) => thread.settledOverride !== "settled");
  const regeneratable = () => props.threads.filter((thread) => thread.titleRegeneration == null);
  const unreadable = () => props.threads.filter(canMarkUnread);
  const canSnoozeAll = () =>
    props.threads.every((thread) =>
      canSnooze(thread, shellSubagentRequests()[thread.id], environmentMinute()),
    );
  const each = (threads: IWireThreadShell[], command: IThreadCommand) => {
    for (const thread of threads) void dispatch(threadCommand, environment, thread.id, command);
    props.onDone();
  };
  return (
    <MenuPopup
      anchor={{ X: props.x, Y: props.y }}
      side="bottom"
      align="start"
      sideOffset={0}
      label={`Actions for ${count()} threads`}
      onClose={props.onClose}
    >
      <Show when={pinned().length > 0}>
        <MenuItem
          onClick={() => {
            if (environmentConfirmThreadUnpin()) props.onConfirm("unpin", pinned());
            else each(pinned(), { Kind: "unpin" });
          }}
        >
          <PinOff />
          Unpin ({pinned().length})
        </MenuItem>
      </Show>
      <MenuItem
        disabled={unsettled().length === 0}
        onClick={() => {
          void dispatch(
            settleThreads,
            environment,
            unsettled().map((thread) => thread.id),
          );
          props.onDone();
        }}
      >
        <Check />
        Settle ({unsettled().length})
      </MenuItem>
      <Show when={canSnoozeAll()}>
        <SnoozeSubmenu
          label={`Snooze (${count()})`}
          onSnooze={(until) => {
            void dispatch(snoozeThreads, environment, ids(), until);
            props.onDone();
          }}
          onCustom={props.onCustomSnooze}
        />
      </Show>
      <ThreadGroupItems threads={props.threads} onChoose={props.onGroup} onDone={props.onDone} />
      <MenuItem
        disabled={regeneratable().length === 0}
        onClick={() => {
          void dispatch(
            regenerateTitles,
            environment,
            regeneratable().map((thread) => thread.id),
          );
          props.onDone();
        }}
      >
        <RefreshCw />
        {regeneratable().length === 0
          ? `Regenerating… (${count()})`
          : `Regenerate titles (${regeneratable().length})`}
      </MenuItem>
      <Show when={unreadable().length > 0}>
        <MenuItem onClick={() => each(unreadable(), { Kind: "markUnread" })}>
          <Mail />
          Mark unread ({unreadable().length})
        </MenuItem>
      </Show>
      <MenuSeparator />
      <MenuItem
        variant="destructive"
        onClick={() => {
          if (environmentConfirmThreadDelete()) props.onConfirm("delete", props.threads);
          else void dispatch(deleteThreads, environment, ids());
        }}
      >
        <Trash2 />
        Delete ({count()})
      </MenuItem>
    </MenuPopup>
  );
}

// Shown as ConfirmDialogHost.tsx in apps/web shows it.
export function ThreadConfirmDialog(props: {
  kind: IThreadConfirmation | "deleteSideChat" | "unpinGroup";
  /** The thread's title, or how many threads a bulk action takes. */
  title: string | number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const copy = () => confirmationCopy(props.kind, props.title);
  return (
    <AlertDialog onClose={props.onClose}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy().Title}</AlertDialogTitle>
          <Show when={copy().Description}>
            <AlertDialogDescription class="whitespace-pre-line">
              {copy().Description}
            </AlertDialogDescription>
          </Show>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
          <Button
            variant={
              props.kind === "delete" || props.kind === "deleteSideChat" ? "destructive" : "default"
            }
            onClick={() => {
              props.onClose();
              props.onConfirm();
            }}
          >
            Confirm
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
