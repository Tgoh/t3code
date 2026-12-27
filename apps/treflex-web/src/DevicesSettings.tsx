// Follows DeviceIntegrationSettings in apps/web/src/components/settings/IntegrationsSettings.tsx,
// DeviceSourcesSettings.tsx beside it, and DeviceToolVersions.tsx and DeviceHostUpdates.tsx in
// apps/web/src/components/device.
import type { JSX } from "@solidjs/web";
import {
  AuthSettingsWriteScope,
  type DeviceEasAccount,
  type DevicePlatformAvailability,
  type DeviceSimlockIdentity,
  type EasDeviceHostConfig,
  type ServerSettings,
  sessionGrantsScope,
  type SimlockDeviceHostConfig,
  type SshDeviceHostConfig,
} from "@t3tools/contracts";
import { createSignal, For, Match, Show, Switch as SolidSwitch } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource } from "treflex-solid";

import {
  devicesBusy,
  easLimits,
  hostStatus,
  type ISourceStatus,
  newEasHost,
  newSimlockHost,
  shownToolVersion,
  simlockLimits,
  toolNeedsUpdate,
  withHost,
  withoutHost,
  withSshHost,
} from "./deviceSources";
import { ExpoHostDialog, SimlockHostDialog, SshHostDialog } from "./DeviceHostDialogs";
import DevicesPage, {
  checkDeviceTools,
  checkExpoAccount,
  checkSimlockIdentity,
  configureDevices,
  type IDevicesPage,
  retryDeviceHosts,
  saveDeviceHosts,
  testSavedHost,
  updateDeviceTool,
} from "./DevicesPage";
import Environment from "./Environment";
import { ChevronDown, EllipsisVertical, Plus } from "./icons";
import type { IDeviceState } from "./Infrastructure/devices";
import { randomId } from "./Infrastructure/randomId";
import type { IAnswer } from "./Infrastructure/serverError";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import { machineName } from "./MaintenancePage";
import { AndroidIcon, AppleIcon } from "./platformIcons";
import {
  AGENT_DEVICES_ID,
  DEVICE_SOURCES_ID,
  LOCAL_SIMULATORS_ID,
  USE_DEVICES_ID,
} from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Button, InlineButton } from "./ui/Button";
import { MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";
import { Switch } from "./ui/Switch";
import { toastManager } from "./ui/toastStore";

export function DevicesSettings(props: { state: IDevicesPage }) {
  return (
    <DevicesPage value={props.state}>
      <HubSection />
      <SourcesSection />
    </DevicesPage>
  );
}

function useDevices() {
  const environmentState = useEntity(useProvider(Environment));
  const page = useProvider(DevicesPage);
  const pageState = useEntity(page);
  const live = useResource(() => pageState(), "Devices/State");
  return {
    environmentState,
    page,
    pageState,
    dispatch: useDispatch(),
    state: () => live.value()?.Data ?? null,
    error: () => live.value()?.Error ?? null,
    settings: () =>
      environmentState().Replica.Config?.settings as unknown as ServerSettings | undefined,
    canEdit: () => sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope),
  };
}

const localHost = (state: IDeviceState | null) =>
  state?.hosts.find((host) => host.kind === "local") ?? null;

function HubSection() {
  const { page, pageState, dispatch, state, error, settings, canEdit } = useDevices();
  const locked = () => {
    const held = state();
    return !canEdit() || held === null || devicesBusy(held) || pageState().Pending !== null;
  };
  const pending = (kind: "hub" | "agent") => (
    <Show when={pageState().Pending === kind}>
      <PendingText>
        {state()?.hostStatus === "installing"
          ? "Installing…"
          : state()?.hostStatus === "starting"
            ? "Starting…"
            : "Updating…"}
      </PendingText>
    </Show>
  );
  return (
    <SettingsSection title="Devices">
      <SettingsRowFrame
        settingId={USE_DEVICES_ID}
        title="Use devices"
        description={
          <>
            Open simulators and emulators in stock T3 Code's Device panel, which this client doesn't
            have. Hub: <ToolVersion tool="hub" />
          </>
        }
        control={
          <>
            {pending("hub")}
            <Switch
              checked={settings()?.enableDeviceSupport === true}
              disabled={locked()}
              aria-label="Device hub"
              onCheckedChange={(enabled) => void dispatch(configureDevices, page, "hub", enabled)}
            />
          </>
        }
      />
      <SettingsRowFrame
        settingId={AGENT_DEVICES_ID}
        title="Agents can use devices"
        description={
          <>
            New agent sessions can open and drive these devices. agent-device:{" "}
            <ToolVersion tool="agent" />
          </>
        }
        control={
          <>
            {pending("agent")}
            <Switch
              checked={settings()?.enableAgentDeviceAccess === true}
              disabled={locked() || settings()?.enableDeviceSupport !== true}
              aria-label="Agent device access"
              onCheckedChange={(enabled) => void dispatch(configureDevices, page, "agent", enabled)}
            />
          </>
        }
      />
      <Show when={error()}>
        {(text) => (
          <p role="alert" class="px-4 py-3 text-xs text-destructive">
            {text()}
          </p>
        )}
      </Show>
      <HostUpdate />
    </SettingsSection>
  );
}

function PendingText(props: { children: JSX.Element }) {
  return (
    <span role="status" class="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <Spinner class="size-3" />
      {props.children}
    </span>
  );
}

/** What the machine's own device tools are doing while they install or start, or why they failed. */
function HostUpdate() {
  const { page, dispatch, state } = useDevices();
  const shown = () => {
    const held = state();
    const host = localHost(held);
    if (held === null || host === null || held.hostStatus === "disabled") return null;
    const found = held.hostStatuses[host.id];
    return found !== undefined && ["installing", "starting", "failed"].includes(found.status)
      ? { Host: host, Status: found.status, Detail: found.detail }
      : null;
  };
  return (
    <Show when={shown()}>
      {(held) => (
        <div
          role={held().Status === "failed" ? "alert" : "status"}
          class="flex items-start gap-3 px-4 py-3 text-xs"
        >
          <div class="min-w-0 flex-1">
            <p class="font-medium">{held().Host.label}</p>
            <p class="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
              {held().Detail ??
                (held().Status === "failed"
                  ? "Device support could not start."
                  : held().Status === "installing"
                    ? "Installing device tools…"
                    : "Starting device tools…")}
            </p>
            <Show when={held().Status === "failed"}>
              <p class="mt-1 text-muted-foreground">
                Check the host connection and network access, then retry. Your device settings are
                saved.
              </p>
            </Show>
          </div>
          <Show when={held().Status === "failed" && state()?.supportsHostRetry === true}>
            <Button
              size="compact"
              variant="outline"
              onClick={() => void dispatch(retryDeviceHosts, page, held().Host.id)}
            >
              Retry
            </Button>
          </Show>
        </div>
      )}
    </Show>
  );
}

const TOOL_NAMES = { hub: "Device hub", agent: "Agent device" };

function ToolVersion(props: { tool: "hub" | "agent" }) {
  const { page, pageState, dispatch, state } = useDevices();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);
  const tool = () => localHost(state())?.tools?.[props.tool];
  const version = () => shownToolVersion(tool());
  const text = () =>
    version() !== null
      ? `v${version()}`
      : tool() === undefined
        ? "Version unknown"
        : "Not installed";
  const busy = () => {
    const held = state();
    return held === null || devicesBusy(held) || pageState().Pending !== null;
  };
  const update = async () => {
    setFailure(null);
    setFailure((await dispatch(updateDeviceTool, page, props.tool)) ?? null);
  };
  return (
    <>
      <InlineButton
        tone="muted"
        aria-haspopup="dialog"
        aria-expanded={anchor() === null ? "false" : "true"}
        aria-label={`${TOOL_NAMES[props.tool]}: ${text()}. Show details`}
        onClick={(event) => {
          const button = event.currentTarget;
          setAnchor((held) => (held === null ? button : null));
        }}
      >
        {text()}
      </InlineButton>
      <Presence when={anchor()} keyed>
        {(button) => (
          <PopoverPopup
            anchor={button()}
            align="end"
            width="md"
            label={TOOL_NAMES[props.tool]}
            onClose={() => setAnchor(null)}
          >
            <p class="text-lg leading-none font-semibold">{TOOL_NAMES[props.tool]}</p>
            <Show
              when={tool()}
              fallback={
                <p class="mt-3 text-xs text-muted-foreground">Versions have not been checked.</p>
              }
            >
              {(held) => (
                <dl class="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-xs">
                  <dt class="text-muted-foreground">Running</dt>
                  <dd class="text-right font-mono">{held().runningVersion ?? "Not running"}</dd>
                  <dt class="text-muted-foreground">Required</dt>
                  <dd class="text-right font-mono">{held().requiredVersion}</dd>
                  <dt class="text-muted-foreground">Installed</dt>
                  <dd class="text-right font-mono wrap-anywhere">
                    {held().installedVersions.join(", ") || "None"}
                  </dd>
                </dl>
              )}
            </Show>
            <p class="mt-4 border-t border-border/50 pt-3 text-xs text-muted-foreground">
              Tools update automatically on this host when needed.
            </p>
            <div class="mt-3 flex flex-wrap gap-2 empty:hidden">
              <Show when={state()?.supportsToolUpdate === true && toolNeedsUpdate(tool())}>
                <Button size="sm" disabled={busy()} onClick={() => void update()}>
                  {pageState().Pending === `update-${props.tool}` ? "Updating…" : "Update"}
                </Button>
              </Show>
              <Show when={state()?.supportsToolInspection === true}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy()}
                  onClick={() => void dispatch(checkDeviceTools, page)}
                >
                  {pageState().Pending === "check" ? "Checking…" : "Check versions"}
                </Button>
              </Show>
            </div>
            <Show when={failure()}>
              {(reason) => (
                <p role="alert" class="mt-2 text-xs text-destructive">
                  {reason()}
                </p>
              )}
            </Show>
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}

type IEditing =
  | { Kind: "ssh"; Host: SshDeviceHostConfig; IsNew: boolean }
  | {
      Kind: "eas";
      Host: EasDeviceHostConfig;
      IsNew: boolean;
      Account: Promise<IAnswer<DeviceEasAccount> | undefined>;
    }
  | {
      Kind: "simlock";
      Host: SimlockDeviceHostConfig;
      IsNew: boolean;
      Identity: Promise<IAnswer<DeviceSimlockIdentity> | undefined>;
    };

type IHostList = "deviceHosts" | "easDeviceHosts" | "simlockDeviceHosts";

function SourcesSection() {
  const { environmentState, page, pageState, dispatch, state, settings, canEdit } = useDevices();
  const [editing, setEditing] = createSignal<IEditing | null>(null);
  const [adding, setAdding] = createSignal<HTMLElement | null>(null);
  const toggleAdding = (trigger: HTMLElement) => setAdding(adding() === null ? trigger : null);
  const ssh = () => settings()?.deviceHosts ?? [];
  const eas = () => settings()?.easDeviceHosts ?? [];
  const simlock = () => settings()?.simlockDeviceHosts ?? [];
  const offersEas = () => state()?.supportsEasHosts === true;
  const offersSimlock = () =>
    state()?.supportsSimlockHosts === true && settings()?.simlockDeviceHostsEnabled === true;
  const on = () => settings()?.enableDeviceSupport === true;
  const statusOf = (id: string) => (on() ? hostStatus(state(), id) : null);
  const platformsOf = (id: string) =>
    on() ? (state()?.hosts.find((host) => host.id === id)?.platforms ?? null) : null;

  const save = async (list: IHostList, hosts: readonly unknown[]) => {
    const refusal = await dispatch(saveDeviceHosts, page, {
      [list]: hosts,
    } as unknown as IWireSettingsPatch);
    return refusal === undefined ? "Could not reach the server." : refusal;
  };
  const remove = async (list: IHostList, hosts: readonly unknown[]) => {
    const refusal = await save(list, hosts);
    if (refusal !== null)
      toastManager.add({ type: "error", title: "Device host not removed", description: refusal });
  };
  const editEas = (host: EasDeviceHostConfig, isNew: boolean) =>
    setEditing({
      Kind: "eas",
      Host: host,
      IsNew: isNew,
      Account: dispatch(
        checkExpoAccount,
        page,
        host.accessToken === "" ? { accessToken: "" } : { hostId: host.id },
      ),
    });
  const editSimlock = (host: SimlockDeviceHostConfig, isNew: boolean) =>
    setEditing({
      Kind: "simlock",
      Host: host,
      IsNew: isNew,
      Identity: dispatch(
        checkSimlockIdentity,
        page,
        isNew
          ? {}
          : {
              gatewayUrl: host.gatewayUrl,
              ...(host.agentToken === "" ? {} : { hostId: host.id }),
            },
      ),
    });
  const sshStatus = (host: SshDeviceHostConfig): ISourceStatus | null =>
    on() && pageState().Testing.includes(host.id)
      ? { Tone: "pending", Label: "Testing connection", Detail: null }
      : statusOf(host.id);
  return (
    <div data-setting-id={DEVICE_SOURCES_ID}>
      <SettingsSection
        title="Device sources"
        action={
          <Button
            size="sm"
            variant="outline"
            disabled={!canEdit() || settings() === undefined}
            aria-haspopup="menu"
            aria-expanded={adding() === null ? "false" : "true"}
            onClick={(event) => toggleAdding(event.currentTarget)}
            onKeyDown={(event) => {
              const trigger = event.currentTarget;
              openMenuFromKeys(event, () => toggleAdding(trigger));
            }}
          >
            <Plus class="size-3.5" aria-hidden="true" />
            Add source
            <ChevronDown class="size-3.5" aria-hidden="true" />
          </Button>
        }
      >
        <SourceRow
          settingId={LOCAL_SIMULATORS_ID}
          title="Local simulators"
          description="Simulators and emulators installed on this environment's machine."
          status={statusOf(localHost(state())?.id ?? "")}
          platforms={platformsOf(localHost(state())?.id ?? "")}
          retry={{ Label: "Refresh", Run: () => void dispatch(retryDeviceHosts, page, null) }}
        />
        <For each={ssh()} keyed={(host) => host.id}>
          {(host) => (
            <SourceRow
              title={host().label}
              kind="SSH"
              description={host().target}
              status={sshStatus(host())}
              failedLabel="Can't connect"
              platforms={platformsOf(host().id)}
              retry={
                state()?.supportsHostRetry === true
                  ? {
                      Label: "Retry",
                      Run: () => void dispatch(retryDeviceHosts, page, host().id),
                    }
                  : null
              }
              actions={{
                Disabled: !canEdit(),
                OnEdit: () => setEditing({ Kind: "ssh", Host: host(), IsNew: false }),
                OnRemove: () => void remove("deviceHosts", withoutHost(ssh(), host().id)),
                OnTest: () => void dispatch(testSavedHost, page, host()),
              }}
            />
          )}
        </For>
        <For each={offersEas() ? eas() : []} keyed={(host) => host.id}>
          {(host) => (
            <SourceRow
              title={host().label}
              kind="Expo"
              description={easLimits(host())}
              status={statusOf(host().id)}
              platforms={platformsOf(host().id)}
              actions={{
                Disabled: !canEdit(),
                OnEdit: () => editEas(host(), false),
                OnRemove: () => void remove("easDeviceHosts", withoutHost(eas(), host().id)),
              }}
            />
          )}
        </For>
        <For each={offersSimlock() ? simlock() : []} keyed={(host) => host.id}>
          {(host) => (
            <SourceRow
              title={host().label}
              kind="Simlock"
              description={`${host().gatewayUrl.replace(/^https?:\/\//, "")} · ${simlockLimits(host())}`}
              status={statusOf(host().id)}
              platforms={platformsOf(host().id)}
              actions={{
                Disabled: !canEdit(),
                OnEdit: () => editSimlock(host(), false),
                OnRemove: () =>
                  void remove("simlockDeviceHosts", withoutHost(simlock(), host().id)),
              }}
            />
          )}
        </For>
      </SettingsSection>
      <Presence when={adding()} keyed>
        {(trigger) => (
          <MenuPopup anchor={trigger()} align="end" onClose={() => setAdding(null)}>
            <MenuItem
              onClick={() =>
                setEditing({
                  Kind: "ssh",
                  Host: { kind: "ssh", id: randomId(), label: "", target: "" },
                  IsNew: true,
                })
              }
            >
              Machine over SSH
            </MenuItem>
            <Show when={offersEas()}>
              <MenuItem onClick={() => editEas(newEasHost(randomId()), true)}>
                Expo Simulators
              </MenuItem>
            </Show>
            <Show when={offersSimlock()}>
              <MenuItem onClick={() => editSimlock(newSimlockHost(randomId()), true)}>
                Simlock pool (alpha)
              </MenuItem>
            </Show>
          </MenuPopup>
        )}
      </Presence>
      <Presence when={editing()} keyed>
        {(held) => {
          const shown = held();
          const missing = (hosts: readonly { id: string }[]) =>
            !shown.IsNew && !hosts.some((host) => host.id === shown.Host.id);
          const close = () => setEditing(null);
          switch (shown.Kind) {
            case "ssh":
              return (
                <SshHostDialog
                  host={shown.Host}
                  isNew={shown.IsNew}
                  removed={missing(ssh())}
                  machine={machineName(environmentState())}
                  onSave={(host) => save("deviceHosts", withSshHost(ssh(), host))}
                  onClose={close}
                />
              );
            case "eas":
              return (
                <ExpoHostDialog
                  host={shown.Host}
                  isNew={shown.IsNew}
                  removed={missing(eas())}
                  account={shown.Account}
                  onSave={(host) => save("easDeviceHosts", withHost(eas(), host))}
                  onClose={close}
                />
              );
            case "simlock":
              return (
                <SimlockHostDialog
                  host={shown.Host}
                  isNew={shown.IsNew}
                  removed={missing(simlock())}
                  identity={shown.Identity}
                  onSave={(host) => save("simlockDeviceHosts", withHost(simlock(), host))}
                  onClose={close}
                />
              );
          }
        }}
      </Presence>
    </div>
  );
}

function SourceRow(props: {
  settingId?: string;
  title: string;
  kind?: string;
  description: string;
  status: ISourceStatus | null;
  /** Shown for a failure that came without a reason. */
  failedLabel?: string;
  /** Null until the server has reached the source. */
  platforms: readonly DevicePlatformAvailability[] | null;
  retry?: { Label: string; Run: () => void } | null;
  actions?: { Disabled: boolean; OnEdit: () => void; OnRemove: () => void; OnTest?: () => void };
}) {
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  const [details, setDetails] = createSignal<HTMLElement | null>(null);
  const toggle = (trigger: HTMLElement) => setMenu(menu() === null ? trigger : null);
  const failed = () => props.status?.Tone === "error";
  return (
    <div class="flex items-center gap-3 px-4 py-3" data-setting-id={props.settingId}>
      <div class="min-w-0 flex-1">
        <div class="flex min-w-0 items-center gap-1.5">
          <p class="truncate text-sm font-medium">{props.title}</p>
          <Show when={props.kind}>
            <span class="shrink-0 rounded border border-border px-1 text-3xs tracking-wide text-muted-foreground uppercase">
              {props.kind}
            </span>
          </Show>
        </div>
        <p class="wrap-anywhere text-xs text-muted-foreground">{props.description}</p>
        <Show when={props.status !== null && props.status.Tone !== "pending" && props.status}>
          {(status) => (
            <p
              role="status"
              class={`mt-1 flex flex-wrap items-center gap-1.5 text-xs ${failed() ? "text-destructive" : "text-warning"}`}
            >
              <span class="min-w-0 wrap-anywhere">
                {failed()
                  ? (status().Detail ?? props.failedLabel ?? status().Label)
                  : status().Label}
              </span>
              <Show when={!failed() && status().Detail}>
                <InlineButton
                  aria-haspopup="dialog"
                  aria-expanded={details() === null ? "false" : "true"}
                  onClick={(event) => {
                    const button = event.currentTarget;
                    setDetails((held) => (held === null ? button : null));
                  }}
                >
                  Details
                </InlineButton>
              </Show>
              <Show when={failed() && props.retry}>
                {(retry) => (
                  <InlineButton onClick={() => retry().Run()}>{retry().Label}</InlineButton>
                )}
              </Show>
            </p>
          )}
        </Show>
      </div>
      <SolidSwitch>
        <Match when={props.status?.Tone === "pending" && props.status}>
          {(status) => <PendingText>{status().Label}</PendingText>}
        </Match>
        <Match when={props.platforms}>
          {(platforms) => (
            <div class="flex shrink-0 items-center gap-0.5">
              <For each={platforms()} keyed={(platform) => platform.platform}>
                {(platform) => <PlatformButton source={props.title} platform={platform()} />}
              </For>
            </div>
          )}
        </Match>
      </SolidSwitch>
      <Show when={props.actions}>
        {(actions) => (
          <div class="flex shrink-0 items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={actions().Disabled}
              aria-label={`Edit ${props.title}`}
              onClick={() => actions().OnEdit()}
            >
              Edit
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              disabled={actions().Disabled}
              aria-label={`More for ${props.title}`}
              aria-haspopup="menu"
              aria-expanded={menu() === null ? "false" : "true"}
              onClick={(event) => toggle(event.currentTarget)}
              onKeyDown={(event) => {
                const trigger = event.currentTarget;
                openMenuFromKeys(event, () => toggle(trigger));
              }}
            >
              <EllipsisVertical />
            </Button>
            <Presence when={menu()} keyed>
              {(trigger) => (
                <MenuPopup anchor={trigger()} align="end" onClose={() => setMenu(null)}>
                  <Show when={actions().OnTest}>
                    <MenuItem onClick={() => actions().OnTest?.()}>Test connection</MenuItem>
                  </Show>
                  <MenuItem variant="destructive" onClick={() => actions().OnRemove()}>
                    Remove
                  </MenuItem>
                </MenuPopup>
              )}
            </Presence>
          </div>
        )}
      </Show>
      <Presence when={details()} keyed>
        {(button) => (
          <PopoverPopup
            anchor={button()}
            side="bottom"
            align="start"
            width="lg"
            padding="compact"
            label="Details"
            onClose={() => setDetails(null)}
          >
            <p class="font-mono text-xs whitespace-pre-wrap wrap-anywhere text-muted-foreground">
              {props.status?.Detail}
            </p>
          </PopoverPopup>
        )}
      </Presence>
    </div>
  );
}

function PlatformButton(props: { source: string; platform: DevicePlatformAvailability }) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const name = () => (props.platform.platform === "ios" ? "iOS" : "Android");
  const title = () => `${name()} ${props.platform.available ? "available" : "not available"}`;
  const reason = () =>
    props.platform.available ? null : (props.platform.reason ?? "Not set up on this machine.");
  return (
    <>
      <button
        type="button"
        class={`relative grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-transparent hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset ${props.platform.available ? "text-foreground" : "text-muted-foreground/45"}`}
        aria-label={`${props.source}: ${title()}`}
        aria-haspopup="dialog"
        aria-expanded={anchor() === null ? "false" : "true"}
        data-tip={title()}
        onClick={(event) => {
          const button = event.currentTarget;
          setAnchor((held) => (held === null ? button : null));
        }}
      >
        <Show when={props.platform.platform === "ios"} fallback={<AndroidIcon class="size-3.5" />}>
          <AppleIcon class="size-3.5" />
        </Show>
      </button>
      <Presence when={anchor()} keyed>
        {(button) => (
          <PopoverPopup
            anchor={button()}
            side="top"
            align="end"
            width="sm"
            label={title()}
            onClose={() => setAnchor(null)}
          >
            <p class="text-sm font-medium">{title()}</p>
            <Show when={reason()}>
              {(text) => <p class="mt-1 text-xs text-muted-foreground">{text()}</p>}
            </Show>
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}
