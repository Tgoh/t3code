// Follows the access view of apps/web/src/components/settings/ConnectionsSettings.tsx, and
// ConfiguredCloudLinkRow and LocalEnvironmentMcpUrlRow in SavedEnvironmentRows.tsx and
// SessionPermissions.tsx beside it.
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import {
  allowsPreviewTunnel,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthRelayReadScope,
  AuthRelayWriteScope,
  connectReachabilityHelpUrl,
  type EnvironmentCloudLinkStateResult,
  formatConnectReachable,
  isManagedSettingPath,
  type ManagedPolicySummary,
  resolveEnvironmentMachineKind,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { AUTH_SCOPE_OPTIONS } from "@t3tools/shared/authScopeOptions";
import { mSource } from "gt-i18n";
import { createSignal, For, Match, Show, Switch as SolidSwitch } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource } from "treflex-solid";

import AccessPage, { type IAccessPage } from "./AccessPage";
import { isServerNetworkAccessible, isTunnelActive, localMcpUrl, tunnelMcpUrl } from "./accessRows";
import { AuthorizedClients } from "./AuthorizedClients";
import { copyText } from "./clipboard";
import Environment from "./Environment";
import { ChevronRight } from "./icons";
import { machineName } from "./MaintenancePage";
import { saveServerSettings } from "./Settings";
import { MCP_URL_ID, NETWORK_ACCESS_ID, PREVIEW_TUNNEL_ID, T3_CONNECT_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { MachineIcon } from "./ThreadCard";
import { Button } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Switch } from "./ui/Switch";
import { toastManager } from "./ui/toastStore";

export function AccessSettings(props: { state: IAccessPage }) {
  return (
    <AccessPage value={props.state}>
      <MachineSection />
      <AuthorizedClients />
    </AccessPage>
  );
}

function useAccessState() {
  const environmentState = useEntity(useProvider(Environment));
  const pageState = useEntity(useProvider(AccessPage));
  const config = () => environmentState().Replica.Config;
  return {
    environmentState,
    config,
    policy: () => config()?.managedPolicy as ManagedPolicySummary | undefined,
    grants: (scope: Parameters<typeof sessionGrantsScope>[1]) =>
      sessionGrantsScope(environmentState().Session, scope),
    connect: useResource(() => pageState(), "Access/Connect"),
  };
}

function MachineSection() {
  const { environmentState, config, policy, grants, connect } = useAccessState();
  return (
    <SettingsSection
      title={machineName(environmentState())}
      icon={
        <span class="contents [&>svg]:size-4" aria-hidden="true">
          <MachineIcon kind={resolveEnvironmentMachineKind(config())} />
        </span>
      }
    >
      <Show when={policy()}>
        {(held) => (
          <p class="px-4 py-2 text-xs text-muted-foreground">
            This environment is managed by {held().organization}.
            <Show when={held().supportUrl}>
              {(url) => (
                <>
                  {" "}
                  <a
                    href={url()}
                    target="_blank"
                    rel="noreferrer"
                    class="text-foreground underline underline-offset-2"
                  >
                    Get help
                  </a>
                </>
              )}
            </Show>
          </p>
        )}
      </Show>
      <Show when={grants(AuthEnvironmentMaintainScope)}>
        <SettingsRowFrame
          title="Version"
          description={
            <Show when={config()} fallback="Loading…">
              {(held) => (
                <>
                  {held().environment.serverVersion} ·{" "}
                  <span data-broadcast-private>{location.origin}</span>
                </>
              )}
            </Show>
          }
        />
        <NetworkAccessRow />
      </Show>
      <SolidSwitch>
        <Match when={grants(AuthRelayReadScope)}>
          <ConnectRows
            link={connect.value()?.Data ?? null}
            error={connect.value()?.Error ?? null}
          />
        </Match>
        <Match when={grants(AuthRelayWriteScope)}>
          <SettingsRowFrame
            settingId={T3_CONNECT_ID}
            title="T3 Connect"
            description="To see these settings, pair this connection with both View relay and Manage relay permissions."
          />
        </Match>
      </SolidSwitch>
      <McpUrlRow link={connect.value()?.Data ?? null} />
      <PreviewTunnelRow />
      <Permissions />
    </SettingsSection>
  );
}

function NetworkAccessRow() {
  const { config } = useAccessState();
  const policy = () => config()?.auth.policy ?? null;
  const accessible = () =>
    isServerNetworkAccessible(policy(), config()?.directEndpoints?.length ?? 0);
  return (
    <SettingsRowFrame
      settingId={NETWORK_ACCESS_ID}
      title="Network access"
      description={
        accessible()
          ? "Remote access is already configured. Change network exposure where the server starts."
          : policy() === "loopback-browser"
            ? "Only this machine can connect. Restart with a non-loopback host for remote pairing."
            : "Network exposure information is unavailable."
      }
      control={
        <Show when={policy() === "remote-reachable" || policy() === "loopback-browser"}>
          <span
            class="inline-flex"
            data-tip="Network exposure changes restart the backend and must be controlled where the server process is launched."
          >
            <Switch
              checked={accessible()}
              disabled
              aria-label="Enable network access"
              onCheckedChange={() => {}}
            />
          </span>
        </Show>
      }
    />
  );
}

const ELSEWHERE = "Needs a T3 Connect sign-in, which this client doesn't have.";
const WHERE =
  "Change it in stock T3 Code, under Settings → Sharing & access, which has the T3 Connect sign-in.";

function connectDescription(link: EnvironmentCloudLinkStateResult): string {
  if (link.linkRevoked === true)
    return `This environment was removed from T3 Connect. Run t3 connect link on the host to link it again.`;
  if (isTunnelActive(link)) {
    if (link.reachability?.status === "unreachable")
      return `T3 Connect is on, but other devices cannot reach this environment. ${WHERE}`;
    if (link.reachability?.status === "reachable")
      return `This environment is available to your other devices through T3 Connect. ${WHERE}`;
    return `T3 Connect is on. Reachability has not been checked yet. ${WHERE}`;
  }
  if (link.linked)
    return `This environment is linked only to publish agent activity, so other devices cannot connect. ${WHERE}`;
  return "Off. To make this environment available to your other devices, sign in and turn it on in stock T3 Code, under Settings → Sharing & access, or run t3 connect link on the host and restart T3 Code there.";
}

/** T3 Connect as the server has it. Changing it needs an account sign-in, so its switches only show. */
function ConnectRows(props: {
  link: EnvironmentCloudLinkStateResult | null;
  error: string | null;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const { config, grants } = useAccessState();
  const approval = () => config()?.settings.requireConnectDeviceApproval;
  const active = () => props.link !== null && isTunnelActive(props.link);
  const linked = () => props.link?.linked === true && props.link.linkRevoked !== true;
  const reading = (checked: boolean, label: string) => (
    <span class="inline-flex" data-tip={ELSEWHERE}>
      <Switch checked={checked} disabled aria-label={label} onCheckedChange={() => {}} />
    </span>
  );
  return (
    <>
      <SettingsRowFrame
        settingId={T3_CONNECT_ID}
        title="T3 Connect"
        description={
          <>
            {props.link === null ? (props.error ?? "Loading…") : connectDescription(props.link)}
            <Reachability link={props.link} />
          </>
        }
        control={<Show when={props.link !== null}>{reading(active(), "Enable T3 Connect")}</Show>}
      />
      <Show when={linked()}>
        <SettingsRowFrame
          title="Publish agent activity"
          description="Send activity to mobile notifications and Live Activities without T3 Connect."
          control={reading(
            props.link?.publishAgentActivity === true,
            "Publish agent activity to mobile clients",
          )}
        />
      </Show>
      <Show when={active()}>
        <SettingsRowFrame
          title="Hold webhooks while offline"
          description="Keep webhook requests for up to 24 hours while this environment is offline, then deliver them. Off: T3 Connect only forwards requests and stores nothing."
          control={reading(
            props.link?.holdWebhooksWhileOffline === true,
            "Hold webhook requests while this environment is offline",
          )}
        />
      </Show>
      <Show when={active() && approval() !== undefined}>
        <SettingsRowFrame
          title="Require approval for new devices"
          description="Devices that sign in to your T3 Connect account wait until someone already connected here approves them."
          control={
            <Switch
              checked={approval() === true}
              disabled={!grants(AuthAccessWriteScope)}
              aria-label="Require approval for new T3 Connect devices"
              onCheckedChange={(enabled) =>
                void dispatch(saveServerSettings, environment, {
                  requireConnectDeviceApproval: enabled,
                })
              }
            />
          }
        />
      </Show>
    </>
  );
}

function Reachability(props: { link: EnvironmentCloudLinkStateResult | null }) {
  const found = () =>
    props.link !== null && isTunnelActive(props.link) ? props.link.reachability : undefined;
  const reachable = () => {
    const held = found();
    return held?.status === "reachable" ? held : null;
  };
  const unreachable = () => {
    const held = found();
    return held?.status === "unreachable" ? held : null;
  };
  return (
    <>
      <Show when={reachable()}>
        {(held) => <span class="mt-1 block">{formatConnectReachable(held())}</span>}
      </Show>
      <Show when={unreachable()}>
        {(held) => (
          <span class="mt-1 block text-destructive">
            {[held().reason, held().hint, `Fix: ${held().fix}`].filter(Boolean).join(" ")}{" "}
            <a
              href={connectReachabilityHelpUrl(held().cause)}
              target="_blank"
              rel="noreferrer"
              class="underline underline-offset-2"
            >
              More info
            </a>
          </span>
        )}
      </Show>
    </>
  );
}

function McpUrlRow(props: { link: EnvironmentCloudLinkStateResult | null }) {
  const tunnel = () => tunnelMcpUrl(props.link);
  const url = () => tunnel() ?? localMcpUrl(location.href);
  const lead = () => {
    if (tunnel() === null)
      return isLocalLoopbackHost(location.hostname)
        ? "Give this URL to an agent running on this machine:"
        : "Give this URL to an agent that can reach this environment:";
    const status = props.link?.reachability?.status;
    if (status === "reachable")
      return "Tunnel connected. Give this URL to a hosted agent, such as ChatGPT:";
    return status === "unreachable"
      ? "T3 Connect is unreachable right now, so a hosted agent can use this URL after the tunnel recovers:"
      : "Give this URL to a hosted agent, such as ChatGPT:";
  };
  const copy = async (value: string) => {
    const copied = await copyText(value);
    toastManager.add(
      copied
        ? { type: "success", title: "MCP URL copied" }
        : { type: "error", title: "Could not copy MCP URL" },
    );
  };
  return (
    <Show when={url()}>
      {(shown) => (
        <SettingsRowFrame
          settingId={MCP_URL_ID}
          title="MCP URL"
          description={
            <>
              {lead()}{" "}
              <span data-broadcast-private class="break-all select-text">
                {shown()}
              </span>
            </>
          }
          control={
            <Button size="sm" variant="outline" onClick={() => void copy(shown())}>
              Copy
            </Button>
          }
        />
      )}
    </Show>
  );
}

function PreviewTunnelRow() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const { config, policy, grants } = useAccessState();
  const denial = () => {
    const held = policy();
    const denied = managedCapabilityDenial(held, "previewTunnel");
    if (denied !== undefined || held === undefined) return denied;
    return isManagedSettingPath(held, "enablePreviewTunnel")
      ? `Managed by ${held.organization}.`
      : undefined;
  };
  const allowed = () => {
    const held = config();
    return (
      held !== null &&
      held !== undefined &&
      allowsPreviewTunnel({ settings: held.settings, managedPolicy: policy() })
    );
  };
  return (
    <Show when={config()?.environment.capabilities.previewTunnelSetting === true}>
      <SettingsRowFrame
        settingId={PREVIEW_TUNNEL_ID}
        title="Preview tunnel"
        description="Lets other devices open this machine's local servers: browser tabs loaded on the device, Open on this device, and port forwarding. Off: browser tabs stream from this machine."
        control={
          <span class="inline-flex" data-tip={denial()}>
            <Switch
              checked={allowed()}
              disabled={denial() !== undefined || !grants(AuthAccessWriteScope)}
              aria-label="Allow the preview tunnel"
              onCheckedChange={(enabled) =>
                void dispatch(saveServerSettings, environment, { enablePreviewTunnel: enabled })
              }
            />
          </span>
        }
      />
    </Show>
  );
}

function Permissions() {
  const { grants } = useAccessState();
  const [open, setOpen] = createSignal(false);
  return (
    <Collapsible open={open()} onOpenChange={setOpen} class="px-4">
      <CollapsibleTrigger class="flex min-h-11 w-full items-center gap-2 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        Permissions
        <ChevronRight
          aria-hidden="true"
          class={`size-3 text-muted-foreground ${open() ? "rotate-90" : ""}`}
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div class="space-y-3 py-3 text-xs">
          <p class="text-muted-foreground">
            These permissions apply to this client’s current connection.
          </p>
          <ul class="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            <For each={AUTH_SCOPE_OPTIONS}>
              {({ scope, title }) => (
                <li class="flex items-start justify-between gap-3">
                  <span>{mSource(title)}</span>
                  <span class="shrink-0 text-muted-foreground">
                    {grants(scope) ? "Allowed" : "Not granted"}
                  </span>
                </li>
              )}
            </For>
          </ul>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
