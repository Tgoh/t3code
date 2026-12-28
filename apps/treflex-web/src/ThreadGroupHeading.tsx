// Follows SidebarThreadGroup in apps/web/src/components/sidebar/SidebarThreadGroup.tsx.
import {
  threadGroupPinnable,
  threadGroupPullRequestCount,
} from "@t3tools/client-runtime/state/thread-groups";
import type { ProjectIconColor } from "@t3tools/contracts";
import { createMemo, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { GroupIcon } from "./brand";
import { contextMenuPoint, menuPoint } from "./contextMenuKey";
import Environment, { settleThreads, snoozeThreads, threadCommand } from "./Environment";
import { newThreadInGroup, pinThreads } from "./groupActions";
import {
  AlarmClockOff,
  ChevronDown,
  CircleCheck,
  Clock,
  Ellipsis,
  Pencil,
  Pin,
  PinOff,
  SquarePen,
  Undo2,
  Ungroup,
} from "./icons";
import { minute } from "./Infrastructure/clock";
import type { IThreadCommand } from "./Infrastructure/commandEffects";
import { PullRequestGlyph } from "./pullRequestLook";
import Shell, {
  backgroundRows,
  canSnooze,
  sidebarRowThreadId,
  sidebarStatus,
  subagentRequests,
} from "./Shell";
import {
  type IShownStatus,
  shownStatus,
  SnoozeSubmenu,
  STATUS_TONE,
  StatusIcon,
  statusLabel,
} from "./ThreadCard";
import {
  GROUP_TINTS,
  groupDestinations,
  groupMembers,
  type IGroupHeading,
  pinTargets,
} from "./threadGroups";
import { timeUntil } from "./timestamps";
import { Button } from "./ui/Button";
import {
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "./ui/Menu";
import { longPress, useSidebarSheet } from "./viewport";

// Lower is more urgent. A status left out, such as a lost connection, leaves the heading its count.
const STATUS_RANK: Partial<Record<IShownStatus, number>> = {
  input: 0,
  action: 0,
  approval: 1,
  request: 2,
  limited: 2,
  failed: 3,
  preparing: 4,
  working: 4,
  waiting: 5,
  done: 6,
};

export function ThreadGroupHeading(props: {
  heading: IGroupHeading;
  tint: ProjectIconColor | undefined;
  menuOpen: boolean;
  onToggle: () => void;
  onMenu: (x: number, y: number) => void;
  onCarryStart: (event: PointerEvent) => void;
}) {
  const environment = useProvider(Environment);
  const environmentMinute = useSelect(minute, environment);
  const shell = useProvider(Shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const shellBackgroundRows = useSelect(backgroundRows, shell);
  const openThreadId = useSelect(sidebarRowThreadId, shell);
  const group = () => props.heading.Group;
  const members = () => props.heading.Members;
  const count = () => `${members().length}${props.heading.Partial ? "+" : ""}`;
  const pullRequests = createMemo(() => threadGroupPullRequestCount(members() as never));
  const pullRequestLabel = () => `${pullRequests()}${props.heading.Partial ? "+" : ""}`;
  /** The most urgent status its hidden rows would show. */
  const urgent = createMemo(() => {
    if (!props.heading.Collapsed) return null;
    let best: { Status: IShownStatus; Label: string; Rank: number } | null = null;
    for (const thread of members()) {
      if (thread.id === openThreadId()) continue;
      const status = shownStatus(
        sidebarStatus(
          thread,
          shellSubagentRequests()[thread.id],
          undefined,
          shellBackgroundRows()[thread.id],
        ),
      );
      const rank = status === null ? undefined : STATUS_RANK[status];
      if (status !== null && rank !== undefined && (best === null || rank < best.Rank))
        best = { Status: status, Label: statusLabel(status, thread), Rank: rank };
    }
    return best;
  });
  const press = longPress((x, y) => props.onMenu(x, y));
  return (
    <li
      class={[
        "group/thread-group relative flex h-9 shrink-0 list-none items-center pt-1",
        props.tint !== undefined && [
          "isolate after:absolute after:top-1 after:right-0 after:bottom-0 after:left-0 after:-z-10 after:rounded-t-md in-data-folder-group:after:left-3.5",
          props.heading.Collapsed && !props.heading.Active && "after:rounded-b-md",
          GROUP_TINTS[props.tint],
        ],
      ]}
      data-group-heading={props.heading.Id}
      onContextMenu={(event) => {
        event.preventDefault();
        const at = contextMenuPoint(event, event.currentTarget);
        props.onMenu(at.X, at.Y);
      }}
    >
      <button
        type="button"
        aria-expanded={props.heading.Collapsed ? "false" : "true"}
        class={[
          "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-1.5 pe-2.5 text-left text-sm font-medium outline-none select-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset any-pointer-coarse:pe-9 in-data-thread-over:bg-sidebar-row-hover in-data-thread-over:ring-1 in-data-thread-over:ring-primary/70 in-data-thread-over:ring-inset [@media(hover:none)]:[-webkit-touch-callout:none]",
          props.heading.Active
            ? "text-sidebar-foreground"
            : "text-sidebar-foreground/75 hover:text-sidebar-foreground",
        ]}
        onClick={() => {
          if (!press.swallowsClick()) props.onToggle();
        }}
        onPointerDown={(event) => {
          props.onCarryStart(event);
          press.onPointerDown(event);
        }}
        onPointerMove={press.onPointerMove}
        onPointerUp={press.onPointerUp}
        onPointerCancel={press.onPointerCancel}
      >
        <ChevronDown
          class={`size-3 shrink-0 text-sidebar-muted-foreground ${props.heading.Collapsed ? "-rotate-90" : ""}`}
        />
        <Show when={group().icon}>{(icon) => <GroupIcon icon={icon()} />}</Show>
        <span
          class="min-w-0 flex-1 truncate"
          dir="auto"
          data-tip={group().name}
          data-tip-truncated
          data-tip-align="start"
        >
          {group().name}
        </span>
        <Show when={props.heading.WakeAt}>
          {(wakeAt) => (
            <span class="flex shrink-0 items-center gap-1 text-xs font-normal text-info-foreground">
              <Clock class="size-3" />
              {timeUntil(wakeAt(), environmentMinute())}
            </span>
          )}
        </Show>
        <Show when={pullRequests() > 0}>
          <span class="flex shrink-0 items-center gap-0.5 text-xs font-normal text-secondary-label tabular-nums">
            <PullRequestGlyph look="open" class="size-3" />
            <span aria-hidden="true">{pullRequestLabel()}</span>
            <span class="sr-only">Pull requests: {pullRequestLabel()}</span>
          </span>
        </Show>
        <span
          class={[
            "flex min-w-3 justify-center text-xs font-normal text-secondary-label tabular-nums not-any-pointer-coarse:group-hover/thread-group:opacity-0 not-any-pointer-coarse:group-has-[[data-group-actions]:focus-visible]/thread-group:opacity-0",
            props.menuOpen && "not-any-pointer-coarse:opacity-0",
          ]}
        >
          <Show when={urgent()} fallback={count()}>
            {(held) => (
              <span class={`flex [&_svg]:size-3.5 ${STATUS_TONE[held().Status]}`}>
                <StatusIcon status={held().Status} />
                <span class="sr-only">{held().Label}</span>
              </span>
            )}
          </Show>
        </span>
      </button>
      <span
        class={[
          "absolute top-1 right-0.5 bottom-0 flex items-center group-hover/thread-group:opacity-100 has-[:focus-visible]:opacity-100 any-pointer-coarse:opacity-100 sm:right-1",
          props.menuOpen ? "opacity-100" : "opacity-0",
        ]}
      >
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={`Group actions for ${group().name}`}
          data-tip="Group actions"
          data-group-actions
          onClick={(event) => {
            const at = menuPoint(event, "li");
            props.onMenu(at.X, at.Y);
          }}
        >
          <Ellipsis />
        </Button>
      </span>
    </li>
  );
}

export function ThreadGroupMenu(props: {
  heading: IGroupHeading;
  x: number;
  y: number;
  onEdit: (kind: "rename" | "dissolve") => void;
  onUnpin: (threadIds: string[]) => void;
  onCustomSnooze: (threadIds: string[]) => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentMinute = useSelect(minute, environment);
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const sidebar = useSidebarSheet();
  const loaded = () => Object.values(shellState().Threads);
  const ids = () => props.heading.Whole.map((thread) => thread.id);
  const reach = () =>
    props.heading.Whole.length > props.heading.Members.length ? " in all projects" : "";
  const pins = () => pinTargets(props.heading, loaded()).map((thread) => thread.id);
  const destinations = createMemo(() =>
    groupDestinations(groupMembers(loaded(), props.heading.Group.id), shellState().Projects),
  );
  const snoozable = () =>
    props.heading.Whole.every((thread) =>
      canSnooze(thread, shellSubagentRequests()[thread.id], environmentMinute()),
    );
  const start = (projectId: string) => {
    sidebar.choseThread();
    void dispatch(newThreadInGroup, environment, projectId, props.heading.Group);
  };
  const each = (command: IThreadCommand) => {
    for (const id of ids()) void dispatch(threadCommand, environment, id, command);
  };
  return (
    <MenuPopup
      anchor={{ X: props.x, Y: props.y }}
      side="bottom"
      align="start"
      sideOffset={0}
      label="Group actions"
      onClose={props.onClose}
    >
      <Show
        when={destinations().length > 1}
        fallback={
          <MenuItem
            disabled={destinations().length === 0}
            onClick={() => {
              const [project] = destinations();
              if (project !== undefined) start(project.id);
            }}
          >
            <SquarePen />
            New thread in group
          </MenuItem>
        }
      >
        <MenuSub>
          <MenuSubTrigger>
            <SquarePen />
            New thread in group
          </MenuSubTrigger>
          <MenuSubPopup>
            <For each={destinations()}>
              {(project) => <MenuItem onClick={() => start(project.id)}>{project.title}</MenuItem>}
            </For>
          </MenuSubPopup>
        </MenuSub>
      </Show>
      <MenuSeparator />
      <Show when={threadGroupPinnable(props.heading.Section)}>
        <Show
          when={props.heading.Section === "pinned"}
          fallback={
            <MenuItem onClick={() => void dispatch(pinThreads, environment, pins())}>
              <Pin />
              Pin group{reach()}
            </MenuItem>
          }
        >
          <MenuItem onClick={() => props.onUnpin(pins())}>
            <PinOff />
            Unpin group{reach()}
          </MenuItem>
        </Show>
      </Show>
      <Show
        when={props.heading.Section === "settled"}
        fallback={
          <MenuItem onClick={() => void dispatch(settleThreads, environment, ids())}>
            <CircleCheck />
            Settle group{reach()}
          </MenuItem>
        }
      >
        <MenuItem onClick={() => each({ Kind: "unsettle" })}>
          <Undo2 />
          Reopen group
        </MenuItem>
      </Show>
      <Show
        when={props.heading.Section === "snoozed"}
        fallback={
          <SnoozeSubmenu
            label={`Snooze group${reach()}`}
            disabled={!snoozable()}
            onSnooze={(until) => void dispatch(snoozeThreads, environment, ids(), until)}
            onCustom={() => props.onCustomSnooze(ids())}
          />
        }
      >
        <MenuItem onClick={() => each({ Kind: "unsnooze" })}>
          <AlarmClockOff />
          Wake group
        </MenuItem>
      </Show>
      <MenuSeparator />
      <MenuItem onClick={() => props.onEdit("rename")}>
        <Pencil />
        Edit group
      </MenuItem>
      <MenuItem onClick={() => props.onEdit("dissolve")}>
        <Ungroup />
        Ungroup threads{reach()}
      </MenuItem>
    </MenuPopup>
  );
}
