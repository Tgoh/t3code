// Follows the editor in apps/web/src/components/settings/ProviderInstanceCard.tsx.
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import type { AcpRegistryUrlAuthAction, ProviderInstanceId } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, lazy, Loading, Show } from "solid-js";
import { useDispatch, useProvider } from "treflex-solid";

import { AccentPicker } from "./AccentPicker";
import { type IServerProvider, isCheckingAcpAgent, managesAcpAgent } from "./acpAgent";
import { CodexRuntimeRows } from "./CodexRuntimeRows";
import Environment from "./Environment";
import { ChevronRight, ExternalLink, Trash2, Undo2 } from "./icons";
import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IEditInstance } from "./instanceEdits";
import { InstanceSetup } from "./InstanceSetup";
import { hasProviderFields } from "./providerFields";
import { ProviderForm } from "./ProviderForm";
import { ProviderModels } from "./ProviderModels";
import {
  accented,
  type IInstanceEdit,
  type IInstanceLocks,
  type IInstanceRemoval,
  instanceOf,
  type IProviderRow,
  named,
  removalOf,
  usageAccessDescription,
} from "./providerSettings";
import { setupKind } from "./providerSignIn";
import { splitVariables, withFieldVariable, withVariables } from "./providerVariables";
import { hasVersionDetail, providerVersionLabel } from "./providerUpdates";
import { ProviderVersionDetail } from "./ProviderUpdateViews";
import { RedactedText } from "./RedactedText";
import { useSecretSources } from "./SecretSourceInput";
import { acceptAgentSignIn } from "./Settings";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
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
import { Button, buttonVariants } from "./ui/Button";
import { Caught } from "./ui/Caught";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { DraftInput } from "./ui/DraftInput";
import { Presence } from "./ui/Presence";
import { Switch } from "./ui/Switch";
import { VariableFieldRow, VariablesRow } from "./VariableRows";

const AcpAgentSection = lazy(() => import("./AcpAgentSection"));

const VERSION = "font-mono text-[0.6875rem] font-normal text-muted-foreground";

const STATUS_DOT: Record<string, string | undefined> = {
  warning: "bg-warning",
  error: "bg-error",
};

/** Marks only a provider that needs attention. */
export function StatusDot(props: { row: IProviderRow }) {
  return (
    <Show when={STATUS_DOT[props.row.Status]}>
      {(color) => (
        <span class="flex h-[1.35em] items-center">
          <span class={`size-1.5 flex-none rounded-full ${color()}`} />
        </span>
      )}
    </Show>
  );
}

/** Holds back what this session, or the organization's policy, can't change. */
function Fixed(props: { when: boolean; children: JSX.Element }) {
  return (
    <div
      inert={props.when}
      aria-disabled={props.when ? "true" : undefined}
      class={props.when ? "opacity-50 select-none" : undefined}
    >
      {props.children}
    </div>
  );
}

function FoldedSection(props: { title: string; children: JSX.Element }) {
  const [open, setOpen] = createSignal(false);
  return (
    <Collapsible open={open()} onOpenChange={setOpen}>
      <CollapsibleTrigger class="group flex min-h-7 w-full items-center gap-1.5 rounded-lg px-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRight
          aria-hidden="true"
          class="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
        />
        <h2 class="m-0 text-[1rem] font-semibold">{props.title}</h2>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div class="mt-2.5 rounded-xl border border-border/60 bg-card/40 [&>*+*]:border-t">
          {props.children}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The page an ACP agent asked for before it can go on. */
function AgentSignIn(props: {
  instanceId: string;
  request: AcpRegistryUrlAuthAction;
  canManage: boolean;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  return (
    <div class="grid gap-1.5 pb-3.5 text-[0.75rem]">
      <p class="m-0">{props.request.message}</p>
      <code class="text-2xs break-all">{props.request.url}</code>
      <Show when={props.canManage}>
        <a
          class={`${buttonVariants({ variant: "outline", size: "xs" })} w-fit`}
          href={props.request.url}
          target="_blank"
          rel="noreferrer noopener"
          onClick={() =>
            void dispatch(
              acceptAgentSignIn,
              environment,
              props.instanceId as ProviderInstanceId,
              props.request.elicitationId,
            )
          }
        >
          <ExternalLink aria-hidden="true" />
          Continue authentication
        </a>
      </Show>
    </div>
  );
}

function RemoveButton(props: {
  row: IProviderRow;
  removal: IInstanceRemoval;
  disabled: boolean;
  onRemove: (removal: IInstanceRemoval) => void;
}) {
  const [asking, setAsking] = createSignal<IInstanceRemoval | null>(null);
  const resets = () => props.removal.Kind === "reset";
  const label = () =>
    resets() ? `Reset ${props.row.Name} to defaults` : `Delete instance ${props.row.InstanceId}`;
  return (
    <>
      <Button
        size="icon-xs"
        variant={resets() ? "ghost-muted" : "ghost-destructive"}
        disabled={props.disabled}
        aria-label={label()}
        data-tip={resets() ? "Reset to defaults" : "Delete provider"}
        onClick={() => setAsking(props.removal)}
      >
        <Show when={resets()} fallback={<Trash2 />}>
          <Undo2 />
        </Show>
      </Button>
      <Presence when={asking()}>
        {(removal) => (
          <AlertDialog onClose={() => setAsking(null)}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>{removal().Question}</AlertDialogTitle>
                <AlertDialogDescription>{removal().Consequence}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button
                  variant="destructive"
                  onClick={() => {
                    props.onRemove(removal());
                    setAsking(null);
                  }}
                >
                  {removal().Kind === "reset" ? "Reset provider" : "Remove provider"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        )}
      </Presence>
    </>
  );
}

export function ProviderEditor(props: {
  row: IProviderRow;
  config: IWireServerConfig;
  locks: IInstanceLocks | null;
  icon: JSX.Element;
  canManage: boolean;
  canPrefer: boolean;
  onEdit: IEditInstance;
  onRemove: (removal: IInstanceRemoval) => void;
}) {
  const row = () => props.row;
  const client = () => getProviderClient(row().Driver);
  const instance = createMemo(() => instanceOf(props.config.settings, row()));
  const live = () =>
    props.config.providers.find((provider) => provider.instanceId === row().InstanceId);
  const versioned = () => {
    const provider = live();
    if (provider === undefined) return undefined;
    return providerVersionLabel(provider.version) || hasVersionDetail(provider)
      ? provider
      : undefined;
  };
  const agent = createMemo<IServerProvider | null>((held) => {
    const provider = live();
    if (provider === undefined) return null;
    if (managesAcpAgent(provider)) return provider;
    return held?.instanceId === provider.instanceId && isCheckingAcpAgent(provider) ? held : null;
  });
  const sources = useSecretSources();
  const edit = (change: IInstanceEdit) => props.onEdit(row(), change);
  const idPrefix = () => `provider-instance-${row().InstanceId}`;
  const fields = () => client()?.environmentFields ?? [];
  const variables = createMemo(() => splitVariables(instance().environment, fields()));
  const runtime = () => (
    <Show
      when={client()}
      fallback={
        <SettingsRowFrame
          title="Driver"
          description={
            <Show
              when={row().Driver === "grok" ? live()?.unavailableReason : undefined}
              fallback={
                <>
                  This instance uses <code>{row().Driver}</code>, which is not available in this
                  build. Its configuration is preserved.
                </>
              }
            >
              {(reason) => reason()}
            </Show>
          }
        />
      }
    >
      {(definition) => (
        <ProviderForm
          definition={definition()}
          instance={instance()}
          idPrefix={idPrefix()}
          locks={props.locks}
          sources={sources()}
          onEdit={(change) => void edit(change)}
        />
      )}
    </Show>
  );
  const kind = () => setupKind(live(), row().Driver, instance().config);
  const managedCodex = () => kind() === "chatgpt";
  const setsUp = () =>
    kind() !== null && (props.canManage || managedCodex() || row().Driver === "antigravity");
  return (
    <div class="flex min-w-0 flex-col gap-6">
      <SettingsSection
        title={row().Name}
        icon={props.icon}
        action={
          <div class="-me-2 flex shrink-0 items-center gap-1.5">
            <Show when={client()?.badgeLabel}>
              {(label) => (
                <Badge variant="warning" size="sm">
                  {label()}
                </Badge>
              )}
            </Show>
            <Show when={removalOf(props.config.settings, row())}>
              {(removal) => (
                <RemoveButton
                  row={row()}
                  removal={removal()}
                  disabled={!props.canManage}
                  onRemove={props.onRemove}
                />
              )}
            </Show>
          </div>
        }
      >
        <SettingsRowFrame title="Status" description={<StatusLine row={row()} />}>
          <Show when={live()?.auth.action}>
            {(request) => (
              <AgentSignIn
                instanceId={row().InstanceId}
                request={request()}
                canManage={props.canManage}
              />
            )}
          </Show>
        </SettingsRowFrame>
        <Show when={versioned()}>
          {(provider) => (
            <SettingsRowFrame
              title="Version"
              control={<code class={VERSION}>{providerVersionLabel(provider().version)}</code>}
            >
              <Show when={hasVersionDetail(provider())}>
                <div class="pb-3.5">
                  <Fixed when={!props.canManage}>
                    <ProviderVersionDetail provider={provider()} name={row().Name} />
                  </Fixed>
                </div>
              </Show>
            </SettingsRowFrame>
          )}
        </Show>
        <Fixed when={!props.canManage}>
          <SettingsRowFrame
            title={<label for={`${idPrefix()}-display-name`}>Display name</label>}
            control={
              <>
                <AccentPicker
                  name={row().Name}
                  value={row().Accent}
                  onCommit={(color) => edit(accented(color))}
                />
                <DraftInput
                  id={`${idPrefix()}-display-name`}
                  size="sm"
                  class="min-w-0 flex-1 md:w-56"
                  value={instance().displayName ?? ""}
                  placeholder={client()?.label ?? "Instance label"}
                  spellcheck="false"
                  onCommit={(name) => void edit(named(name))}
                />
              </>
            }
          />
        </Fixed>
        <Show when={row().ReadsUsage}>
          <SettingsRowFrame
            title="Usage access"
            description={usageAccessDescription(row().Driver)}
            control={
              <Switch
                checked={row().UsageAccessAllowed}
                disabled={!props.canManage}
                aria-label={`Usage access for ${row().Name}`}
                onCheckedChange={(allowed) =>
                  void edit((held) => ({ ...held, usageAccess: allowed ? "allowed" : "denied" }))
                }
              />
            }
          />
        </Show>
      </SettingsSection>

      <Show when={fields().length > 0 || setsUp()}>
        <SettingsSection title="Setup">
          <Show when={setsUp()}>
            <InstanceSetup
              config={props.config}
              instanceId={row().InstanceId}
              offersCli
              onEdit={props.onEdit}
            />
          </Show>
          <Show when={fields().length > 0}>
            <Fixed when={!props.canManage}>
              <For each={fields()}>
                {(field) => (
                  <VariableFieldRow
                    field={field}
                    variable={variables().Fields.find((variable) => variable.name === field.name)}
                    idPrefix={idPrefix()}
                    locked={
                      props.locks?.AllVariables || props.locks?.Variables.has(field.name)
                        ? props.locks.Reason
                        : undefined
                    }
                    sources={sources()}
                    onChange={(value) =>
                      void edit((held) =>
                        withVariables(held, withFieldVariable(held.environment, field, value)),
                      )
                    }
                  />
                )}
              </For>
            </Fixed>
          </Show>
        </SettingsSection>
      </Show>

      <Show
        when={managedCodex()}
        fallback={
          <Show when={client() === undefined || hasProviderFields(client()!)}>
            <SettingsSection title="Runtime">
              <Fixed when={!props.canManage}>
                <div class="[&>*+*]:border-t">{runtime()}</div>
              </Fixed>
            </SettingsSection>
          </Show>
        }
      >
        <Fixed when={!props.canManage}>
          <FoldedSection title="Runtime">
            <CodexRuntimeRows instanceId={row().InstanceId} provider={live()} />
          </FoldedSection>
        </Fixed>
      </Show>

      <SettingsSection title="Environment">
        <Show when={props.locks?.AllVariables}>
          <p class="m-0 px-4 pt-3.5 text-[0.75rem] text-muted-foreground">{props.locks?.Reason}</p>
        </Show>
        <Fixed when={!props.canManage || props.locks?.AllVariables === true}>
          <VariablesRow
            variables={variables().Rest}
            locks={props.locks}
            sources={sources()}
            onSave={(saved) => {
              const own = fields();
              void edit((held) =>
                withVariables(held, [...splitVariables(held.environment, own).Fields, ...saved]),
              );
            }}
          />
        </Fixed>
      </SettingsSection>

      <Show when={agent()?.instanceId} keyed>
        <Caught
          fallback={
            <p role="alert" class="m-0 px-4 text-[0.8125rem] text-destructive">
              Couldn't load the agent's settings. Reload to try again.
            </p>
          }
        >
          <Loading fallback={null}>
            <AcpAgentSection
              provider={agent()!}
              checking={agent() !== live()}
              canManage={props.canManage}
            />
          </Loading>
        </Caught>
      </Show>

      <SettingsSection title="Models">
        <p class="m-0 px-4 py-3 text-[0.8125rem] text-muted-foreground">
          Model preferences and custom models are saved on the selected environment and shared
          across connected devices.
        </p>
        <ProviderModels
          row={row()}
          config={props.config}
          canManage={props.canManage}
          canPrefer={props.canPrefer}
          onEdit={props.onEdit}
        />
      </SettingsSection>
    </div>
  );
}

function StatusLine(props: { row: IProviderRow }) {
  const row = () => props.row;
  return (
    <span
      class="inline-flex min-w-0 flex-wrap items-center gap-x-1.5"
      tabindex={row().Diagnostic === null ? undefined : 0}
      data-tip={row().Diagnostic ?? undefined}
    >
      <Show
        when={row().Email}
        fallback={
          <>
            <StatusDot row={row()} />
            <span>{row().Headline}</span>
          </>
        }
      >
        {(email) => (
          <>
            <StatusDot row={row()} />
            <span class="inline-flex max-w-full min-w-0 items-center gap-1">
              Authenticated as
              <RedactedText
                value={email()}
                label="Toggle account email visibility"
                revealTip="Click to reveal email"
                hideTip="Click to hide email"
              />
            </span>
            <Show when={row().AuthLabel}>{(label) => <span>· {label()}</span>}</Show>
          </>
        )}
      </Show>
      <Show when={row().Detail}>
        {(detail) => <span class="min-w-0 wrap-anywhere">· {detail()}</span>}
      </Show>
    </span>
  );
}
