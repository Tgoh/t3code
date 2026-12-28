import { resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { threadRecentUse } from "@t3tools/shared/paletteSearch";
import { textDirection } from "@t3tools/shared/textDirection";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js";
import { useEntity, useProvider, useSelect } from "treflex-solid";

import { ProjectBadge, ProviderIcon } from "./brand";
import Environment from "./Environment";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { useNavigation } from "./navigation";
import { useOverlays } from "./overlays";
import {
  type ISwitcher,
  type ISwitcherEvent,
  openSwitcher,
  recentThreads,
  stepSwitcher,
  switcherKeyEvent,
} from "./recentThreads";
import Shell, {
  activityAt,
  backgroundRows,
  type IShell,
  sidebarStatus,
  sidebarThreads,
  subagentRequests,
} from "./Shell";
import {
  MachineIcon,
  shownStatus,
  STATUS_TONE,
  StatusIcon,
  statusLabel,
  useRowConnection,
} from "./ThreadCard";
import { modelDisplay } from "./ThreadSession";
import { threadSubject } from "./threadSearch";
import { clockNow, relativeTime } from "./timestamps";
import { CommandFooter, CommandListHeading, CommandOverlayPopup } from "./ui/Command";
import { Kbd, KbdGroup } from "./ui/Kbd";

// Follows apps/web/src/components/recentThreads/RecentThreadSwitcher.tsx.

const SHOW_DELAY_MS = 200;

const ROW =
  "flex cursor-default select-none items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground";

function createSwitcher() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const shellThreads = useSelect(sidebarThreads, useProvider(Shell));
  const navigation = useNavigation();
  const overlays = useOverlays();
  const selected = () => environmentState().Local.SelectedThreadId;
  const visits = createMemo<readonly string[]>((held = []) => {
    const threadId = selected();
    return threadId === null || threadId === held[0]
      ? held
      : [threadId, ...held.filter((visited) => visited !== threadId)];
  });
  const [shown, setShown] = createSignal<ISwitcher | null>(null);
  // The keys read and write this one: two can arrive before the signal's write lands.
  let switcher: ISwitcher | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const openable = (threadId: string) => {
    const thread = environmentState().Replica.Shell.Threads[threadId];
    return thread !== undefined && thread.archivedAt == null;
  };
  const show = (next: ISwitcher | null) => {
    switcher = next;
    setShown(next?.Shown === true ? next : null);
    if (next === null) clearTimeout(timer);
  };
  const run = (event: ISwitcherEvent) => {
    if (switcher === null) return;
    const { Switcher, Target } = stepSwitcher(switcher, event);
    show(Switcher);
    // A thread can be archived or deleted while the list is open.
    if (Target !== null && openable(Target)) navigation.goToThread(Target);
  };
  const open = (backwards: boolean) => {
    const recent = recentThreads(
      visits(),
      openable,
      shellThreads().map((thread) => ({
        ThreadId: thread.id,
        RecentUse: threadRecentUse(threadSubject(thread, environmentState().EnvironmentId)),
      })),
    );
    return openSwitcher(recent, {
      Backwards: backwards,
      Covered: environmentState().Local.View !== null || recent.ThreadIds[0] !== selected(),
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (switcher === null) {
      if (event.isComposing || event.keyCode === 229) return;
      const command = navigation.command(event);
      if (command !== "thread.recent.next" && command !== "thread.recent.previous") return;
      if (navigation.palette() !== null || overlays.modal()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      switcher = open(command === "thread.recent.previous");
      if (!event.ctrlKey) run({ Kind: "commit" });
      else if (switcher !== null) timer = setTimeout(() => run({ Kind: "show" }), SHOW_DELAY_MS);
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const next = switcherKeyEvent(event, navigation.command(event));
    if (next !== null) run(next);
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key === "Control") run({ Kind: "commit" });
  };
  const cancel = () => run({ Kind: "cancel" });
  // Once it shows, its own layer takes the presses outside it.
  const onPointerDown = () => {
    if (switcher?.Shown === false) cancel();
  };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", cancel);
  window.addEventListener("pointerdown", onPointerDown, true);
  onCleanup(() => {
    clearTimeout(timer);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("pointerdown", onPointerDown, true);
  });
  return { shown, run, cancel };
}

function useStatus() {
  const shell = useProvider(Shell);
  const requests = useSelect(subagentRequests, shell);
  const background = useSelect(backgroundRows, shell);
  const connection = useRowConnection();
  return (thread: IWireThreadShell) =>
    shownStatus(
      sidebarStatus(thread, requests()[thread.id], connection(), background()[thread.id]),
    );
}

function RecentThreadRow(props: {
  thread: IWireThreadShell;
  current: boolean;
  selected: boolean;
  label: string;
  now: number;
  onChoose: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const status = useStatus();
  const project = () => environmentState().Replica.Shell.Projects[props.thread.projectId];
  const driver = () =>
    modelDisplay(environmentState().Replica.Providers, props.thread.modelSelection).Driver;
  let row!: HTMLDivElement;
  createEffect(
    () => props.selected,
    (selected) => {
      if (selected) row.scrollIntoView({ block: "nearest" });
    },
  );
  return (
    <div
      ref={row}
      role="option"
      aria-selected={props.selected ? "true" : "false"}
      aria-label={props.label}
      class={ROW}
      onClick={() => props.onChoose()}
      onContextMenu={(event) => {
        // On a Mac, a click with Ctrl held, as it is here, is a right-click.
        if (event.button !== 0) return;
        event.preventDefault();
        props.onChoose();
      }}
    >
      <ProjectBadge project={project()} size={16} />
      <span aria-hidden="true" class="flex min-w-0 flex-1 flex-col">
        <span class="flex h-5 min-w-0 items-center gap-1.5">
          <span class="min-w-0 flex-1 truncate font-medium" dir={textDirection(props.thread.title)}>
            {props.thread.title}
          </span>
          <span class="flex shrink-0 items-center text-xs text-muted-foreground tabular-nums">
            <Show
              when={status(props.thread)}
              fallback={
                props.current
                  ? "Current"
                  : relativeTime(activityAt(props.thread) ?? props.thread.updatedAt, props.now)
              }
            >
              {(held) => (
                <span
                  class={`inline-flex items-center gap-1 [&_svg]:size-3 ${STATUS_TONE[held()]}`}
                >
                  <StatusIcon status={held()} />
                  {statusLabel(held(), props.thread)}
                </span>
              )}
            </Show>
          </span>
        </span>
        <span class="flex h-4 min-w-0 items-center gap-1.5 text-xs text-secondary-label">
          <Show when={project()}>
            {(shown) => (
              <>
                <span class="max-w-[40%] shrink-0 truncate" dir={textDirection(shown().title)}>
                  {shown().title}
                </span>
                <span class="shrink-0 text-muted-foreground/70">·</span>
              </>
            )}
          </Show>
          <span class="flex shrink-0 text-icon-muted [&_svg]:size-3.5">
            <MachineIcon kind={resolveEnvironmentMachineKind(environmentState().Replica.Config)} />
          </span>
          <span class="min-w-0 flex-1 truncate">{environmentState().Label}</span>
          <ProviderIcon driver={driver()} size={14} />
        </span>
      </span>
    </div>
  );
}

const isCurrent = (switcher: ISwitcher, threadId: string) =>
  !switcher.Covered && switcher.Order[0] === threadId;

/** What a screen reader says for a row. */
function useSpokenRow() {
  const environmentState = useEntity(useProvider(Environment));
  const status = useStatus();
  return (switcher: ISwitcher, threadId: string) => {
    const thread = environmentState().Replica.Shell.Threads[threadId];
    if (thread === undefined) return "";
    const held = status(thread);
    return [
      thread.title,
      environmentState().Replica.Shell.Projects[thread.projectId]?.title,
      environmentState().Label,
      held === null ? null : statusLabel(held, thread),
      isCurrent(switcher, threadId) ? "current" : null,
      `${switcher.Order.indexOf(threadId) + 1} of ${switcher.Order.length}`,
    ]
      .filter(Boolean)
      .join(", ");
  };
}

function RecentThreadList(props: {
  switcher: ISwitcher;
  run: (event: ISwitcherEvent) => void;
  onPressOutside: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const spoken = useSpokenRow();
  const headingId = createUniqueId();
  const now = clockNow();
  const threads = () => environmentState().Replica.Shell.Threads;
  return (
    <CommandOverlayPopup onPressOutside={() => props.onPressOutside()}>
      <div class="flex min-h-0 flex-col p-2">
        <CommandListHeading id={headingId}>Recent threads</CommandListHeading>
        <div
          role="listbox"
          aria-labelledby={headingId}
          class="min-h-0 overflow-y-auto overscroll-contain"
        >
          <For each={props.switcher.Order}>
            {(threadId, index) => (
              <Show when={threads()[threadId]}>
                {(thread) => (
                  <Show when={thread().archivedAt == null}>
                    <RecentThreadRow
                      thread={thread()}
                      current={isCurrent(props.switcher, threadId)}
                      selected={props.switcher.Highlight === index()}
                      label={spoken(props.switcher, threadId)}
                      now={now}
                      onChoose={() => props.run({ Kind: "choose", Index: index() })}
                    />
                  </Show>
                )}
              </Show>
            )}
          </For>
        </div>
      </div>
      <CommandFooter>
        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <KbdGroup>
            <Kbd>{isMacPlatform(navigator.platform) ? "⌃" : "Ctrl"}</Kbd>
            <span>Release to open</span>
          </KbdGroup>
          <KbdGroup>
            <Kbd>Esc</Kbd>
            <span>Cancel</span>
          </KbdGroup>
        </div>
      </CommandFooter>
    </CommandOverlayPopup>
  );
}

const RecentThreadSwitcherBody = () => {
  const { shown, run, cancel } = createSwitcher();
  const spoken = useSpokenRow();
  const highlighted = () => {
    const switcher = shown();
    return switcher === null ? "" : spoken(switcher, switcher.Order[switcher.Highlight]!);
  };
  return (
    <>
      {/* Mounted while closed: screen readers often skip a live region that arrives holding text. */}
      <div aria-live="polite" aria-atomic="true" class="sr-only">
        {highlighted()}
      </div>
      <Show when={shown()}>
        {(switcher) => <RecentThreadList switcher={switcher()} run={run} onPressOutside={cancel} />}
      </Show>
    </>
  );
};

/** With a Ctrl shortcut, a tap goes to the previous thread and a hold lists the recent ones. */
export const RecentThreadSwitcher = (props: { state: IShell }) => (
  <Shell value={props.state}>
    <RecentThreadSwitcherBody />
  </Shell>
);
