// The larger fields of ScheduledTaskEditorForm in
// apps/web/src/components/settings/ScheduledTasksSettings.tsx, whose names and text these follow.
import { scheduledTaskDestinationRows } from "@t3tools/client-runtime/scheduled-task-destination";
import {
  emptyWebhookFilterDraft,
  removeWebhookFilterDraft,
  WEBHOOK_FILTER_OPS,
  type WebhookFilterDraft,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  MAX_WEBHOOK_FILTERS,
  ProjectId,
  type ScheduledTask,
  type ScheduledTaskThreadMode,
  sessionGrantsScope,
  ThreadId,
} from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { mSource } from "gt-i18n";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { branchBadge, branchMatchesQuery } from "./branchTarget";
import { copyText } from "./clipboard";
import { baseLabel } from "./draftWorkspace";
import Environment from "./Environment";
import { ChevronDown, Copy, GitBranch, MessageSquare, Plus, Trash2 } from "./icons";
import type { IBranchRef } from "./Infrastructure/sourceControlEffects";
import { useLinkedThread } from "./linkedThread";
import { useOlderThreadSearch } from "./messageSearch";
import ScheduledTasksPage, { rotateWebhook } from "./ScheduledTasksPage";
import {
  BranchList,
  getDefaultBranchList,
  loadBranches,
  loadMoreBranches,
  useBranchList,
} from "./ThreadDetails";
import { BRANCH_SCROLLER, FromRemoteSwitch } from "./ThreadDetailsBranches";
import { searchShell } from "./threadSearch";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button, buttonVariants } from "./ui/Button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxListVirtualized,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxStatus,
  ComboboxTrigger,
} from "./ui/Combobox";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { Presence } from "./ui/Presence";
import { createScrollEnds, getVirtualizedScrollFadeClassName } from "./ui/ScrollArea";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

export const HINT = "text-xs text-muted-foreground";
const DETAIL = "text-sm text-muted-foreground";
const WIDE_TRIGGER = buttonVariants({
  variant: "outline",
  size: "sm",
  class: "w-full justify-between",
});
const COPIED_MS = 2_000;

export function Field(props: {
  label: string;
  hint?: string;
  for?: string;
  children: JSX.Element;
}) {
  return (
    <div class="space-y-1.5">
      <label
        class="flex items-baseline justify-between gap-2 text-base/4.5 sm:text-sm/4 font-medium text-foreground"
        for={props.for}
      >
        <span>{props.label}</span>
        <Show when={props.hint}>
          <span class="font-normal text-2xs text-muted-foreground/80">{props.hint}</span>
        </Show>
      </label>
      {props.children}
    </div>
  );
}

const THREAD_MODES: Record<ScheduledTaskThreadMode, string> = {
  new_thread: "New thread each run",
  continue: "One thread, continuing the conversation",
  fresh_session: "One thread, fresh session each run",
};
const THREAD_MODE_ORDER = Object.keys(THREAD_MODES) as ScheduledTaskThreadMode[];

function destinationDetail(mode: ScheduledTaskThreadMode, bound: boolean): string {
  if (mode === "new_thread")
    return "Each run starts a new thread with the workspace and model below.";
  if (bound)
    return mode === "continue"
      ? "Each run continues this conversation, in its workspace and with its current model."
      : "Each run starts a fresh session in this thread, without earlier runs' context.";
  return mode === "continue"
    ? "The first run starts a thread with the workspace and model below. Later runs continue that conversation."
    : "The first run starts a thread with the workspace and model below. Later runs post there, each in a fresh session without earlier runs' context.";
}

export function DestinationField(props: {
  projectId: string;
  threadId: string;
  threadMode: ScheduledTaskThreadMode;
  disabled: boolean;
  offersModes: boolean;
  onThread: (threadId: string) => void;
  onMode: (mode: ScheduledTaskThreadMode) => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const searchOlder = useOlderThreadSearch();
  const [open, setOpen] = createSignal<HTMLElement | null>(null);
  const [query, setQuery] = createSignal("");
  const opened = props.threadId;
  const saved = opened === "" ? null : useLinkedThread([opened]);
  const threads = () => environmentState().Replica.Shell.Threads;
  const label = () => {
    if (props.threadId === "")
      return props.threadMode === "new_thread" ? "New thread each run" : "Started by the first run";
    const title =
      threads()[props.threadId]?.title ??
      (props.threadId === opened ? saved?.known()?.Title : undefined);
    return title?.trim() || `Thread ${props.threadId}`;
  };
  const rows = createMemo(() => {
    if (open() === null) return [];
    const { EnvironmentId: environmentId } = environmentState();
    return scheduledTaskDestinationRows(
      Object.values(threads()).map((thread) =>
        searchShell(thread, environmentId),
      ) as unknown as Parameters<typeof scheduledTaskDestinationRows>[0],
      {
        environmentId: EnvironmentId.make(environmentId),
        projectId: ProjectId.make(props.projectId),
        current:
          props.threadId === "" ? null : { id: ThreadId.make(props.threadId), title: label() },
        query: query(),
        untitledTitle: "Untitled thread",
      },
    );
  });
  return (
    <Field label="Destination" for="scheduled-task-destination">
      <Show when={props.offersModes}>
        <Select
          value={props.threadMode}
          onValueChange={(mode) => props.onMode(mode as ScheduledTaskThreadMode)}
        >
          <SelectTrigger size="sm" id="scheduled-task-destination">
            <SelectValue>{THREAD_MODES[props.threadMode]}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <For each={THREAD_MODE_ORDER}>
              {(mode) => <SelectItem value={mode}>{THREAD_MODES[mode]}</SelectItem>}
            </For>
          </SelectPopup>
        </Select>
      </Show>
      <Show when={props.threadMode !== "new_thread"}>
        <ComboboxTrigger
          id={
            props.offersModes ? "scheduled-task-destination-thread" : "scheduled-task-destination"
          }
          aria-label="Destination thread"
          class={WIDE_TRIGGER}
          disabled={props.disabled}
          onOpen={(trigger) => {
            setQuery("");
            setOpen(open() === null ? trigger : null);
          }}
        >
          <MessageSquare class="size-3.5 shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate text-left" dir="auto">
            {label()}
          </span>
          <ChevronDown class="size-3.5 shrink-0 text-muted-foreground" />
        </ComboboxTrigger>
        <Presence when={open()} keyed>
          {(trigger) => (
            <Combobox value={props.threadId || null}>
              <ComboboxPopup
                anchor={trigger()}
                align="start"
                side="bottom"
                class="w-80"
                keepsKeyboardDown
                onClose={() => setOpen(null)}
              >
                <ComboboxSearchInput
                  aria-label="Search threads"
                  placeholder="Search all threads..."
                  value={query()}
                  onInput={(event) => {
                    setQuery(event.currentTarget.value);
                    searchOlder(event.currentTarget.value);
                  }}
                />
                <ComboboxEmpty>{rows().length === 0 ? "No threads found." : null}</ComboboxEmpty>
                <div class="flex max-h-72 min-h-0 flex-col">
                  <ComboboxList>
                    <For each={rows()} keyed={(row) => row.id}>
                      {(row) => (
                        <ComboboxItem
                          value={row().id}
                          onClick={() => {
                            if (row().id !== props.threadId) props.onThread(row().id);
                            setOpen(null);
                          }}
                        >
                          <span class="block truncate" dir="auto">
                            {row().title}
                          </span>
                        </ComboboxItem>
                      )}
                    </For>
                  </ComboboxList>
                </div>
              </ComboboxPopup>
            </Combobox>
          )}
        </Presence>
      </Show>
      <div class="space-y-1">
        <p class={DETAIL}>{destinationDetail(props.threadMode, props.threadId !== "")}</p>
        <Show when={props.threadMode !== "new_thread"}>
          <p class={DETAIL}>Deleting the thread also deletes this task.</p>
        </Show>
      </div>
    </Field>
  );
}

// Follows apps/web/src/components/WorktreeBaseBranchPicker.tsx.
export function BaseBranchField(props: {
  cwd: string | null;
  /** Empty while the automatic base loads. */
  value: string;
  listed: IBranchRef | null;
  fromOrigin: boolean;
  disabled: boolean;
  onBase: (ref: IBranchRef) => void;
  onFromOrigin: (fromOrigin: boolean) => void;
}) {
  const [open, setOpen] = createSignal<HTMLElement | null>(null);
  const label = () =>
    baseLabel(
      { Branch: props.value || null, FromOrigin: props.fromOrigin } as Parameters<
        typeof baseLabel
      >[0],
      props.listed,
    );
  return (
    <Field label="Base branch" for="scheduled-task-base-ref">
      <ComboboxTrigger
        id="scheduled-task-base-ref"
        class={WIDE_TRIGGER}
        disabled={props.disabled || props.cwd === null}
        onOpen={(trigger) => setOpen(open() === null ? trigger : null)}
      >
        <GitBranch class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="flex min-w-0 flex-1 text-left">
          <MiddleTruncate value={label()} />
        </span>
        <ChevronDown class="size-3.5 shrink-0 text-muted-foreground" />
      </ComboboxTrigger>
      <Presence when={open()} keyed>
        {(trigger) => (
          <BaseBranchMenu
            trigger={trigger()}
            cwd={props.cwd ?? ""}
            value={props.value || null}
            fromOrigin={props.fromOrigin}
            onBase={(ref) => {
              props.onBase(ref);
              setOpen(null);
            }}
            onFromOrigin={props.onFromOrigin}
            onClose={() => setOpen(null)}
          />
        )}
      </Presence>
    </Field>
  );
}

interface IBaseBranchMenu {
  trigger: HTMLElement;
  cwd: string;
  value: string | null;
  fromOrigin: boolean;
  onBase: (ref: IBranchRef) => void;
  onFromOrigin: (fromOrigin: boolean) => void;
  onClose: () => void;
}

function BaseBranchMenu(props: IBaseBranchMenu) {
  const value = useProvider(BranchList, getDefaultBranchList);
  return (
    <BranchList value={value}>
      <BaseBranchMenuBody {...props} />
    </BranchList>
  );
}

function BaseBranchMenuBody(props: IBaseBranchMenu) {
  const environmentState = useEntity(useProvider(Environment));
  const list = useBranchList(() => ({
    EnvironmentId: environmentState().EnvironmentId,
    Cwd: props.cwd,
  }));
  const loading = useInFlight(loadBranches, () => list.state);
  const loadingMore = useInFlight(loadMoreBranches, () => list.state);
  const [query, setQuery] = createSignal("");
  const { ends, track } = createScrollEnds();
  const branches = () => list.state.Branches ?? [];
  const matching = createMemo(() =>
    branches().filter((ref) => branchMatchesQuery(ref.Name, query())),
  );
  return (
    <Combobox value={props.value}>
      <ComboboxPopup
        anchor={props.trigger}
        class="flex w-80 flex-col"
        side="bottom"
        align="start"
        keepsKeyboardDown
        onClose={props.onClose}
      >
        <ComboboxSearchInput
          dir="ltr"
          pending={loading() || loadingMore()}
          placeholder="Search refs..."
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            list.load(event.currentTarget.value);
          }}
        />
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <ComboboxEmpty>
            <Show when={matching().length === 0 && list.state.Error === null}>
              {loading() ? "Loading refs..." : "No refs found."}
            </Show>
          </ComboboxEmpty>
          <div class="relative flex min-h-0 w-full max-h-56 flex-1 flex-col overflow-hidden">
            <ComboboxListVirtualized class="flex size-full min-h-0 min-w-0 flex-col">
              <div
                ref={track}
                class={`${BRANCH_SCROLLER} ${getVirtualizedScrollFadeClassName(ends())}`}
                style={{ "overflow-y": "auto" }}
                onScroll={(event) => {
                  const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                  if (scrollHeight - scrollTop - clientHeight < clientHeight / 2) list.loadMore();
                }}
              >
                <For each={matching()}>
                  {(ref) => (
                    <ComboboxItem value={ref.Name} onClick={() => props.onBase(ref)}>
                      <div class="flex w-full min-w-0 items-center justify-between gap-2">
                        <span class="flex min-w-0 flex-1">
                          <MiddleTruncate value={ref.Name} />
                        </span>
                        <Show when={branchBadge(ref, props.cwd)}>
                          {(badge) => (
                            <span class="shrink-0 text-3xs text-muted-foreground/45">
                              {badge()}
                            </span>
                          )}
                        </Show>
                      </div>
                    </ComboboxItem>
                  )}
                </For>
              </div>
            </ComboboxListVirtualized>
          </div>
          <FromRemoteSwitch checked={props.fromOrigin} onChange={props.onFromOrigin} />
          <Show when={list.state.Error}>
            {(error) => <ComboboxStatus>{error()}</ComboboxStatus>}
          </Show>
          <Show when={list.state.NextCursor !== null}>
            <ComboboxStatus>
              {loadingMore()
                ? "Loading more refs..."
                : `Showing ${branches().length} of ${list.state.Total} refs`}
            </ComboboxStatus>
          </Show>
        </div>
      </ComboboxPopup>
    </Combobox>
  );
}

export function WebhookFiltersField(props: {
  filters: ReadonlyArray<WebhookFilterDraft>;
  onChange: (filters: ReadonlyArray<WebhookFilterDraft>) => void;
}) {
  const update = (id: string, patch: Partial<WebhookFilterDraft>) =>
    props.onChange(
      props.filters.map((filter) => (filter.id === id ? { ...filter, ...patch } : filter)),
    );
  const opLabel = (op: WebhookFilterDraft["op"]) =>
    mSource(WEBHOOK_FILTER_OPS.find((option) => option.op === op)?.label ?? op);
  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0 space-y-1">
          <Label>Filters</Label>
          <p class={DETAIL}>
            Run only when every filter matches. Other requests are logged as filtered. Separate “is
            one of” values with commas; a value can't contain a comma.
          </p>
        </div>
        <Button
          class="shrink-0"
          variant="outline"
          size="sm"
          disabled={props.filters.length >= MAX_WEBHOOK_FILTERS}
          onClick={() => props.onChange([...props.filters, emptyWebhookFilterDraft()])}
        >
          <Plus />
          Add filter
        </Button>
      </div>
      <For each={props.filters} keyed={(filter) => filter.id}>
        {(filter, index) => (
          <div class="space-y-2 pt-1">
            <div class="flex items-center gap-2">
              <div class="grid min-w-0 flex-1 grid-cols-1">
                <Input
                  dir="ltr"
                  aria-label={`Filter ${index() + 1} path`}
                  placeholder="body.action"
                  value={filter().path}
                  onInput={(event) => update(filter().id, { path: event.currentTarget.value })}
                />
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove filter ${index() + 1}`}
                onClick={() => props.onChange(removeWebhookFilterDraft(props.filters, filter().id))}
              >
                <Trash2 />
              </Button>
            </div>
            <div class="flex items-center gap-2">
              <Select
                value={filter().op}
                onValueChange={(op) => update(filter().id, { op: op as WebhookFilterDraft["op"] })}
              >
                <div class="grid w-44 shrink-0 grid-cols-1">
                  <SelectTrigger size="sm" aria-label={`Filter ${index() + 1} test`}>
                    <SelectValue>{opLabel(filter().op)}</SelectValue>
                  </SelectTrigger>
                </div>
                <SelectPopup>
                  <For each={WEBHOOK_FILTER_OPS}>
                    {(option) => <SelectItem value={option.op}>{mSource(option.label)}</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
              <Show when={filter().op !== "exists"}>
                <div class="grid min-w-0 flex-1 grid-cols-1">
                  <Input
                    aria-label={`Filter ${index() + 1} value`}
                    placeholder={filter().op === "in" ? "opened, reopened" : "opened"}
                    value={filter().value}
                    onInput={(event) => update(filter().id, { value: event.currentTarget.value })}
                  />
                </div>
              </Show>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}

/** The task's address, whose token lets anyone who has it run the task. */
export function WebhookEndpointField(props: {
  task: ScheduledTask | null;
  onFailure: (title: string, description: string) => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const page = useProvider(ScheduledTasksPage);
  const dispatch = useDispatch();
  const [copied, setCopied] = createSignal(false);
  const [confirming, setConfirming] = createSignal(false);
  const [rotating, setRotating] = createSignal(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(copiedTimer));
  const address = createMemo(() => {
    const endpoint = props.task?.webhook;
    return endpoint == null ? null : webhookAddress(endpoint, `${location.origin}/`);
  });
  const copy = async (url: string) => {
    if (!(await copyText(url))) {
      props.onFailure(
        "Failed to copy webhook URL to the clipboard",
        "The browser refused the copy.",
      );
      return;
    }
    setCopied(true);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => setCopied(false), COPIED_MS);
  };
  const rotate = async (taskId: string) => {
    setConfirming(false);
    setRotating(true);
    const refusal = await dispatch(rotateWebhook, page, taskId);
    setRotating(false);
    if (refusal) props.onFailure("Could not rotate webhook URL", refusal);
  };
  return (
    <Show when={address()} fallback={<p class={DETAIL}>The URL appears after you save.</p>}>
      {(shown) => (
        <div class="space-y-1.5">
          <div class="flex items-center gap-2">
            <Input
              readonly
              aria-label="Webhook URL"
              data-broadcast-field
              dir="ltr"
              value={shown().address}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={!shown().copyable}
              onClick={() => void copy(shown().address)}
            >
              <Copy />
              {copied() ? "Copied" : "Copy"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                rotating() ||
                !sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)
              }
              onClick={() => setConfirming(true)}
            >
              Rotate
            </Button>
          </div>
          <Show when={shown().note}>
            <p class={HINT}>{shown().note}</p>
          </Show>
          <Presence when={confirming()}>
            {() => (
              <AlertDialog onClose={() => setConfirming(false)}>
                <AlertDialogPopup>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Rotate this webhook URL?</AlertDialogTitle>
                    <AlertDialogDescription>The current URL stops working.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                    <Button
                      variant="destructive"
                      onClick={() => {
                        const id = props.task?.id;
                        if (id !== undefined) void rotate(id);
                      }}
                    >
                      Confirm
                    </Button>
                  </AlertDialogFooter>
                </AlertDialogPopup>
              </AlertDialog>
            )}
          </Presence>
        </div>
      )}
    </Show>
  );
}
