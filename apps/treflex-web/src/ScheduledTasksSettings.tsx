// Follows ScheduledTasksSettings in apps/web/src/components/settings/ScheduledTasksSettings.tsx.
import {
  SCHEDULED_TASK_TEMPLATES,
  type ScheduledTaskTemplate,
} from "@t3tools/client-runtime/scheduled-task-templates";
import {
  AuthOrchestrationOperateScope,
  reportedScheduledRunStatus,
  type ScheduledTask,
  scheduledTaskThreadMode,
  sessionGrantsScope,
} from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { mSource } from "gt-i18n";
import { createSignal, For, Match, Show, Switch as SolidSwitch } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource, useSelect } from "treflex-solid";

import Environment, { openThreadLink } from "./Environment";
import {
  AlarmClock,
  ArrowRight,
  CalendarClock,
  Ellipsis,
  FlaskConical,
  GitBranch,
  Inbox,
  MessageSquare,
  Package,
  Pencil,
  Play,
  Plus,
  Trash2,
} from "./icons";
import { minute } from "./Infrastructure/clock";
import { useLinkedThread } from "./linkedThread";
import { machineName } from "./MaintenancePage";
import { PageEmptyState, PageEmptyTile, PageEmptyTiles } from "./PageEmptyState";
import { scheduledRelativeLabel, scheduleLabel, templateDraft } from "./scheduledTaskDraft";
import ScheduledTasksPage, { changeTask, type IScheduledTasksPage } from "./ScheduledTasksPage";
import { SCHEDULED_TASKS_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { rowConnection } from "./Shell";
import { type ITaskEditorSeed, TaskEditor } from "./TaskEditor";
import { clockNow, type ITimestampFormat } from "./timestamps";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { MenuItem, MenuPopup, MenuSeparator, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Skeleton } from "./ui/Skeleton";
import { Switch } from "./ui/Switch";
import { createDeliveries } from "./WebhookDeliveries";

export function ScheduledTasksSettings(props: { state: IScheduledTasksPage }) {
  return (
    <ScheduledTasksPage value={props.state}>
      <Tasks />
    </ScheduledTasksPage>
  );
}

function Tasks() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(ScheduledTasksPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const tick = useSelect(minute, environment);
  // The tick is rounded down, which would show a new 30-minute task as due in 31.
  const now = () => Math.max(tick(), clockNow());
  const live = useResource(() => pageState(), "ScheduledTasks/List");
  const shell = useResource(() => environmentState().Replica.Shell, "Shell/Stream");
  const [editor, setEditor] = createSignal<ITaskEditorSeed | null>(null);
  const [deleting, setDeleting] = createSignal<{ Id: string; Title: string } | null>(null);
  const deliveries = createDeliveries(now);

  const list = () => live.value();
  const pending = () =>
    environmentState().Replica.Config === null || shell.status().state === "pending";
  const connected = () => !pending() && rowConnection(shell.status()) === "connected";
  const allowed = () =>
    sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope);
  const empty = () => connected() && list()?.Error === null && list()?.Data?.tasks.length === 0;
  const format = (): ITimestampFormat =>
    environmentState().Local.ClientSettings?.timestampFormat ?? "locale";

  return (
    <>
      <SettingsSection
        title="Scheduled tasks"
        action={
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!connected() || !allowed()}
            onClick={() => setEditor({ Task: null })}
          >
            <Plus class="size-3" />
            New task
          </Button>
        }
      >
        <div data-setting-id={SCHEDULED_TASKS_ID} class="divide-y divide-border/50">
          <SolidSwitch fallback={<TaskRowsSkeleton />}>
            <Match when={!pending() && !connected()}>
              <SettingsRowFrame
                title="Environment disconnected"
                description={`Reconnect ${machineName(environmentState())} to view its scheduled tasks.`}
              />
            </Match>
            <Match when={connected() && list()?.Error}>
              {(error) => (
                <SettingsRowFrame title="Could not load scheduled tasks" description={error()} />
              )}
            </Match>
            <Match when={empty()}>
              <PageEmptyState
                class="py-8"
                icon={<CalendarClock />}
                title="No scheduled tasks yet"
                description="A task runs a prompt on a schedule, in a project checkout or a new worktree, and shows up in the sidebar as a thread when it runs."
              />
            </Match>
            <Match when={connected() && list()?.Data}>
              {(data) => (
                <For each={data().tasks} keyed={(task) => task.id}>
                  {(task) => (
                    <TaskRow
                      task={task()}
                      timeZone={data().timeZone}
                      now={now()}
                      format={format()}
                      disabled={!allowed() || pageState().Changing.includes(task().id)}
                      onEdit={() => setEditor({ Task: task() })}
                      onDeliveries={() => deliveries.open(task())}
                      onDelete={() => setDeleting({ Id: task().id, Title: task().title })}
                    />
                  )}
                </For>
              )}
            </Match>
          </SolidSwitch>
        </div>
      </SettingsSection>
      <Show when={empty() && allowed()}>
        <Templates onUse={(Template) => setEditor({ Task: null, Template })} />
      </Show>
      <Show when={empty()}>
        <RunTiles />
      </Show>
      <Presence when={editor()} keyed>
        {(seed) => (
          <TaskEditor
            seed={seed()}
            list={list()}
            connected={connected()}
            onClose={() => setEditor(null)}
          />
        )}
      </Presence>
      <deliveries.Dialog />
      <Presence when={deleting()}>
        {(task) => (
          <AlertDialog onClose={() => setDeleting(null)}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete "{task().Title}"?</AlertDialogTitle>
                <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button
                  variant="destructive"
                  onClick={() => {
                    void dispatch(changeTask, page, task().Id, "delete");
                    setDeleting(null);
                  }}
                >
                  Confirm
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        )}
      </Presence>
    </>
  );
}

const RUN_STATUS = {
  queued: ["Queued", "outline"],
  running: ["Running", "info"],
  succeeded: ["Succeeded", "success"],
  failed: ["Failed", "error"],
} as const;

function TaskRow(props: {
  task: ScheduledTask;
  timeZone: string | undefined;
  now: number;
  format: ITimestampFormat;
  disabled: boolean;
  onEdit: () => void;
  onDeliveries: () => void;
  onDelete: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const page = useProvider(ScheduledTasksPage);
  const dispatch = useDispatch();
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  const isWebhook = () => props.task.schedule.type === "webhook";
  const status = () => {
    const reported = reportedScheduledRunStatus(props.task);
    return reported === "never" ? null : RUN_STATUS[reported];
  };
  const next = () => {
    const { blockedByPolicy, enabled, nextRunAt } = props.task;
    if (blockedByPolicy !== undefined) return blockedByPolicy;
    if (!enabled) return "Paused";
    if (isWebhook()) return "Listening";
    return nextRunAt === null
      ? "Not scheduled"
      : `Next run ${scheduledRelativeLabel(nextRunAt, props.now)}`;
  };
  const boundThread = () =>
    scheduledTaskThreadMode(props.task) === "new_thread" ? null : props.task.threadId;
  const creator = () => {
    const from = props.task.createdFrom;
    return from && from.threadId !== props.task.threadId ? from : null;
  };
  const change = (to: "enable" | "disable" | "run") =>
    void dispatch(changeTask, page, props.task.id, to);
  return (
    <SettingsRowFrame
      title={<span dir="auto">{props.task.title}</span>}
      description={
        <>
          <span dir="auto" class="line-clamp-2">
            {props.task.prompt}
          </span>
          <span class="mt-1.5 flex flex-wrap items-center gap-2">
            <span>
              {scheduleLabel(
                props.task.schedule,
                props.format,
                props.timeZone,
                props.task.nextRunAt,
              )}{" "}
              · {next()}
            </span>
            <Show when={status()}>
              {(shown) => <Badge variant={shown()[1]}>{shown()[0]}</Badge>}
            </Show>
            <Show when={boundThread()} keyed>
              {(threadId) => <ThreadLink threadId={threadId} />}
            </Show>
            <Show when={creator()}>
              {(from) => (
                <span class="inline-flex min-w-0 items-center gap-1">
                  Scheduled by{" "}
                  <Show
                    when={
                      from().environmentId === undefined ||
                      from().environmentId === environmentState().EnvironmentId
                    }
                    fallback={
                      <span class="max-w-64 truncate" dir="auto">
                        {from().title?.trim() || "a thread on another machine"}
                      </span>
                    }
                  >
                    <Show when={from().threadId} keyed>
                      {(threadId) => <ThreadLink threadId={threadId} title={from().title} />}
                    </Show>
                  </Show>
                </span>
              )}
            </Show>
            <Show when={props.task.lastRunError}>
              <span class="wrap-anywhere text-destructive">{props.task.lastRunError}</span>
            </Show>
          </span>
        </>
      }
      control={
        <>
          <Switch
            checked={props.task.enabled}
            disabled={props.disabled}
            aria-label={`Enable ${props.task.title}`}
            onCheckedChange={(enabled) => change(enabled ? "enable" : "disable")}
          />
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={props.disabled}
            aria-label={`Actions for ${props.task.title}`}
            aria-haspopup="menu"
            aria-expanded="false"
            onClick={(event) => setMenu(menu() === null ? event.currentTarget : null)}
            onKeyDown={(event) => {
              const trigger = event.currentTarget;
              openMenuFromKeys(event, () => setMenu(trigger));
            }}
          >
            <Ellipsis class="size-4" />
          </Button>
          <Presence when={menu()} keyed>
            {(trigger) => (
              <MenuPopup anchor={trigger()} align="end" onClose={() => setMenu(null)}>
                <MenuItem onClick={props.onEdit}>
                  <Pencil />
                  Edit
                </MenuItem>
                <Show
                  when={isWebhook()}
                  fallback={
                    <MenuItem onClick={() => change("run")}>
                      <Play />
                      Run now
                    </MenuItem>
                  }
                >
                  <MenuItem onClick={props.onDeliveries}>
                    <Inbox />
                    Deliveries
                  </MenuItem>
                </Show>
                <MenuSeparator />
                <MenuItem onClick={props.onDelete}>
                  <Trash2 />
                  Delete
                </MenuItem>
              </MenuPopup>
            )}
          </Presence>
        </>
      }
    />
  );
}

/** The thread id is read once, so key it on that. */
function ThreadLink(props: { threadId: string; title?: string | null | undefined }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const linked = useLinkedThread([props.threadId]);
  return (
    <button
      type="button"
      dir="auto"
      class="max-w-64 cursor-pointer truncate border-0 bg-transparent p-0 text-inherit underline underline-offset-2 hover:text-foreground"
      onClick={() => void dispatch(openThreadLink, environment, props.threadId)}
    >
      {linked.known()?.Title.trim() || props.title?.trim() || "Open thread"}
    </button>
  );
}

const TEMPLATE_ICONS: Record<ScheduledTaskTemplate["id"], () => JSX.Element> = {
  "dependency-check": () => <Package />,
  "triage-issues": () => <Inbox />,
  "flaky-tests": () => <FlaskConical />,
};

function Templates(props: { onUse: (template: ReturnType<typeof templateDraft>) => void }) {
  return (
    <PageEmptyTiles title="Start from an example">
      <For each={SCHEDULED_TASK_TEMPLATES}>
        {(template) => (
          <PageEmptyTile
            icon={TEMPLATE_ICONS[template.id]()}
            title={mSource(template.title)}
            description={mSource(template.description)}
            aside={<Badge variant="secondary">{mSource(template.badge)}</Badge>}
            action={
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  props.onUse(
                    templateDraft(template, mSource(template.title), mSource(template.description)),
                  )
                }
              >
                Use template
                <ArrowRight />
              </Button>
            }
          />
        )}
      </For>
    </PageEmptyTiles>
  );
}

function RunTiles() {
  return (
    <PageEmptyTiles title="How a run works">
      <PageEmptyTile
        icon={<AlarmClock />}
        title="On schedule"
        description="The task starts at its time as long as the environment is running."
      />
      <PageEmptyTile
        icon={<GitBranch />}
        title="In its workspace"
        description="A project checkout or a fresh worktree, with the model you chose."
      />
      <PageEmptyTile
        icon={<MessageSquare />}
        title="As a thread"
        description="It lands in the sidebar as a thread, like any other run."
      />
    </PageEmptyTiles>
  );
}

function TaskRowsSkeleton() {
  return (
    <div role="status" aria-label="Loading scheduled tasks…" class="divide-y divide-border/50">
      <For each={[0, 1]}>
        {() => (
          <div aria-hidden="true" class="flex items-center justify-between gap-3 px-4 py-3">
            <div class="min-w-0 flex-1 space-y-2">
              <Skeleton shape="pill" class="h-4 w-40" />
              <Skeleton shape="pill" class="h-3 w-full max-w-sm" />
              <Skeleton shape="pill" class="h-3 w-48" />
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <Skeleton shape="pill" class="h-5 w-9" />
              <Skeleton class="size-7" />
            </div>
          </div>
        )}
      </For>
    </div>
  );
}
