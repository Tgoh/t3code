import { queuedRunMoves } from "@t3tools/client-runtime/state/thread-workflows";
import { isPasteAsTextShortcut } from "@t3tools/client-runtime/text-paste";
import { RunId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { useInFlight, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createMemo,
  createSignal,
  flush,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { SECOND, useTick } from "./AgentElapsed";
import {
  activeStepIndex,
  CHECKLIST_ROWS,
  checklistWindow,
  currentTodoSteps,
  earlierCompletedSteps,
  type IChecklistStep,
  liveSteps,
} from "./checklist";
import { splitTransferredFiles } from "./attachmentIntake";
import { isAlternate, MOD_LABEL } from "./Composer";
import { AttachmentStrip, IS_MAC, useAttachmentIntake } from "./ComposerAttachments";
import { EDIT_QUEUED_EVENT, focusComposerAtEnd, type IEditQueued } from "./composerFocus";
import Environment from "./Environment";
import {
  ChevronDown,
  ChevronUp,
  CornerUpRight,
  Paperclip,
  PenLine,
  Square,
  SquareCheck,
  X,
} from "./icons";
import { withShortcut } from "./keybindings";
import { useNavigation } from "./navigation";
import OpenThread, {
  isRowVisible,
  runMessage,
  timelineItem,
  latestRun,
  queuedRunIds,
  timelineIds,
} from "./OpenThread";
import { workingStartedAt } from "./Shell";
import { runlessWorkStartedAt } from "./subagents";
import ThreadSession, {
  beginQueuedEdit,
  cancelQueuedEdit,
  type IThreadSession,
  queueAction,
  queuedAttachments,
  followUpBehavior,
  queueWorkflow,
  removeQueuedAttachment,
  setQueuedEdit,
} from "./ThreadSession";
import { QueuedMessage } from "./TimelineRows";
import { Button, buttonVariants } from "./ui/Button";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { BANNER_TITLE } from "./ui/notice";
import { Textarea } from "./ui/Textarea";
import { currentActivity, REPLYING } from "./turnActivity";
import { useWorkspaceRoot } from "./workspaceRoot";

const STATUS_SELECTOR = "[data-turn-status]";

const STEPS = "m-0 min-w-0 flex-1 list-none p-0";

const QUEUED_TOGGLE =
  "ml-auto inline-flex flex-none cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1 py-0 whitespace-nowrap hover:text-foreground aria-expanded:text-foreground [&_svg]:size-3.5 [&_svg]:transition-transform [&_svg]:duration-120 [&_svg]:ease-[ease] aria-expanded:[&_svg]:rotate-180";

// Follows formatWorkingTimerNow in apps/web/src/components/chat/TimelineWorkGroupRows.logic.ts.
function workingTimer(since: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / SECOND));
  return seconds < 60 ? `${seconds}s` : formatDuration(seconds * SECOND);
}

/** How long the thread's turn has worked, ticking each second while mounted. */
export function useWorkingTimer(): Accessor<string | null> {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const now = useTick(() => true);
  return () => {
    const row = environmentState().Replica.Shell.Threads[threadState().ThreadId];
    const since =
      (row === undefined ? null : workingStartedAt(row)) ?? runlessWorkStartedAt(threadState());
    return since === null ? null : workingTimer(since, now());
  };
}

function useActivity(running: Accessor<boolean>): Accessor<string | null> {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const threadTimelineIds = useSelect(timelineIds, thread);
  const threadLatestRun = useSelect(latestRun, thread);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const workspaceRoot = useWorkspaceRoot();
  return createMemo(() => {
    if (!running()) return null;
    const ids = threadTimelineIds();
    return currentActivity({
      Count: ids.length,
      ItemAt: (index) => {
        const id = ids[index]!;
        return isRowVisible(threadState(), id) ? timelineItem(threadState(), id) : undefined;
      },
      RunId: threadLatestRun()?.id ?? null,
      Subagents: threadState().Subagents,
      WorkspaceRoot: workspaceRoot(),
      WindowsHost: environmentState().Replica.Config?.environment.platform.os === "windows",
    });
  });
}

export interface IChecklist {
  Steps: readonly IChecklistStep[];
  Active: number;
  Done: number;
}

/** The running turn's to-do list, or null before it has one and once the turn ends. */
export function useChecklist(running: Accessor<boolean>): Accessor<IChecklist | null> {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const threadLatestRun = useSelect(latestRun, thread);
  const threadTimelineIds = useSelect(timelineIds, thread);
  return createMemo(() => {
    const run = threadLatestRun();
    if (!running() || run === null) return null;
    const ids = threadTimelineIds();
    function* newestFirst() {
      for (let index = ids.length - 1; index >= 0; index -= 1)
        yield timelineItem(threadState(), ids[index]!);
    }
    const runOrdinal = (runId: string) => threadState().Runs[runId]?.ordinal;
    const current = currentTodoSteps(newestFirst(), run, runOrdinal);
    if (current === null) return null;
    const earlier = earlierCompletedSteps(
      Object.values(threadState().Plans).flatMap((plan) =>
        plan.kind === "todo_list" &&
        plan.runId !== null &&
        (runOrdinal(plan.runId) ?? Infinity) < run.ordinal
          ? [plan.steps]
          : [],
      ),
    );
    const steps = liveSteps(current, earlier);
    if (steps.length === 0) return null;
    return {
      Steps: steps,
      Active: activeStepIndex(steps),
      Done: steps.filter((step) => step.status === "completed").length,
    };
  });
}

export const checklistRows = (checklist: IChecklist | null): number =>
  checklist === null ? 0 : Math.min(checklist.Steps.length, CHECKLIST_ROWS);

function ChecklistStep(props: { step: IChecklistStep; active: boolean }) {
  return (
    <li
      class="group/step flex h-[var(--checklist-row-height,1.375rem)] items-center gap-2 data-active:font-medium data-active:text-foreground [&_svg]:size-3.5 [&_svg]:flex-none"
      data-active={props.active ? "" : undefined}
      data-done={props.step.status === "completed" ? "" : undefined}
    >
      <Show when={props.step.status === "completed"} fallback={<Square />}>
        <SquareCheck />
      </Show>
      <span class="min-w-0 truncate group-data-done/step:line-through">{props.step.text}</span>
    </li>
  );
}

function ChecklistSteps(props: {
  checklist: IChecklist;
  start: number;
  end: number;
  class: string;
}) {
  const steps = () => props.checklist.Steps.slice(props.start, props.end);
  return (
    <ol class={props.class}>
      <For each={steps()} keyed={false}>
        {(step, index) => (
          <ChecklistStep step={step()} active={props.start + index === props.checklist.Active} />
        )}
      </For>
    </ol>
  );
}

function StatusPopover(props: {
  label: string;
  toggle: HTMLButtonElement;
  initialFocus?: ((popup: HTMLElement) => HTMLElement | null) | undefined;
  onClose: () => void;
  children: JSX.Element;
}) {
  return (
    <PopoverPopup
      anchor={props.toggle.closest<HTMLElement>(STATUS_SELECTOR) ?? props.toggle}
      trigger={props.toggle}
      side="top"
      align="end"
      padding="compact"
      class="w-(--anchor-width)"
      label={props.label}
      {...(props.initialFocus ? { initialFocus: props.initialFocus } : {})}
      onClose={props.onClose}
    >
      <div class="max-h-[min(24rem,50dvh)] overflow-y-auto text-[0.875rem] text-foreground">
        {props.children}
      </div>
    </PopoverPopup>
  );
}

function ChecklistPopover(props: {
  checklist: IChecklist;
  toggle: HTMLButtonElement;
  onClose: () => void;
}) {
  return (
    <StatusPopover label="To-do list" toggle={props.toggle} onClose={props.onClose}>
      <ChecklistSteps
        checklist={props.checklist}
        start={0}
        end={props.checklist.Steps.length}
        class={`${STEPS} text-muted-foreground`}
      />
    </StatusPopover>
  );
}

function ChecklistToggle(props: { checklist: IChecklist; count: string }) {
  const [open, setOpen] = createSignal(false);
  const [toggle, setToggle] = createSignal<HTMLButtonElement>();
  return (
    <>
      <button
        ref={setToggle}
        class={`${QUEUED_TOGGLE} h-(--checklist-row-height)`}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        aria-label={`${props.count} done, show all steps`}
        onClick={() => setOpen((held) => !held)}
      >
        {props.count}
        <ChevronUp />
      </button>
      <Presence when={open() && toggle()}>
        {(held) => (
          <ChecklistPopover
            checklist={props.checklist}
            toggle={held()}
            onClose={() => setOpen(false)}
          />
        )}
      </Presence>
    </>
  );
}

// Every row's height is fixed, so a step changing status never changes the list's height.
function Checklist(props: { checklist: IChecklist }) {
  const shown = () => checklistWindow(props.checklist.Steps.length, props.checklist.Active);
  const hidden = () => props.checklist.Steps.length > CHECKLIST_ROWS;
  const count = () => `${props.checklist.Done}/${props.checklist.Steps.length}`;
  return (
    <>
      <ChecklistSteps
        checklist={props.checklist}
        start={shown().start}
        end={shown().end}
        class={STEPS}
      />
      <Show
        when={hidden()}
        fallback={
          <span class="ml-auto inline-flex h-(--checklist-row-height) flex-none items-center">
            {count()}
          </span>
        }
      >
        <ChecklistToggle checklist={props.checklist} count={count()} />
      </Show>
    </>
  );
}

interface IQueuePlace {
  /** Whether the queue's shortcuts act on this message: Send now on the first, Edit on the last. */
  First: boolean;
  Last: boolean;
  Moves: ReturnType<typeof queuedRunMoves>;
}

function queuePlace(ids: ReadonlyArray<string>, index: number): IQueuePlace {
  const queued = ids.map((id) => ({ run: { id: RunId.make(id) } }));
  return {
    First: index === 0,
    Last: index === ids.length - 1,
    Moves: queuedRunMoves(queued, index),
  };
}

function QueuedEditor(props: {
  runId: string;
  ref: (editor: HTMLTextAreaElement) => void;
  onEdited: () => void;
}) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const sessionQueueWorkflow = useSelect(queueWorkflow, session);
  const sessionFollowUpBehavior = useSelect(followUpBehavior, session);
  const queueing = useInFlight(queueAction, () => sessionState());
  const runId = untrack(() => props.runId);
  const attachments = useSelect((held: IThreadSession) => queuedAttachments(held, runId), session);
  const intake = useAttachmentIntake(runId);
  const preparing = () => intake.preparing({ QueuedRunId: runId });
  const edit = () => sessionState().QueuedEdits[runId];
  const text = () => edit()?.Text ?? "";
  const savable = () =>
    !queueing() &&
    preparing().length === 0 &&
    (text().trim() !== "" || attachments().Sent.length + attachments().Added.length > 0);
  const cancel = () => {
    if (queueing()) return;
    void dispatch(cancelQueuedEdit, session, runId);
    props.onEdited();
  };
  const save = (alternate: boolean) => {
    if (!savable()) return;
    void dispatch(queueAction, session, {
      Kind: "edit",
      RunId: runId,
      Text: text(),
      Alternate: alternate,
    }).then(() => {
      flush();
      if (edit() === undefined) props.onEdited();
    });
  };
  let pasteAsTextUntil = 0;
  const onPaste = (event: ClipboardEvent & { currentTarget: HTMLTextAreaElement }) => {
    const data = event.clipboardData;
    if (data === null) return;
    const bypass = event.timeStamp <= pasteAsTextUntil;
    pasteAsTextUntil = 0;
    if (queueing()) return;
    const { value, selectionStart: start, selectionEnd: end } = event.currentTarget;
    if (
      intake.pasteFiles(data, bypass) ||
      intake.foldPaste(data.getData("text/plain"), bypass, value.length, { start, end })
    )
      event.preventDefault();
  };
  const takesDrop = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
  return (
    <div
      class="flex min-w-0 flex-1 flex-col gap-1.5"
      onDragOver={(event) => {
        if (!takesDrop(event)) return;
        event.preventDefault();
        event.dataTransfer!.dropEffect = queueing() ? "none" : "copy";
      }}
      onDrop={(event) => {
        if (!takesDrop(event)) return;
        event.preventDefault();
        if (queueing()) return;
        const { files, folders } = splitTransferredFiles(event.dataTransfer!);
        intake.addFolders(folders);
        void intake.addFiles(files);
      }}
    >
      <Textarea
        aria-label="Edit queued message"
        rows={3}
        value={text()}
        ref={(element) => props.ref(element)}
        onInput={(event) => dispatch(setQueuedEdit, session, runId, event.currentTarget.value)}
        onPaste={onPaste}
        onKeyDown={(event) => {
          if (isPasteAsTextShortcut(event, IS_MAC)) pasteAsTextUntil = event.timeStamp + 1_000;
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            save(isAlternate(event));
          }
        }}
      />
      <AttachmentStrip
        sent={attachments().Sent}
        files={attachments().Added}
        preparing={preparing()}
        disabled={queueing()}
        imagesClass=""
        filesClass=""
        onRemoveSent={(id) => void dispatch(removeQueuedAttachment, session, runId, id)}
      />
      <div class="flex items-center justify-end gap-1.5">
        <label
          class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} mr-auto`}
          data-tip="Attach files"
        >
          <Paperclip />
          <input
            type="file"
            class="hidden"
            aria-label="Attach files to the queued message"
            multiple
            disabled={queueing() || intake.files.status().state !== "live"}
            onChange={(event) => {
              void intake.addFiles(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }}
          />
        </label>
        <Button size="xs" variant="ghost" disabled={queueing()} onClick={cancel}>
          Cancel
        </Button>
        <Button
          size="xs"
          disabled={!savable()}
          data-tip={
            sessionQueueWorkflow().CanSteer && sessionFollowUpBehavior() === "queue"
              ? `${MOD_LABEL}-click or ${MOD_LABEL}+Enter to save and steer`
              : undefined
          }
          onClick={(event) => save(isAlternate(event))}
        >
          Save
        </Button>
      </div>
    </div>
  );
}

// Follows QueuedMessage's actions in apps/web/src/components/chat/QueuedRunsControl.tsx.
function QueuedRow(props: { runId: string; place: IQueuePlace; onEdited: () => void }) {
  const thread = useProvider(OpenThread);
  const threadState = useEntity(thread);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const sessionQueueWorkflow = useSelect(queueWorkflow, session);
  const queueing = useInFlight(queueAction, () => sessionState());
  const editing = () => sessionState().QueuedEdits[props.runId] !== undefined;
  const navigation = useNavigation();
  const [editor, setEditor] = createSignal<HTMLTextAreaElement>();
  const message = () => runMessage(threadState(), props.runId);
  const editable = () => message()?.context?.guest === undefined;
  const workflow = () => sessionQueueWorkflow();
  const canSendNow = () =>
    workflow().CanSendNow ||
    (workflow().CanSteer && !workflow().SteerBlocked.includes(props.runId));
  return (
    <div class="mt-1.5 flex items-center gap-2 wrap-anywhere">
      <Show
        when={editing()}
        fallback={
          <div class="flex min-w-0 flex-1 flex-col">
            <QueuedMessage runId={props.runId} />
            <AttachmentStrip
              sent={message()?.attachments ?? []}
              files={[]}
              preparing={[]}
              imagesClass="pt-1"
              filesClass="pt-1"
            />
          </div>
        }
      >
        <QueuedEditor runId={props.runId} ref={setEditor} onEdited={props.onEdited} />
      </Show>
      <Show when={!editing()}>
        <div class="flex flex-none gap-0.5">
          <For each={props.place.Moves} keyed={(move) => move.id}>
            {(move) => (
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={move().title}
                data-tip={move().title}
                disabled={queueing() || move().beforeRunId === undefined}
                onClick={() => {
                  const before = move().beforeRunId;
                  if (before === undefined) return;
                  void dispatch(queueAction, session, {
                    Kind: "reorder",
                    RunId: props.runId,
                    BeforeRunId: before,
                  });
                }}
              >
                <Show when={move().id === "moveUp"} fallback={<ChevronDown />}>
                  <ChevronUp />
                </Show>
              </Button>
            )}
          </For>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label="Send now"
            data-tip={withShortcut(
              "Send now",
              props.place.First
                ? navigation.shortcut("thread.steerQueuedMessage", {
                    composerFocus: true,
                    composerEmpty: true,
                  })
                : null,
            )}
            disabled={queueing() || !canSendNow()}
            onClick={() => dispatch(queueAction, session, { Kind: "sendNow", RunId: props.runId })}
          >
            <CornerUpRight />
          </Button>
          <Show when={editable()}>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Edit queued message"
              data-tip={withShortcut(
                "Edit",
                props.place.Last
                  ? navigation.shortcut("thread.editQueuedMessage", { composerFocus: true })
                  : null,
              )}
              disabled={queueing()}
              onClick={() => {
                dispatch(beginQueuedEdit, session, props.runId);
                onSettled(() => untrack(editor)?.focus());
              }}
            >
              <PenLine />
            </Button>
          </Show>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label="Remove queued message"
            data-tip="Remove"
            disabled={queueing()}
            onClick={() => dispatch(queueAction, session, { Kind: "cancel", RunId: props.runId })}
          >
            <X />
          </Button>
        </div>
      </Show>
    </div>
  );
}

function QueuedPopover(props: {
  working: boolean;
  /** Opened by the Edit shortcut: focus starts in the editor, and goes back once the edit ends. */
  forEdit: boolean;
  toggle: HTMLButtonElement;
  onClose: () => void;
}) {
  const thread = useProvider(OpenThread);
  const threadQueuedRunIds = useSelect(queuedRunIds, thread);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const queueing = useInFlight(queueAction, () => sessionState());
  return (
    <StatusPopover
      label="Queued messages"
      toggle={props.toggle}
      initialFocus={props.forEdit ? (popup) => popup.querySelector("textarea") : undefined}
      onClose={props.onClose}
    >
      <div class={BANNER_TITLE}>
        <strong>Queued</strong>
        <Show when={!props.working}>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={queueing()}
            onClick={() => dispatch(queueAction, session, { Kind: "resume" })}
          >
            Resume
          </Button>
        </Show>
      </div>
      <For each={threadQueuedRunIds()}>
        {(runId, index) => (
          <QueuedRow
            runId={runId}
            place={queuePlace(threadQueuedRunIds(), index())}
            onEdited={() => {
              if (!props.forEdit) return;
              props.onClose();
              focusComposerAtEnd(sessionState().ThreadId);
            }}
          />
        )}
      </For>
    </StatusPopover>
  );
}

function QueuedToggle(props: { queued: number; working: boolean }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const editing = () => Object.keys(sessionState().QueuedEdits).length > 0;
  const [open, setOpen] = createSignal<"list" | "edit" | null>(null);
  const [toggle, setToggle] = createSignal<HTMLButtonElement>();
  onSettled(() => {
    const onEdit = (event: Event) => {
      if ((event as CustomEvent<IEditQueued>).detail.ThreadId === sessionState().ThreadId)
        setOpen("edit");
    };
    window.addEventListener(EDIT_QUEUED_EVENT, onEdit);
    return () => window.removeEventListener(EDIT_QUEUED_EVENT, onEdit);
  });
  return (
    <>
      <button
        ref={setToggle}
        class={`${QUEUED_TOGGLE} group-data-checklist/status:h-(--checklist-row-height)`}
        aria-haspopup="dialog"
        aria-expanded={open() !== null ? "true" : "false"}
        onClick={() => setOpen((held) => (held === null ? "list" : null))}
      >
        <Show when={props.working}>
          <span class="mr-0.5">·</span>
        </Show>
        {props.queued} queued{editing() ? ", editing" : ""}
        <ChevronUp />
      </button>
      <Presence when={open() !== null && toggle()}>
        {(held) => (
          <QueuedPopover
            working={props.working}
            forEdit={open() === "edit"}
            toggle={held()}
            onClose={() => setOpen(null)}
          />
        )}
      </Presence>
    </>
  );
}

/**
 * One line above the composer for the running turn and the queue, or the turn's to-do list once it
 * has one. The line keeps its height whether or not it has anything to say, so showing it never
 * moves the timeline.
 */
export function TurnStatus(props: {
  state: "running" | "waiting" | null;
  checklist: IChecklist | null;
}) {
  const thread = useProvider(OpenThread);
  const threadQueuedRunIds = useSelect(queuedRunIds, thread);
  const queued = () => threadQueuedRunIds().length;
  const activity = useActivity(() => props.state === "running" && props.checklist === null);
  const label = () => {
    if (props.state === null) return null;
    if (props.state === "waiting") return "Waiting";
    const doing = activity();
    return doing === REPLYING ? null : (doing ?? "Thinking");
  };
  return (
    <div
      class="group/status absolute right-(--gutter) bottom-full left-(--gutter) flex h-(--turn-status-height) items-center gap-1 rounded-lg bg-[color-mix(in_srgb,var(--background)_var(--glass-opacity),transparent)] px-3.5 text-[0.8125rem] text-muted-foreground tabular-nums backdrop-blur-(--glass-blur) backdrop-saturate-(--glass-saturation) data-checklist:items-start data-checklist:py-1 data-idle:invisible"
      data-turn-status
      data-idle={props.checklist === null && label() === null && queued() === 0 ? "" : undefined}
      data-checklist={props.checklist !== null ? "" : undefined}
    >
      <Show
        when={props.checklist}
        fallback={
          <Show when={label()}>
            {(text) => <span class="min-w-0 flex-1 truncate">{text()}</span>}
          </Show>
        }
      >
        {(checklist) => <Checklist checklist={checklist()} />}
      </Show>
      <Show when={queued() > 0}>
        <QueuedToggle queued={queued()} working={props.state !== null} />
      </Show>
    </div>
  );
}
