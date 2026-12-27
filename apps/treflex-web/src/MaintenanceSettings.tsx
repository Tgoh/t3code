// Follows MaintenanceSettingsPanel in apps/web/src/components/settings/SettingsPanels.tsx, and
// StorageCleanupSections and CleanupSection in StorageSettings.tsx beside it.
import {
  AuthEnvironmentMaintainScope,
  AuthSettingsWriteScope,
  databaseReclaimMinutes,
  type DatabaseStorageStatus,
  sessionGrantsScope,
  shouldRecommendDatabaseCompaction,
  type StorageCleanupReport,
  type StorageCleanupReportEntry,
} from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import {
  useDispatch,
  useEntity,
  useInFlight,
  useProvider,
  useResource,
  useSelect,
} from "treflex-solid";

import { BackgroundActivityRow } from "./BackgroundActivitySettings";
import { copyText } from "./clipboard";
import Environment from "./Environment";
import { ChevronRight } from "./icons";
import { minute } from "./Infrastructure/clock";
import { formatBytes } from "./MachineLoad";
import MaintenancePage, {
  cleanupCounts,
  dismissDatabaseNotice,
  formatGiB,
  hasCleanupRules,
  type IMaintenancePage,
  lastRunText,
  machineName,
  reclaimDatabase,
  runCleanup,
} from "./MaintenancePage";
import { openView } from "./Settings";
import { DELETE_NOW_ID, DIAGNOSTICS_ID, SETTINGS_SECTIONS } from "./settingsPages";
import { Sections, SettingRows, SettingsRowFrame, SettingsSection } from "./SettingsView";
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
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";

const GROUP = "rounded-xl border border-border/60 bg-card/40";
const [UPDATES, BACKGROUND, ARTIFACTS, FEEDBACK] = SETTINGS_SECTIONS.maintenance;

export function MaintenanceSettings(props: { state: IMaintenancePage }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  return (
    <MaintenancePage value={props.state}>
      <Sections sections={[UPDATES]} />
      <SettingsSection title={BACKGROUND.Title}>
        <BackgroundActivityRow />
        <SettingRows rows={BACKGROUND.Rows} />
      </SettingsSection>
      <Sections sections={[ARTIFACTS]} />
      <CleanupSection />
      <DatabaseSection />
      <SettingsSection title={FEEDBACK.Title}>
        <SettingRows rows={FEEDBACK.Rows} />
        <SettingsRowFrame
          settingId={DIAGNOSTICS_ID}
          title="Diagnostics"
          description="Inspect processes, resource use, and logs on this environment."
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void dispatch(openView, environment, { Kind: "settings", Page: "diagnostics" })
              }
            >
              View diagnostics
            </Button>
          }
        />
      </SettingsSection>
    </MaintenancePage>
  );
}

function CleanupSection() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useEntity(useProvider(MaintenancePage));
  const dispatch = useDispatch();
  const now = useSelect(minute, environment);
  const last = useResource(() => page(), "Maintenance/Cleanup");
  const running = useInFlight(runCleanup, () => environmentState());
  const config = () => environmentState().Replica.Config;
  const supported = () => config()?.environment?.capabilities.storageCleanupRun === true;
  const hasRules = () => {
    const settings = config()?.settings;
    return settings !== undefined && hasCleanupRules(settings);
  };
  const allowed = () => sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
  return (
    <Show when={supported()}>
      <SettingsSection title="Cleanup" plain>
        <div class="flex flex-col gap-1">
          <div class={GROUP}>
            <SettingsRowFrame
              settingId={DELETE_NOW_ID}
              title="Delete now"
              description={
                hasRules()
                  ? lastRunText(last.value(), now())
                  : "Turn on a cleanup rule to use this."
              }
              control={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={running() || !hasRules() || !allowed()}
                  onClick={() => void dispatch(runCleanup, environment)}
                >
                  {running() ? "Deleting…" : "Delete now"}
                </Button>
              }
            />
          </div>
          <Show when={last.value()?.Report}>
            {(report) => <LastRun report={report()} machine={machineName(environmentState())} />}
          </Show>
        </div>
      </SettingsSection>
    </Show>
  );
}

// Follows FoldedSettingsSection.tsx.
function LastRun(props: { report: StorageCleanupReport; machine: string }) {
  const [open, setOpen] = createSignal(false);
  return (
    <div class={GROUP}>
      <Collapsible open={open()} onOpenChange={setOpen}>
        <CollapsibleTrigger class="group flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl px-4 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronRight
            aria-hidden="true"
            class="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
          />
          <span class="shrink-0 text-sm font-medium">Last run</span>
          <span class="min-w-10 grow truncate text-xs text-muted-foreground contain-inline-size">
            {cleanupCounts(props.report)}
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div class="border-t border-border/50 *:not-first:border-t *:not-first:border-border/50">
            <For each={props.report.entries}>
              {(entry) => <CleanupResult entry={entry} machine={props.machine} />}
            </For>
            <Show when={props.report.omittedCount > 0}>
              <p class={RESULT_NOTE}>
                {props.machine}: {props.report.omittedCount.toLocaleString()} more{" "}
                {props.report.omittedCount === 1 ? "result" : "results"}.
              </p>
            </Show>
            <Show when={props.report.entries.length === 0 && props.report.omittedCount === 0}>
              <p class={RESULT_NOTE}>{props.machine}: Nothing needed cleanup.</p>
            </Show>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

const RESULT_NOTE = "m-0 px-4 py-2.5 text-xs text-muted-foreground";

function resultName(entry: StorageCleanupReportEntry): string {
  if (entry.kind === "logs") return "Rotated logs";
  if (entry.kind === "browser-artifacts") return "Browser artifacts";
  const folder =
    entry.threadId === null ? entry.path : entry.path?.split(/[\\/]/).findLast(Boolean);
  return folder ?? "Worktrees";
}

function resultSize(entry: StorageCleanupReportEntry): string {
  if (entry.outcome === "failed" || (entry.outcome === "kept" && entry.bytes === null)) return "";
  return [
    entry.kind !== "worktree" && entry.files !== null
      ? `${entry.files.toLocaleString()} ${entry.files === 1 ? "file" : "files"}`
      : null,
    entry.bytes === null ? null : formatBytes(entry.bytes),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function CleanupResult(props: { entry: StorageCleanupReportEntry; machine: string }) {
  return (
    <SettingsRowFrame
      title={<span class="wrap-anywhere select-text">{resultName(props.entry)}</span>}
      description={
        <span class="block space-y-2 wrap-anywhere select-text">
          <span class={props.entry.outcome === "failed" ? "block text-destructive" : "block"}>
            {props.entry.reason}
          </span>
          <span class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-l border-border/60 pl-3">
            <span>Machine</span>
            <span class="text-foreground/80">{props.machine}</span>
            <Show when={props.entry.projectPath}>
              {(path) => (
                <>
                  <span>Project</span>
                  <code class="text-foreground/80">{path()}</code>
                </>
              )}
            </Show>
            <Show when={props.entry.path}>
              {(path) => (
                <>
                  <span>Folder</span>
                  <code class="text-foreground/80">{path()}</code>
                </>
              )}
            </Show>
            <Show when={props.entry.threadTitle}>
              {(title) => (
                <>
                  <span>Thread</span>
                  <span>{title()}</span>
                </>
              )}
            </Show>
          </span>
        </span>
      }
      control={
        <Show when={resultSize(props.entry)}>
          {(size) => <span class="text-xs text-muted-foreground">{size()}</span>}
        </Show>
      }
    />
  );
}

// Follows apps/web/src/components/settings/DatabaseStorageNotice.tsx.
function DatabaseSection() {
  const page = useEntity(useProvider(MaintenancePage));
  const storage = useResource(() => page(), "Maintenance/Database");
  const recommended = () => {
    const status = storage.value();
    return status != null &&
      shouldRecommendDatabaseCompaction(status) &&
      !page().DatabaseNoticeDismissed
      ? status
      : null;
  };
  return <Show when={recommended()}>{(status) => <ReclaimSection status={status()} />}</Show>;
}

function ReclaimSection(props: { status: DatabaseStorageStatus }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(MaintenancePage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const [confirming, setConfirming] = createSignal(false);
  const machine = () => machineName(environmentState());
  const amount = () => formatGiB(props.status.reclaimableBytes);
  const minutes = () => databaseReclaimMinutes(props.status);
  const reclaimable = () =>
    props.status.canReclaim === true &&
    sessionGrantsScope(environmentState().Session, AuthEnvironmentMaintainScope);
  // A failed repair reports back after the restart, which ends the wait.
  const restarting = () => pageState().Reclaiming && props.status.reclaimFailure === undefined;
  const copyCommand = async () => {
    if (!(await copyText(props.status.compactCommand)))
      toastManager.add({
        type: "error",
        title: "Failed to copy command to the clipboard.",
      });
  };
  const dismiss = () => (
    <Button variant="ghost" size="xs" onClick={() => void dispatch(dismissDatabaseNotice, page)}>
      Dismiss
    </Button>
  );
  return (
    <SettingsSection title="Database">
      <SettingsRowFrame
        title="Reclaim freed database space"
        description={
          reclaimable()
            ? "These databases still hold space freed by history cleanup."
            : "These databases still hold space freed by history cleanup. Run the command on each machine to reclaim it. It restarts the background service. Quit the desktop app first if it hosts the environment."
        }
      />
      <Show
        when={reclaimable()}
        fallback={
          <SettingsRowFrame
            title={`${amount()} on ${machine()}`}
            description={<code class="break-all select-text">{props.status.compactCommand}</code>}
            control={
              <>
                <Button variant="outline" size="xs" onClick={() => void copyCommand()}>
                  Copy command
                </Button>
                {dismiss()}
              </>
            }
          />
        }
      >
        <SettingsRowFrame
          title={`${amount()} on ${machine()}`}
          description={
            props.status.reclaimFailure === undefined
              ? `Restarts T3 Code there. It will be offline for about ${minutes()} min.`
              : `The last attempt failed: ${props.status.reclaimFailure}`
          }
          control={
            <>
              <Button
                variant="outline"
                size="xs"
                disabled={restarting()}
                onClick={() => setConfirming(true)}
              >
                {restarting() ? "Restarting…" : "Reclaim"}
              </Button>
              {dismiss()}
            </>
          }
        />
      </Show>
      <Presence when={confirming()}>
        {() => (
          <AlertDialog onClose={() => setConfirming(false)}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Reclaim {amount()} on {machine()}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  T3 Code on {machine()} stops, rebuilds its database, and starts again. It will be
                  offline for about {minutes()} min. Running agents stop when it restarts.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button
                  onClick={() => {
                    setConfirming(false);
                    void dispatch(reclaimDatabase, environment, { ...props.status });
                  }}
                >
                  Restart and reclaim
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        )}
      </Presence>
    </SettingsSection>
  );
}
