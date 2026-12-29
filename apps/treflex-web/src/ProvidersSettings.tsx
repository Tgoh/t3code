// Follows EnvironmentProviderSettings in apps/web/src/components/settings/ProviderSettingsPanel.tsx.
import { providerInstanceInitials } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type ManagedPolicySummary,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { createMemo, createSignal, For, lazy, Loading, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { canAddProviders } from "./addProvider";
import {
  backgroundActivity,
  presetInterval,
  resetActivityInterval,
  setActivityInterval,
} from "./backgroundActivity";
import { IntervalField } from "./BackgroundActivitySettings";
import { hasProviderIcon, ProviderIcon } from "./brand";
import Environment from "./Environment";
import { offersGenerators } from "./generatorConfig";
import { Info, Plus } from "./icons";
import { minute } from "./Infrastructure/clock";
import type { IWireServerConfig, IWireSettingsPatch } from "./Infrastructure/settings";
import { useInstanceEdits } from "./instanceEdits";
import type { IInstanceBadge } from "./modelOptions";
import { registryIconUrl } from "./pickerProviders";
import { ProviderEditor, StatusDot } from "./ProviderEditor";
import {
  disablingPatch,
  driverDenial,
  instanceLocks,
  type IProviderRow,
  providerRows,
} from "./providerSettings";
import { latestCheckedAt, providerVersionLabel } from "./providerUpdates";
import { ProviderAdvisoryMark, UpdateAllProvidersButton } from "./ProviderUpdateViews";
import { checkProviders, saveServerSettings } from "./Settings";
import { PROVIDER_HEALTH_ID, SETTINGS_SECTIONS } from "./settingsPages";
import { ResetButton, SettingRows, SettingsRowFrame, SettingsSection } from "./SettingsView";
import { TextGeneratorSettings } from "./TextGeneratorSettings";
import { clockNow, relativeTimeAgo } from "./timestamps";
import { Button } from "./ui/Button";
import { Caught } from "./ui/Caught";
import { keepFocus } from "./ui/keepFocus";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Switch } from "./ui/Switch";
import { UsageProviderSettings } from "./UsageProviderSettings";

const AddProviderDialog = lazy(() => import("./AddProviderDialog"));

const VERSION = "shrink-0 font-mono text-[0.6875rem] font-normal text-muted-foreground";

export default function ProvidersSettings() {
  const environmentState = useEntity(useProvider(Environment));
  const canManageSources = () =>
    sessionGrantsScope(environmentState().Session, AuthProvidersManageScope) &&
    sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
  return (
    <Show
      when={environmentState().Replica.Config}
      fallback={<p class="m-0 px-4 text-[0.8125rem] text-muted-foreground">Loading providers…</p>}
    >
      {(config) => (
        <>
          <Providers config={config()} />
          <UsageProviderSettings config={config()} canManage={canManageSources()} />
          <Show when={offersGenerators(config())}>
            <TextGeneratorSettings config={config()} canManage={canManageSources()} />
          </Show>
          <SettingsSection title="Advanced">
            <SettingRows rows={ADVANCED.slice(0, 1)} />
            <ProviderHealthRow config={config()} />
            <SettingRows rows={ADVANCED.slice(1)} />
          </SettingsSection>
        </>
      )}
    </Show>
  );
}

const ADVANCED = SETTINGS_SECTIONS.providers.flatMap((section) => section.Rows);

function InstanceIcon(props: { row: IProviderRow; config: IWireServerConfig }) {
  const initials = () => providerInstanceInitials(props.row.Name);
  const badge = (): IInstanceBadge | undefined =>
    props.row.Accent === undefined
      ? undefined
      : { Name: props.row.Name, Initials: initials(), Accent: props.row.Accent };
  return (
    <Show
      when={hasProviderIcon(props.row.Driver)}
      fallback={
        <span
          aria-hidden="true"
          class="inline-flex size-4 flex-none items-center justify-center rounded-sm bg-muted text-3xs font-semibold text-muted-foreground"
        >
          {initials()}
        </span>
      }
    >
      <ProviderIcon
        driver={props.row.Driver}
        registryIcon={registryIconUrl(props.config, props.row.InstanceId)}
        size={16}
        badge={badge()}
      />
    </Show>
  );
}

function Providers(props: { config: IWireServerConfig }) {
  const environmentState = useEntity(useProvider(Environment));
  const { edit, remove } = useInstanceEdits();
  const rows = createMemo(() => providerRows(props.config));
  const [selected, setSelected] = createSignal<string | null>(null);
  const [adding, setAdding] = createSignal(false);
  const current = () => rows().find((row) => row.InstanceId === selected()) ?? rows()[0];
  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  const canManage = () => grants(AuthProvidersManageScope);
  const canPrefer = () => grants(AuthSettingsWriteScope);
  const policy = () => props.config.managedPolicy as ManagedPolicySummary | undefined;
  const canAdd = () => canManage() && canAddProviders(policy());
  return (
    <SettingsSection
      title="Providers"
      plain
      titleAction={
        <Show when={canAdd()}>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="Add provider"
            data-tip="Add provider"
            onClick={() => setAdding(true)}
          >
            <Plus />
          </Button>
        </Show>
      }
      action={
        <div class="-me-2 flex min-w-0 items-center gap-2">
          <Show when={canManage()}>
            <UpdateAllProvidersButton />
          </Show>
          <RefreshProvidersButton
            config={props.config}
            allowed={grants(AuthOrchestrationReadScope)}
          />
        </div>
      }
    >
      <Show when={!canManage()}>
        <div class="mb-4 rounded-xl border border-border/60 bg-card/40">
          <SettingsRowFrame
            title="Limited permissions"
            description={`This session can view ${environmentState().Label || "this environment"}'s providers but can't change their settings.`}
          />
        </div>
      </Show>
      <div
        ref={keepFocus((page) => page.querySelector<HTMLElement>('ul button[aria-pressed="true"]'))}
        class="grid grid-cols-[17rem_minmax(0,1fr)] items-start gap-4 max-md:grid-cols-[minmax(0,1fr)]"
      >
        <ul class="m-0 list-none rounded-xl border border-border/60 p-1">
          <For each={rows()} keyed={(row) => row.InstanceId}>
            {(row) => (
              <InstanceItem
                row={row()}
                config={props.config}
                selected={current()?.InstanceId === row().InstanceId}
                canManage={canManage()}
                denial={driverDenial(policy(), row().Driver)}
                onSelect={() => setSelected(row().InstanceId)}
                onEnable={(enabled) =>
                  void edit(
                    row(),
                    (instance) => ({ ...instance, enabled }),
                    enabled || !canPrefer()
                      ? {}
                      : disablingPatch(props.config.settings, row().InstanceId),
                  )
                }
              />
            )}
          </For>
          <Show when={canAdd()}>
            <li>
              <button
                type="button"
                class="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent p-2 text-left text-[0.875rem] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => setAdding(true)}
              >
                <Plus class="size-4 shrink-0" aria-hidden="true" />
                Add provider
              </button>
            </li>
          </Show>
        </ul>
        <Show when={current()?.InstanceId} keyed>
          {(_instanceId) => (
            <ProviderEditor
              row={current()!}
              config={props.config}
              locks={instanceLocks(policy(), current()!.Driver)}
              icon={<InstanceIcon row={current()!} config={props.config} />}
              canManage={canManage()}
              canPrefer={canPrefer()}
              onEdit={edit}
              onRemove={(removal) => remove(current()!.InstanceId, removal)}
            />
          )}
        </Show>
      </div>
      <Presence when={adding()}>
        {() => (
          <Caught
            fallback={
              <p role="alert" class="mx-0 mt-3 mb-0 px-4 text-[0.8125rem] text-destructive">
                Couldn't load the Add provider dialog. Reload to try again.
              </p>
            }
          >
            <Loading fallback={null}>
              <AddProviderDialog
                config={props.config}
                environmentLabel={environmentState().Label || "this environment"}
                onAdded={setSelected}
                onClose={() => setAdding(false)}
              />
            </Loading>
          </Caught>
        )}
      </Presence>
    </SettingsSection>
  );
}

function InstanceItem(props: {
  row: IProviderRow;
  config: IWireServerConfig;
  selected: boolean;
  canManage: boolean;
  /** Why the organization won't let it be turned on. */
  denial: string | null;
  onSelect: () => void;
  onEnable: (enabled: boolean) => void;
}) {
  const row = () => props.row;
  const live = () =>
    props.config.providers.find((provider) => provider.instanceId === row().InstanceId);
  const attention = () => row().Status === "warning" || row().Status === "error";
  const denied = () => (row().Enabled ? null : props.denial);
  return (
    <li
      class="group/provider flex items-center gap-2 rounded-lg pr-2 data-active:bg-accent"
      data-active={props.selected || undefined}
    >
      <button
        type="button"
        aria-label={`Select ${row().Name}`}
        aria-pressed={props.selected ? "true" : "false"}
        class={`flex min-w-0 flex-1 cursor-pointer items-start gap-2 border-0 bg-transparent p-2 text-left text-[0.875rem] transition-opacity [&>:first-child]:mt-0.5 ${row().Enabled || props.selected ? "" : "opacity-60 group-hover/provider:opacity-100 focus-visible:opacity-100"}`}
        onClick={() => props.onSelect()}
      >
        <InstanceIcon row={row()} config={props.config} />
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex min-w-0 items-baseline gap-1.5">
            <span class="truncate">{row().Name}</span>
            <Show when={providerVersionLabel(row().Version)}>
              {(version) => <code class={VERSION}>{version()}</code>}
            </Show>
            <Show when={live()}>
              {(provider) => <ProviderAdvisoryMark provider={provider()} />}
            </Show>
          </span>
          <span
            class="flex items-start gap-1.5 text-[0.75rem] leading-[1.35] text-muted-foreground"
            data-tip={row().Diagnostic ?? undefined}
          >
            <StatusDot row={row()} />
            <span class="line-clamp-2 wrap-anywhere" aria-live="polite">
              {row().Headline}
              {attention() && row().Detail !== null ? ` · ${row().Detail}` : ""}
            </span>
          </span>
        </span>
      </button>
      <span class="inline-flex" data-tip={denied() ?? undefined}>
        <Switch
          checked={row().Enabled}
          disabled={!props.canManage || row().Driver === "grok" || denied() !== null}
          aria-label={`Enable ${row().Name}`}
          onCheckedChange={(enabled) => props.onEnable(enabled)}
        />
      </span>
    </li>
  );
}

// Follows ProviderLastChecked and providerManualRefreshStampAtom in ProviderSettingsPanel.tsx.
function RefreshProvidersButton(props: { config: IWireServerConfig; allowed: boolean }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const now = useSelect(minute, environment);
  const checking = useInFlight(checkProviders, () => environmentState());
  // A check that finds nothing new leaves the server's own stamp as it was.
  const [refreshed, setRefreshed] = createSignal<{ At: string; Server: string | undefined } | null>(
    null,
  );
  const checkedAt = () => {
    const server = latestCheckedAt(props.config.providers);
    const manual = refreshed();
    return manual !== null && manual.Server === server ? manual.At : server;
  };
  const label = () => {
    if (checking()) return "Refreshing providers";
    const at = checkedAt();
    return at === undefined ? "Refresh" : `Checked ${relativeTimeAgo(at, now())}`;
  };
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      disabled={checking() || !props.allowed}
      aria-busy={checking() ? "true" : "false"}
      aria-label={`Refresh provider status. ${label()}`}
      data-tip="Refresh provider status"
      onClick={() =>
        void dispatch(checkProviders, environment).then((checked) => {
          if (checked !== true) return;
          setRefreshed({
            At: new Date(clockNow()).toISOString(),
            Server: latestCheckedAt(props.config.providers),
          });
        })
      }
    >
      <RefreshIcon refreshing={checking()} />
      <span class="min-w-0 truncate max-sm:hidden">{label()}</span>
    </Button>
  );
}

const HEALTH_INTERVAL = {
  Label: "Provider health check interval",
  Inner: "provider health check interval",
  Min: 0,
  Step: 30,
};

function ProviderHealthRow(props: { config: IWireServerConfig }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const canWrite = () => sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
  const settings = () => props.config.settings;
  const seconds = createMemo(
    () => backgroundActivity(settings()).Seconds.providerHealthRefreshInterval,
  );
  const preset = createMemo(() => presetInterval(settings(), "providerHealthRefreshInterval"));
  const save = async (patch: IWireSettingsPatch) =>
    (await dispatch(saveServerSettings, environment, patch)) === true;
  return (
    <SettingsRowFrame
      settingId={PROVIDER_HEALTH_ID}
      title={
        <>
          Health check interval
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label="Provider health check policy details"
            data-tip="This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in Maintenance settings."
          >
            <Info class="size-3.5" />
          </Button>
          <Show when={canWrite() && seconds() !== preset()}>
            <ResetButton
              label="provider health check interval"
              onClick={() =>
                void save(resetActivityInterval(settings(), "providerHealthRefreshInterval"))
              }
            />
          </Show>
        </>
      }
      description="Refresh provider status, versions, and models in the background. Set to 0 to disable."
      control={
        <div
          inert={!canWrite()}
          class={`flex shrink-0 items-center gap-2 ${canWrite() ? "" : "opacity-50 select-none"}`}
        >
          <IntervalField
            row={HEALTH_INTERVAL}
            value={seconds()}
            onSave={(value) =>
              save(setActivityInterval(settings(), "providerHealthRefreshInterval", value))
            }
          />
          <span class="text-xs text-muted-foreground">
            {seconds() === 1 ? "second" : "seconds"}
          </span>
        </div>
      }
    />
  );
}
