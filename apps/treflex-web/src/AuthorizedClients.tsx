// Follows ConnectedClientListRow and PairingClientsList in
// apps/web/src/components/settings/AuthorizedClientsSettings.tsx, and the authorized clients part
// of ConnectionsSettings.tsx, ConnectDeviceApprovalSettings.tsx, RevokeConnectDeviceDialog.tsx and
// FoldedSettingsSection.tsx beside it.
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type ManagedPolicySummary,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useResource } from "treflex-solid";

import AccessPage, { changeAccess, revokeOthers } from "./AccessPage";
import {
  clientDetails,
  clientName,
  CLOUD_CONNECT_SUBJECT,
  connectDeviceName,
  describeConnectDevice,
  elapsedDuration,
  sortClients,
  sortPairingLinks,
  summarizeAccess,
} from "./accessRows";
import { useTick } from "./AgentElapsed";
import Environment from "./Environment";
import { ChevronRight, Plus } from "./icons";
import type { IClientSession } from "./Infrastructure/access";
import {
  CreateLinkDialog,
  ITEM_ROW,
  ITEM_ROW_ACTIONS,
  ITEM_ROW_INNER,
  PairingLinkRow,
  ScopeSummary,
  StatusDot,
} from "./PairingLinks";
import { saveServerSettings } from "./Settings";
import { AUTHORIZED_CLIENTS_ID } from "./settingsPages";
import { SettingsSection } from "./SettingsView";
import { dateTimeTimestamp, type ITimestampFormat } from "./timestamps";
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
import { Checkbox } from "./ui/Checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Presence } from "./ui/Presence";
import { ScrollArea } from "./ui/ScrollArea";

const EMPTY = "text-xs text-muted-foreground/60";

interface IRevokeRequest {
  Title: string;
  Revoke: () => Promise<unknown>;
}

export function AuthorizedClients() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(AccessPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const live = useResource(() => pageState(), "Access/List");
  const revokingOthers = useInFlight(revokeOthers, () => pageState());
  const [open, setOpen] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  const [credentials, setCredentials] = createSignal<Readonly<Record<string, string>>>({});
  const [newest, setNewest] = createSignal<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = createSignal<IRevokeRequest | null>(null);

  const session = () => environmentState().Session;
  const canRead = () => sessionGrantsScope(session(), AuthAccessReadScope);
  const canWrite = () => sessionGrantsScope(session(), AuthAccessWriteScope);
  // Broadcast mode hides the rows' names, so a press could revoke the wrong one.
  const canRevokeRow = () =>
    canWrite() && environmentState().Local.ClientSettings?.broadcastMode !== true;
  const config = () => environmentState().Replica.Config;
  const access = () => live.value()?.Data ?? null;
  const error = () => live.value()?.Error ?? null;
  const links = () => sortPairingLinks(access()?.Links ?? []);
  const clients = () => sortClients(access()?.Clients ?? []);
  const newestLink = () => links().filter((link) => link.Id === newest());
  const format = (): ITimestampFormat =>
    environmentState().Local.ClientSettings?.timestampFormat ?? "locale";
  const denial = () =>
    managedCapabilityDenial(
      config()?.managedPolicy as ManagedPolicySummary | undefined,
      "remoteClients",
    );

  // With approval off, a revoked T3 Connect device signs straight back in, so offer to turn it on.
  const askFirst = (title: string, revoke: () => Promise<unknown>) => {
    if (config()?.settings.requireConnectDeviceApproval === false && canWrite())
      setPendingRevoke({ Title: title, Revoke: revoke });
    else void revoke();
  };
  const revokeClient = (client: IClientSession) => {
    const revoke = () => dispatch(changeAccess, page, "revoke-client", client.Id);
    if (client.Subject === CLOUD_CONNECT_SUBJECT)
      askFirst(`Revoke ${connectDeviceName(client.Client)}?`, revoke);
    else void revoke();
  };
  const revokeAllOthers = () => {
    const revoke = () => dispatch(revokeOthers, page);
    const connected =
      (access()?.Devices?.length ?? 0) > 0 ||
      clients().some((client) => !client.Current && client.Subject === CLOUD_CONNECT_SUBJECT);
    if (connected) askFirst("Revoke all other clients?", revoke);
    else void revoke();
  };

  const linkRows = (shown: () => ReturnType<typeof links>) => (
    <For each={shown()} keyed={(link) => link.Id}>
      {(link) => (
        <PairingLinkRow
          link={link()}
          credential={credentials()[link().Id]}
          shareOpen={link().Id === newest()}
          canRevoke={canRevokeRow()}
          format={format()}
        />
      )}
    </For>
  );

  return (
    <Show when={canRead() || canWrite()}>
      <div
        class="rounded-xl border border-border/60 bg-card/40"
        data-setting-id={AUTHORIZED_CLIENTS_ID}
      >
        <Collapsible open={open()} onOpenChange={setOpen}>
          <div class="flex flex-wrap items-center gap-x-4 px-4">
            <CollapsibleTrigger class="flex min-h-11 min-w-0 flex-1 basis-auto items-center gap-2 rounded-md py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <ChevronRight
                aria-hidden="true"
                class={`size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none ${open() ? "rotate-90" : ""}`}
              />
              <span class="shrink-0 text-sm font-medium">Authorized clients</span>
              <span class="min-w-10 grow truncate text-xs text-muted-foreground contain-inline-size">
                {access() ? summarizeAccess(access()!) : canRead() && !error() ? "Loading…" : ""}
              </span>
            </CollapsibleTrigger>
            <Show when={canWrite()}>
              <div class="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2 py-1.5">
                <Button
                  size="xs"
                  variant="destructive-outline"
                  disabled={
                    revokingOthers() ||
                    (access() !== null && clients().every((client) => client.Current))
                  }
                  onClick={revokeAllOthers}
                >
                  {revokingOthers() ? "Revoking…" : "Revoke others"}
                </Button>
                <span class="inline-flex" data-tip={denial()}>
                  <Button
                    size="xs"
                    disabled={denial() !== undefined}
                    onClick={() => setCreating(true)}
                  >
                    <Plus class="size-3" />
                    Create link
                  </Button>
                </span>
              </div>
            </Show>
          </div>
          <Show when={!open() && newestLink().length > 0}>
            <div class="border-t border-border/50 empty:hidden">{linkRows(newestLink)}</div>
          </Show>
          <CollapsiblePanel>
            <div class="border-t border-border/50">
              <ScrollArea scrollFade chainVerticalScroll class="max-h-[22.5rem]">
                <div class="divide-y divide-border/50">
                  <Show
                    when={canRead()}
                    fallback={
                      <p class="px-4 py-3 text-xs text-muted-foreground">
                        This connection can create access links but cannot view authorized clients.
                      </p>
                    }
                  >
                    <Show when={error()}>
                      {(text) => <p class={`${ITEM_ROW} text-xs text-destructive`}>{text()}</p>}
                    </Show>
                    {linkRows(links)}
                    <For each={clients()} keyed={(client) => client.Id}>
                      {(client) => (
                        <ClientRow
                          client={client()}
                          revoking={pageState().Changing.includes(client().Id)}
                          canRevoke={canRevokeRow()}
                          format={format()}
                          onRevoke={() => revokeClient(client())}
                        />
                      )}
                    </For>
                    <Show when={access() && links().length === 0 && clients().length === 0}>
                      <p class={`${ITEM_ROW} ${EMPTY}`}>No pairing links or client sessions.</p>
                    </Show>
                  </Show>
                </div>
              </ScrollArea>
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </div>
      <ConnectDevices canWrite={canWrite()} format={format()} onRevoke={askFirst} />
      <Presence when={creating()}>
        {() => (
          <CreateLinkDialog
            delegatable={session().permissions ?? session().scopes ?? []}
            onClose={() => setCreating(false)}
            onCreated={(link) => {
              setCredentials((held) => ({ ...held, [link.Id]: link.Credential }));
              setNewest(link.Id);
            }}
          />
        )}
      </Presence>
      <Presence when={pendingRevoke()}>
        {(request) => (
          <RevokeDeviceDialog request={request()} onClose={() => setPendingRevoke(null)} />
        )}
      </Presence>
    </Show>
  );
}

function ClientRow(props: {
  client: IClientSession;
  revoking: boolean;
  canRevoke: boolean;
  format: ITimestampFormat;
  onRevoke: () => void;
}) {
  const live = () => props.client.Current || props.client.Connected;
  const now = useTick(live);
  const status = () => {
    const last = props.client.LastConnectedAt;
    if (live())
      return last === null ? "Connected" : `Connected for ${elapsedDuration(last, now())}`;
    return last === null
      ? "Not connected yet."
      : `Last connected at ${dateTimeTimestamp(last, props.format)}`;
  };
  return (
    <div class={ITEM_ROW}>
      <div class={ITEM_ROW_INNER}>
        <div data-broadcast-private class="min-w-0 flex-1 space-y-1">
          <div class="flex min-h-5 items-center gap-1.5">
            <StatusDot label={status()} class={live() ? "bg-success" : "bg-muted-foreground/30"} />
            <h3 class="text-sm font-medium text-foreground">{clientName(props.client)}</h3>
            <Show when={props.client.Current}>
              <span class="rounded-md border border-border/50 bg-muted/50 px-1 py-0.5 text-3xs text-muted-foreground/80">
                This device
              </span>
            </Show>
          </div>
          <p class="text-xs text-muted-foreground">
            <Show when={clientDetails(props.client)}>
              {(details) => (
                <>
                  {details()}
                  <span aria-hidden="true"> · </span>
                </>
              )}
            </Show>
            <ScopeSummary scopes={props.client.Scopes} label="Client scopes" />
          </p>
        </div>
        <Show when={!props.client.Current}>
          <div class={ITEM_ROW_ACTIONS}>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={!props.canRevoke || props.revoking}
              onClick={props.onRevoke}
            >
              {props.revoking ? "Revoking…" : "Revoke"}
            </Button>
          </div>
        </Show>
      </div>
    </div>
  );
}

function ConnectDevices(props: {
  canWrite: boolean;
  format: ITimestampFormat;
  onRevoke: (title: string, revoke: () => Promise<unknown>) => void;
}) {
  const page = useProvider(AccessPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const live = useResource(() => pageState(), "Access/List");
  const access = () => live.value()?.Data ?? null;
  const requests = () => access()?.Requests ?? [];
  const devices = () => access()?.Devices ?? [];
  const busy = (id: string) => pageState().Changing.includes(id);
  return (
    <Show when={access()?.Devices && (requests().length > 0 || devices().length > 0)}>
      <SettingsSection title="T3 Connect devices">
        <For each={requests()} keyed={(request) => request.Id}>
          {(request) => (
            <div class={ITEM_ROW}>
              <div class={ITEM_ROW_INNER}>
                <div class="min-w-0 flex-1 space-y-1">
                  <p class="text-sm font-medium text-foreground">
                    Waiting for approval ·{" "}
                    <span class="font-mono tabular-nums">{request().Code}</span>
                  </p>
                  <p class="text-xs text-muted-foreground">
                    {describeConnectDevice(request().Client)}. Approve only if the device in front
                    of you shows this code.
                  </p>
                </div>
                <div class={ITEM_ROW_ACTIONS}>
                  <Button
                    size="xs"
                    variant="destructive-outline"
                    disabled={!props.canWrite || busy(request().Id)}
                    onClick={() => void dispatch(changeAccess, page, "deny-device", request().Id)}
                  >
                    Deny
                  </Button>
                  <Button
                    size="xs"
                    disabled={!props.canWrite || busy(request().Id)}
                    onClick={() =>
                      void dispatch(changeAccess, page, "approve-device", request().Id)
                    }
                  >
                    {busy(request().Id) ? "Saving…" : "Approve"}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </For>
        <For each={devices()} keyed={(device) => device.Id}>
          {(device) => (
            <div class={ITEM_ROW}>
              <div class={ITEM_ROW_INNER}>
                <div class="min-w-0 flex-1 space-y-1">
                  <p class="text-sm font-medium text-foreground">
                    {describeConnectDevice(device().Client)}
                  </p>
                  <p class="text-xs text-muted-foreground">
                    <span class="font-mono tabular-nums">{device().Code}</span>
                    <span aria-hidden="true"> · </span>
                    Trusted since {dateTimeTimestamp(device().ApprovedAt, props.format)}
                  </p>
                </div>
                <div class={ITEM_ROW_ACTIONS}>
                  <Button
                    size="xs"
                    variant="destructive-outline"
                    disabled={!props.canWrite || busy(device().Id)}
                    onClick={() => {
                      const { Client, Id } = device();
                      props.onRevoke(`Revoke ${connectDeviceName(Client)}?`, () =>
                        dispatch(changeAccess, page, "revoke-device", Id),
                      );
                    }}
                  >
                    {busy(device().Id) ? "Revoking…" : "Revoke"}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </For>
      </SettingsSection>
    </Show>
  );
}

function RevokeDeviceDialog(props: { request: IRevokeRequest; onClose: () => void }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const [requireApproval, setRequireApproval] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [refused, setRefused] = createSignal(false);
  const confirm = async () => {
    setBusy(true);
    setRefused(false);
    if (
      requireApproval() &&
      !(await dispatch(saveServerSettings, environment, { requireConnectDeviceApproval: true }))
    ) {
      setBusy(false);
      setRefused(true);
      return;
    }
    await props.request.Revoke();
    props.onClose();
  };
  return (
    <AlertDialog onClose={props.onClose}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.request.Title}</AlertDialogTitle>
          <AlertDialogDescription>
            Approval for new devices is off, so a revoked device signed in to your T3 Connect
            account can connect again on its own.
          </AlertDialogDescription>
          <label class="mt-2 flex cursor-pointer items-start gap-3">
            <Checkbox
              class="mt-0.5"
              checked={requireApproval()}
              disabled={busy()}
              onCheckedChange={setRequireApproval}
            />
            <span class="min-w-0">
              <span class="block text-sm font-medium text-foreground">
                Require approval for new devices
              </span>
              <span class="block text-xs text-muted-foreground">
                The device has to be approved here before it can connect again.
              </span>
            </span>
          </label>
          <Show when={refused()}>
            <p role="alert" class="text-xs text-destructive">
              The setting was not saved, so nothing was revoked.
            </p>
          </Show>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline" disabled={busy()}>
            Cancel
          </AlertDialogClose>
          <Button variant="destructive" disabled={busy()} onClick={() => void confirm()}>
            Revoke
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
