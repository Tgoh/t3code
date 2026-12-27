// Follows ScheduledTaskEditorDialog and ScheduledTaskEditorForm in
// apps/web/src/components/settings/ScheduledTasksSettings.tsx.
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import {
  SCHEDULED_TASK_SEND_MODE_COPY,
  SCHEDULED_TASK_SEND_MODES,
} from "@t3tools/client-runtime/scheduled-task-send-mode";
import {
  nextLocalHour,
  scheduleTimeZoneLabel,
} from "@t3tools/client-runtime/scheduled-task-time-zone";
import { DEFAULT_WEBHOOK_PROMPT } from "@t3tools/client-runtime/scheduled-task-webhook";
import { scheduledTaskWorktreeBaseRef } from "@t3tools/client-runtime/scheduled-task-worktree";
import {
  AuthOrchestrationOperateScope,
  type ManagedPolicySummary,
  MAX_WEBHOOK_DELIVERY_AGE_MINUTES,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  type ModelSelection,
  resolveEnvironmentMachineKind,
  resolveReportedProviderEnabled,
  type ScheduledTask,
  type ScheduledTaskSendMode,
  type ServerProvider,
  type ServerSettings,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { resolvePastedPath } from "@t3tools/shared/path";
import type { JSX } from "@solidjs/web";
import { mSource } from "gt-i18n";
import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { Building } from "./icons";
import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IScheduledTaskList } from "./Infrastructure/scheduledTasks";
import type { IBranchRef } from "./Infrastructure/sourceControlEffects";
import { machineName } from "./MaintenancePage";
import { providerOptions } from "./modelOptions";
import {
  changeProject,
  dayLabel,
  EMPTY_TASK_DRAFT,
  type IDraftProblem,
  type IScheduleMode,
  type ITaskDraft,
  type IWorkspaceMode,
  taskDraft,
  taskInput,
  toDateTimeLocal,
  unbindThread,
} from "./scheduledTaskDraft";
import ScheduledTasksPage, { saveTask } from "./ScheduledTasksPage";
import { SecretInput } from "./SecretInput";
import {
  BaseBranchField,
  DestinationField,
  Field,
  HINT,
  WebhookEndpointField,
  WebhookFiltersField,
} from "./TaskEditorFields";
import { TaskModelPicker } from "./TaskModelPicker";
import { MachineIcon } from "./ThreadCard";
import { BranchList, getDefaultBranchList, loadBranches } from "./ThreadDetails";
import { clockNow } from "./timestamps";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { Textarea } from "./ui/Textarea";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

const WEEKDAYS = [
  [1, "Mo"],
  [2, "Tu"],
  [3, "We"],
  [4, "Th"],
  [5, "Fr"],
  [6, "Sa"],
  [0, "Su"],
] as const;

const WORKSPACES: Record<IWorkspaceMode, string> = {
  worktree: "Create a new worktree",
  root: "Use the project checkout",
  existing_worktree: "Use a specific checkout",
};
const WORKSPACE_ORDER = Object.keys(WORKSPACES) as IWorkspaceMode[];

export interface ITaskEditorSeed {
  Task: ScheduledTask | null;
  Template?: Partial<ITaskDraft>;
}

export function TaskEditor(props: {
  seed: ITaskEditorSeed;
  list: IScheduledTaskList | undefined;
  connected: boolean;
  onClose: () => void;
}) {
  const [saving, setSaving] = createSignal(false);
  return (
    <Dialog
      keepsOnOutsidePress
      onClose={() => {
        if (!saving()) props.onClose();
      }}
    >
      <DialogPopup size="xl">
        <TaskEditorForm {...props} saving={saving()} onSaving={setSaving} />
      </DialogPopup>
    </Dialog>
  );
}

function TaskEditorForm(props: {
  seed: ITaskEditorSeed;
  list: IScheduledTaskList | undefined;
  connected: boolean;
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(ScheduledTasksPage);
  const dispatch = useDispatch();
  const task = props.seed.Task;

  const config = () => environmentState().Replica.Config;
  const capabilities = () => config()?.environment?.capabilities;
  const offersOnce = () =>
    capabilities()?.oneTimeSchedules === true || task?.schedule.type === "once";
  const offersThreadModes = () => capabilities()?.scheduledTaskThreadModes === true;
  const offersGateScripts = () => capabilities()?.scheduledTaskGateScripts === true;
  const managedPolicy = () => config()?.managedPolicy as ManagedPolicySummary | undefined;
  const webhookDenial = () => managedCapabilityDenial(managedPolicy(), "webhookTasks");
  const canOperate = () =>
    sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope);

  const allProjects = () => Object.values(environmentState().Replica.Shell.Projects);
  const pinnedFirst = <T extends { pinnedAt?: string | null | undefined }>(projects: T[]) =>
    projects.toSorted(
      (left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null),
    );
  // Holds a typed signing secret, so it's never main state.
  const [draft, setDraft] = createSignal<ITaskDraft>(
    task === null
      ? {
          ...EMPTY_TASK_DRAFT,
          ...props.seed.Template,
          projectId: untrack(
            () =>
              pinnedFirst(allProjects().filter((project) => project.archivedAt == null))[0]?.id ??
              "",
          ),
        }
      : taskDraft(task),
  );
  const patch = (change: Partial<ITaskDraft>) => setDraft((held) => ({ ...held, ...change }));
  const [problems, setProblems] = createSignal<IDraftProblem[]>([]);

  // The chosen project stays listed after it is archived.
  const projects = () =>
    pinnedFirst(
      allProjects().filter(
        (project) =>
          project.archivedAt == null ||
          project.id === draft().projectId ||
          project.id === task?.projectId,
      ),
    );
  const project = () =>
    projects().find((held) => held.id === draft().projectId) ??
    (draft().projectId === "" ? projects()[0] : undefined);
  const sharesTitle = (title: string) =>
    allProjects().filter((held) => held.title === title).length > 1;

  const tasks = () => props.list?.Data?.tasks ?? null;
  const missing = () => task !== null && tasks()?.some((held) => held.id === task.id) === false;
  const liveTask = () => {
    const held = tasks();
    return held === null ? task : (held.find((entry) => entry.id === task?.id) ?? null);
  };
  const isWebhook = () => draft().scheduleMode === "webhook";
  const hasSecret = () => {
    const live = liveTask();
    return live?.schedule.type === "webhook" && live.webhook?.hasSecret === true;
  };

  const bases = useProvider(BranchList, getDefaultBranchList);
  const basesState = useEntity(bases);
  const loadingBases = useInFlight(loadBranches, () => basesState());
  const [pickedBase, setPickedBase] = createSignal<IBranchRef | null>(null);
  const loadBases = (projectId: string, baseRef: string) => {
    const root = allProjects().find((held) => held.id === projectId)?.workspaceRoot;
    if (root === undefined) return;
    const folder = { EnvironmentId: environmentState().EnvironmentId, Cwd: root };
    void dispatch(loadBranches, bases, folder, baseRef.trim());
  };
  onSettled(() => untrack(() => loadBases(project()?.id ?? "", draft().baseRef)));
  const automaticBase = () => draft().workspaceMode === "worktree" && draft().baseRef.trim() === "";
  const baseLoading = () =>
    automaticBase() &&
    project() !== undefined &&
    (loadingBases() || basesState().Branches === null);
  const baseRef = () =>
    scheduledTaskWorktreeBaseRef(
      draft().baseRef,
      (basesState().Branches ?? []).map((ref) => ({ name: ref.Name, isDefault: ref.IsDefault })),
    );
  const listedBase = () =>
    [pickedBase(), ...(basesState().Branches ?? [])].find((ref) => ref?.Name === baseRef()) ?? null;

  const providers = createMemo(() => {
    const held = config();
    if (held === null) return [];
    const settings = held.settings as unknown as ServerSettings;
    const projectId = (project()?.id ?? null) as Parameters<
      typeof resolveReportedProviderEnabled
    >[1];
    return held.providers.map((provider) => ({
      ...provider,
      enabled: resolveReportedProviderEnabled(
        settings,
        projectId,
        provider as unknown as ServerProvider,
      ),
    }));
  });
  const offered = createMemo(() => {
    const held = config();
    return held === null ? [] : providerOptions({ ...held, providers: providers() });
  });
  const selection = createMemo((): ModelSelection | null => {
    const chosen = draft().modelSelection;
    if (
      chosen !== null &&
      providers().some((held) => held.enabled && held.instanceId === chosen.instanceId)
    )
      return chosen;
    const held = config();
    if (held === null) return null;
    return scheduledTaskDefaultModel(
      {
        settings: held.settings as unknown as ServerSettings,
        providers: held.providers as unknown as ServerProvider[],
        managedPolicy: managedPolicy(),
      },
      (project() ?? null) as Parameters<typeof scheduledTaskDefaultModel>[1],
    );
  });
  // Bound runs use the thread's current model, so the locked picker shows that one.
  const shownSelection = () => {
    const { threadId } = draft();
    if (threadId === "") return selection() as IWireModelSelection | null;
    return environmentState().Replica.Shell.Threads[threadId]?.modelSelection ?? null;
  };

  const blocked = () =>
    !canOperate() ||
    props.saving ||
    missing() ||
    !props.connected ||
    tasks() === null ||
    baseLoading();
  let submitted = false;
  const submit = async () => {
    if (submitted || blocked()) return;
    const { Input: input, Problems: found } = taskInput(draft(), {
      Task: task,
      LiveTask: liveTask(),
      ProjectId: project()?.id ?? null,
      Selection: selection(),
      BaseRef: baseRef(),
      OffersOnce: offersOnce(),
      OffersThreadModes: offersThreadModes(),
      OffersGateScripts: offersGateScripts(),
      ManagedPolicy: managedPolicy(),
    });
    setProblems(found ?? []);
    if (input === null) return;
    submitted = true;
    props.onSaving(true);
    const refusal = await dispatch(saveTask, page, input);
    props.onSaving(false);
    if (refusal === null) {
      props.onClose();
      return;
    }
    submitted = false;
    if (refusal !== undefined)
      setProblems([{ Title: "Could not save scheduled task", Description: refusal }]);
  };

  const chooseSchedule = (mode: IScheduleMode) => {
    const held = draft();
    const suggested = mode === "once" && held.runAt === "" ? nextLocalHour(clockNow()) : null;
    patch({
      scheduleMode: mode,
      // Keeps the instant too, so an hour that repeats when clocks go back stays exact.
      ...(suggested === null
        ? {}
        : { runAt: toDateTimeLocal(suggested), savedRunAt: suggested.toISOString() }),
      ...(mode === "webhook" && held.prompt.trim() === ""
        ? { prompt: DEFAULT_WEBHOOK_PROMPT }
        : {}),
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{task === null ? "New task" : "Edit task"}</DialogTitle>
        <DialogDescription>
          Run a prompt automatically on an interval, at a fixed time, once at a set date, or when a
          webhook is called.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {/* Fieldsets default to min-width: min-content, which lets one wide control widen the form past the dialog. */}
        <fieldset disabled={props.saving} class="min-w-0 space-y-5">
          <Show when={!props.connected}>
            <p class={`${ERROR} text-sm`}>Reconnect this environment before saving.</p>
          </Show>
          <Field label="Runs on" for="scheduled-task-environment">
            <Select
              value={environmentState().EnvironmentId}
              disabled={task !== null || props.saving}
              onValueChange={() => {}}
            >
              <SelectTrigger id="scheduled-task-environment" size="sm">
                <SelectValue>
                  <Machine />
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={environmentState().EnvironmentId}>
                  <Machine />
                </SelectItem>
              </SelectPopup>
            </Select>
          </Field>
          <Show when={props.list?.Error}>
            <p class={`${ERROR} text-sm`} role="status">
              {props.list?.Error}
            </p>
          </Show>
          <Show when={missing()}>
            <p class={`${ERROR} text-xs`} role="status">
              This scheduled task no longer exists.
            </p>
          </Show>
          <Field label="Name" for="scheduled-task-title">
            <Input
              id="scheduled-task-title"
              placeholder="e.g. Check for Sentry issues"
              value={draft().title}
              onInput={(event) => patch({ title: event.currentTarget.value })}
            />
          </Field>

          <DestinationField
            projectId={project()?.id ?? ""}
            threadId={draft().threadId}
            threadMode={draft().threadMode}
            // Without thread modes there is no way back to a new thread each run.
            disabled={props.saving || !props.connected || !offersThreadModes()}
            offersModes={offersThreadModes()}
            onThread={(threadId) => patch({ threadId })}
            onMode={(threadMode) =>
              setDraft((held) => ({
                ...(threadMode === "new_thread" ? unbindThread(held) : held),
                threadMode,
              }))
            }
          />

          <Show
            when={
              draft().threadMode === "continue" && capabilities()?.scheduledTaskSendMode === true
            }
          >
            <Field label="Delivery" for="scheduled-task-send-mode">
              <Select
                value={draft().sendMode}
                onValueChange={(mode) => patch({ sendMode: mode as ScheduledTaskSendMode })}
              >
                <SelectTrigger size="sm" id="scheduled-task-send-mode">
                  <SelectValue>
                    {mSource(SCHEDULED_TASK_SEND_MODE_COPY[draft().sendMode].label)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <For each={SCHEDULED_TASK_SEND_MODES}>
                    {(mode) => (
                      <SelectItem value={mode}>
                        {mSource(SCHEDULED_TASK_SEND_MODE_COPY[mode].label)}
                      </SelectItem>
                    )}
                  </For>
                </SelectPopup>
              </Select>
              <p class={HINT}>
                {mSource(SCHEDULED_TASK_SEND_MODE_COPY[draft().sendMode].description)}
              </p>
            </Field>
          </Show>

          <div class="grid gap-3 sm:grid-cols-2">
            <Field label="Project" for="scheduled-task-project">
              <Select
                value={project()?.id ?? null}
                onValueChange={(projectId) => {
                  const next = changeProject(draft(), projectId, task);
                  setDraft(next);
                  loadBases(projectId, next.baseRef);
                }}
              >
                <SelectTrigger size="sm" id="scheduled-task-project">
                  <SelectValue placeholder="Select a project">{project()?.title}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <For each={projects()} keyed={(held) => held.id}>
                    {(held) => (
                      <SelectItem value={held().id}>
                        <span class="block truncate" dir="auto">
                          {held().title}
                        </span>
                        <Show when={sharesTitle(held().title)}>
                          <span
                            dir="ltr"
                            class="block max-w-72 truncate text-xs text-muted-foreground"
                          >
                            {held().workspaceRoot}
                          </span>
                        </Show>
                      </SelectItem>
                    )}
                  </For>
                </SelectPopup>
              </Select>
            </Field>
            <Field label="Workspace" for="scheduled-task-workspace">
              <Select
                value={draft().workspaceMode}
                onValueChange={(mode) => patch({ workspaceMode: mode as IWorkspaceMode })}
              >
                <SelectTrigger size="sm" id="scheduled-task-workspace">
                  <SelectValue>{WORKSPACES[draft().workspaceMode]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <For each={WORKSPACE_ORDER}>
                    {(mode) => <SelectItem value={mode}>{WORKSPACES[mode]}</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
            </Field>
          </div>

          <Show when={draft().workspaceMode === "worktree"}>
            <BaseBranchField
              cwd={project()?.workspaceRoot ?? null}
              value={baseLoading() ? "" : baseRef()}
              listed={listedBase()}
              fromOrigin={draft().startFromOrigin}
              disabled={props.saving || !props.connected}
              onBase={(ref) => {
                setPickedBase({ ...ref });
                patch({ baseRef: ref.Name });
              }}
              onFromOrigin={(startFromOrigin) => patch({ startFromOrigin })}
            />
          </Show>
          <Show when={draft().workspaceMode === "existing_worktree"}>
            <Field label="Checkout path" for="scheduled-task-checkout">
              <Input
                id="scheduled-task-checkout"
                dir="ltr"
                value={draft().existingWorktreePath}
                placeholder="/path/to/checkout"
                onInput={(event) => {
                  const typed = event.currentTarget.value;
                  setDraft((held) => ({
                    ...held,
                    existingWorktreePath: resolvePastedPath(held.existingWorktreePath, typed),
                  }));
                }}
              />
            </Field>
          </Show>

          <Field label="Prompt" for="scheduled-task-prompt">
            <Textarea
              id="scheduled-task-prompt"
              class="max-h-64 overflow-y-auto"
              placeholder="What should the agent do each time this runs?"
              value={draft().prompt}
              onInput={(event) => patch({ prompt: event.currentTarget.value })}
            />
          </Field>

          <Field label="Model">
            <TaskModelPicker
              providers={offered()}
              selection={shownSelection()}
              // The saved selection only seeds new threads; bound runs ignore it.
              disabled={props.saving || !props.connected || draft().threadId !== ""}
              offersOptions={draft().threadId === ""}
              onChange={(next) => patch({ modelSelection: next as unknown as ModelSelection })}
            />
          </Field>

          <div class="space-y-3">
            <Show
              when={
                task?.schedule.type === "interval" &&
                task.schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS
              }
            >
              <p class="text-sm text-muted-foreground" role="status">
                This task uses a legacy interval below one minute. Saving updates it to at least one
                minute.
              </p>
            </Show>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <Label>Schedule</Label>
              <ToggleGroup
                aria-label="Schedule type"
                value={[draft().scheduleMode]}
                onValueChange={([mode]) => {
                  if (mode !== undefined) chooseSchedule(mode as IScheduleMode);
                }}
              >
                <Toggle value="fixed">At a time</Toggle>
                <Show when={offersOnce() || draft().scheduleMode === "once"}>
                  <Toggle value="once">Once</Toggle>
                </Show>
                <Toggle value="interval">Every interval</Toggle>
                <Toggle value="webhook" disabled={webhookDenial() !== undefined && !isWebhook()}>
                  On webhook
                </Toggle>
              </ToggleGroup>
            </div>
            <Show when={webhookDenial()}>
              {(denial) => (
                <p class="flex items-start gap-2 text-muted-foreground text-xs leading-relaxed">
                  <Building aria-hidden="true" class="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {isWebhook()
                      ? `${denial()} Switch this task to a time or an interval, or turn it off, to save it.`
                      : denial()}
                  </span>
                </p>
              )}
            </Show>
            {/* A disabled task still saves, so its fields stay reachable for fixing. */}
            <Show when={isWebhook() && (webhookDenial() === undefined || !draft().enabled)}>
              <WebhookFields
                draft={draft()}
                task={liveTask()}
                hasSecret={hasSecret()}
                onChange={patch}
                onFailure={(title, description) =>
                  setProblems([{ Title: title, Description: description }])
                }
              />
            </Show>
            <Show when={draft().scheduleMode === "once"}>
              <div class="flex items-center gap-2">
                <Label for="scheduled-task-run-at">Run on</Label>
                <Input
                  type="datetime-local"
                  id="scheduled-task-run-at"
                  class="w-56"
                  value={draft().runAt}
                  onInput={(event) => patch({ runAt: event.currentTarget.value })}
                />
              </div>
            </Show>
            <Show when={draft().scheduleMode === "fixed"}>
              <FixedTimeFields
                draft={draft()}
                zone={scheduleTimeZoneLabel(props.list?.Data?.timeZone)}
                onChange={patch}
              />
            </Show>
            <Show when={draft().scheduleMode === "interval"}>
              <div class="flex items-center gap-2">
                <Label for="scheduled-task-interval">Run every</Label>
                <Input
                  type="number"
                  id="scheduled-task-interval"
                  min={1}
                  step="any"
                  class="w-24"
                  value={draft().intervalMinutes}
                  onInput={(event) => patch({ intervalMinutes: event.currentTarget.value })}
                />
                <span class="text-xs text-muted-foreground">
                  {Number(draft().intervalMinutes) === 1 ? "minute" : "minutes"}
                </span>
              </div>
            </Show>
          </div>

          <Show when={offersGateScripts() && !isWebhook()}>
            <div class="space-y-2">
              <Field label="Gate script" hint="optional" for="scheduled-task-gate">
                <Input
                  dir="ltr"
                  id="scheduled-task-gate"
                  placeholder={'test -n "$(git status --porcelain)"'}
                  value={draft().gateScript}
                  onInput={(event) => patch({ gateScript: event.currentTarget.value })}
                />
              </Field>
              <p class={HINT}>
                Runs before each scheduled run. The agent starts only if it exits 0.
              </p>
            </div>
          </Show>

          <SwitchRow
            id="scheduled-task-enabled"
            label="Enabled"
            description="Disabled tasks stay saved but do not run."
            checked={draft().enabled}
            onChange={(enabled) => patch({ enabled })}
          />
        </fieldset>
      </DialogPanel>
      {/* Toasts sit under a modal <dialog>, so its problems show in it. */}
      <Show when={problems().length > 0}>
        <div role="alert" class="space-y-1 px-6 pt-2 text-sm text-destructive">
          <For each={problems()}>
            {(problem) => (
              <p>
                <span class="font-medium">{problem.Title}.</span> {problem.Description}
              </p>
            )}
          </For>
        </div>
      </Show>
      <DialogFooter>
        <DialogClose variant="outline" size="sm" disabled={props.saving}>
          Cancel
        </DialogClose>
        <Button
          size="sm"
          disabled={blocked() || (draft().enabled && isWebhook() && webhookDenial() !== undefined)}
          onClick={() => void submit()}
        >
          {task === null ? "Create task" : "Save task"}
        </Button>
      </DialogFooter>
    </>
  );
}

const ERROR = "text-destructive";

function Machine() {
  const environmentState = useEntity(useProvider(Environment));
  return (
    <span class="flex items-center gap-2 [&_svg]:size-4">
      <MachineIcon kind={resolveEnvironmentMachineKind(environmentState().Replica.Config)} />
      <span dir="auto">{machineName(environmentState())}</span>
    </span>
  );
}

function SwitchRow(props: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <div class="flex items-center justify-between gap-4">
      <div class="min-w-0 space-y-1">
        <Label for={props.id}>{props.label}</Label>
        <p id={`${props.id}-description`} class="text-sm text-muted-foreground">
          {props.description}
        </p>
      </div>
      <Switch
        id={props.id}
        aria-describedby={`${props.id}-description`}
        checked={props.checked}
        onCheckedChange={props.onChange}
      />
    </div>
  );
}

function FixedTimeFields(props: {
  draft: ITaskDraft;
  zone: string | undefined;
  onChange: (change: Partial<ITaskDraft>) => void;
}) {
  return (
    <div class="flex flex-wrap items-center gap-3">
      <div class="flex items-center gap-2">
        <Label for="scheduled-task-time">Run at</Label>
        <Input
          type="time"
          id="scheduled-task-time"
          aria-describedby={props.zone === undefined ? undefined : "scheduled-task-time-zone"}
          class="w-32"
          value={props.draft.timeOfDay}
          onInput={(event) => props.onChange({ timeOfDay: event.currentTarget.value })}
        />
        <Show when={props.zone}>
          <span id="scheduled-task-time-zone" class="text-xs text-muted-foreground">
            {props.zone}
          </span>
        </Show>
        <span class="text-xs text-muted-foreground">on</span>
      </div>
      <ToggleGroup
        multiple
        variant="outline"
        size="sm"
        aria-label="Days to run"
        value={props.draft.weekdays.map(String)}
        onValueChange={(days) => {
          if (days.length > 0) props.onChange({ weekdays: days.map(Number) });
        }}
      >
        <For each={WEEKDAYS}>
          {([day, short]) => (
            <Toggle value={String(day)} aria-label={dayLabel(day)}>
              {short}
            </Toggle>
          )}
        </For>
      </ToggleGroup>
    </div>
  );
}

function WebhookFields(props: {
  draft: ITaskDraft;
  task: ScheduledTask | null;
  hasSecret: boolean;
  onChange: (change: Partial<ITaskDraft>) => void;
  onFailure: (title: string, description: string) => void;
}) {
  return (
    <div class="space-y-4">
      <WebhookEndpointField task={props.task} onFailure={props.onFailure} />
      <p class={HINT}>
        {
          "Each request runs the prompt. Use {{body.path}}, {{headers.name}}, {{query.name}}, {{body}} or {{request}} in the prompt; only what it names reaches the agent."
        }
      </p>
      <Field label="Skip requests older than" hint="minutes, optional" for="scheduled-task-max-age">
        <Input
          id="scheduled-task-max-age"
          type="number"
          min={1}
          max={MAX_WEBHOOK_DELIVERY_AGE_MINUTES}
          placeholder="Run every request"
          value={props.draft.maxDeliveryAgeMinutes}
          onInput={(event) => props.onChange({ maxDeliveryAgeMinutes: event.currentTarget.value })}
        />
      </Field>
      <WebhookFiltersField
        filters={props.draft.filters}
        onChange={(filters) => props.onChange({ filters })}
      />
      <Field
        label="Duplicate request key"
        hint="template, optional"
        for="scheduled-task-replay-key"
      >
        <Input
          id="scheduled-task-replay-key"
          placeholder="{{headers.delivery-id}}"
          value={props.draft.replayKey}
          onInput={(event) => props.onChange({ replayKey: event.currentTarget.value })}
        />
      </Field>
      <p class={HINT}>Requests with the same key run only once within 7 days.</p>
      <Field label="Coalesce key" hint="template, optional" for="scheduled-task-coalesce-key">
        <Input
          id="scheduled-task-coalesce-key"
          placeholder="{{body.id}}"
          value={props.draft.coalesceKey}
          onInput={(event) => props.onChange({ coalesceKey: event.currentTarget.value })}
        />
      </Field>
      <Field label="Coalesce window" hint="seconds, 10–3600" for="scheduled-task-coalesce-window">
        <Input
          id="scheduled-task-coalesce-window"
          type="number"
          min={10}
          max={3600}
          placeholder="120"
          value={props.draft.coalesceWindowSeconds}
          onInput={(event) => props.onChange({ coalesceWindowSeconds: event.currentTarget.value })}
        />
      </Field>
      <p class={HINT}>
        Coalescing runs the latest payload once when the window from the first delivery closes.
        Empty keys run normally.
      </p>
      <SwitchRow
        id="scheduled-task-signature"
        label="Require signature"
        description="Reject requests without a valid HMAC-SHA256 signature of the body."
        checked={props.draft.signatureEnabled}
        onChange={(signatureEnabled) => props.onChange({ signatureEnabled })}
      />
      <Show when={props.draft.signatureEnabled}>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label="Header" for="scheduled-task-signature-header">
            <Input
              id="scheduled-task-signature-header"
              value={props.draft.signatureHeader}
              onInput={(event) => props.onChange({ signatureHeader: event.currentTarget.value })}
            />
          </Field>
          <Field label="Prefix" for="scheduled-task-signature-prefix">
            <Input
              id="scheduled-task-signature-prefix"
              placeholder="None"
              value={props.draft.signaturePrefix}
              onInput={(event) => props.onChange({ signaturePrefix: event.currentTarget.value })}
            />
          </Field>
          <Field label="Encoding" for="scheduled-task-signature-encoding">
            <Select
              value={props.draft.signatureEncoding}
              onValueChange={(encoding) =>
                props.onChange({ signatureEncoding: encoding === "base64" ? "base64" : "hex" })
              }
            >
              <SelectTrigger size="sm" id="scheduled-task-signature-encoding">
                <SelectValue>{props.draft.signatureEncoding}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="hex">hex</SelectItem>
                <SelectItem value="base64">base64</SelectItem>
              </SelectPopup>
            </Select>
          </Field>
          <Field label="Secret" for="scheduled-task-signature-secret">
            <SecretInput
              id="scheduled-task-signature-secret"
              placeholder={props.hasSecret ? "Unchanged" : "Shared secret"}
              value={props.draft.signatureSecret}
              onInput={(event) => props.onChange({ signatureSecret: event.currentTarget.value })}
            />
          </Field>
        </div>
      </Show>
    </div>
  );
}
