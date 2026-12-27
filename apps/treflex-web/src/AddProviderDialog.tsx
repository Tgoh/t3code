// Follows AddProviderInstanceDialog.tsx and MultipleAccountsNote.tsx in
// apps/web/src/components/settings.
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import type { ManagedPolicySummary, ProviderInstanceId } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { AccentPicker } from "./AccentPicker";
import AcpRegistry, {
  getDefaultAcpRegistry,
  prepareAcpAgent,
  searchAcpRegistry,
} from "./AcpRegistry";
import { AcpRegistrySearch } from "./AcpRegistrySearch";
import {
  ACP_DRIVER,
  acpSelectionError,
  addingStep,
  CONFIG_STEP,
  draftInstanceId,
  firstDriver,
  hasRegistryAgent,
  type IAcpSource,
  IDENTITY_STEP,
  type IIdentityDraft,
  instanceIdError,
  landingStep,
  newIdentity,
  newInstance,
  offeredDrivers,
  registryAgentConfig,
  takenInstanceIds,
  wizardSteps,
} from "./addProvider";
import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import { Check, ChevronDown, Info } from "./icons";
import type { IRegistryAgent } from "./Infrastructure/acpRegistry";
import type { IWireServerConfig } from "./Infrastructure/settings";
import {
  configText,
  hasProviderFields,
  type IConfig,
  type ProviderClientDefinition,
} from "./providerFields";
import { ProviderForm } from "./ProviderForm";
import { instanceLocks, type IWireInstance } from "./providerSettings";
import type { IVariable } from "./providerVariables";
import { useSecretSources } from "./SecretSourceInput";
import { addProviderInstance } from "./Settings";
import { SettingsRowFrame } from "./SettingsView";
import { Alert, AlertDescription } from "./ui/Alert";
import { Badge } from "./ui/Badge";
import { Button, buttonVariants, inlineButtonVariants } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Dialog } from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Radio, RadioGroup } from "./ui/RadioGroup";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "./ui/Wizard";
import { AddChatGptDialog } from "./AddChatGptDialog";
import { useInstanceEdits } from "./instanceEdits";
import { InstanceSetup } from "./InstanceSetup";
import { isSignedIn } from "./providerSignIn";
import { VariablesRow } from "./VariableRows";

const ROWS = "rounded-xl border border-border/60 bg-card/40 [&>*+*]:border-t";
const ERROR = "m-0 text-2xs text-destructive";
const CARD =
  "relative flex cursor-pointer items-center gap-3 rounded-lg px-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default";
const CARD_CHECKED = "bg-primary/8 ring-2 ring-inset ring-primary dark:bg-primary/15";
const CARD_UNCHECKED =
  "bg-card ring-1 ring-black/5 hover:bg-muted dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5";

const ACCOUNTS_FAQ =
  "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md#can-i-add-a-bunch-of-accounts-for-one-provider";
const ACCOUNT_DRIVERS: Record<string, string> = { codex: "Codex", claudeAgent: "Claude" };

export default function AddProviderDialog(props: {
  config: IWireServerConfig;
  environmentLabel: string;
  onAdded: (instanceId: string) => void;
  onClose: () => void;
}) {
  const id = createUniqueId();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const registry = useProvider(AcpRegistry, () =>
    getDefaultAcpRegistry(environmentState().EnvironmentId),
  );
  const registryState = useEntity(registry);
  const searching = useInFlight(searchAcpRegistry, () => registryState());
  const saving = useInFlight(addProviderInstance, () => environmentState());
  const sources = useSecretSources();

  const policy = () => props.config.managedPolicy as ManagedPolicySummary | undefined;
  const offer = createMemo(() => offeredDrivers(policy()));
  const taken = createMemo(() => takenInstanceIds(props.config.settings));

  const [step, setStep] = createSignal(0);
  const [driver, setDriver] = createSignal(firstDriver(offeredDrivers(policy())));
  const [identities, setIdentities] = createSignal<Record<string, IIdentityDraft>>({});
  const [configs, setConfigs] = createSignal<Record<string, IConfig>>({});
  const [variables, setVariables] = createSignal<IVariable[]>([]);
  const [agent, setAgent] = createSignal<IRegistryAgent | null>(null);
  const [manual, setManual] = createSignal(false);
  const [attempted, setAttempted] = createSignal(false);
  const [showsMore, setShowsMore] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [refusal, setRefusal] = createSignal<string | null>(null);
  /** The instance this added and now signs in to. */
  const [created, setCreated] = createSignal<string | null>(null);
  const [addsChatGpt, setAddsChatGpt] = createSignal(false);
  const { edit } = useInstanceEdits();

  onSettled(() => {
    if (offeredDrivers(policy()).Acp) void dispatch(searchAcpRegistry, registry, "", false);
  });

  const definition = () => getProviderClient(driver());
  const identity = () => identities()[driver()] ?? newIdentity(driver());
  const config = () => configs()[driver()] ?? {};
  const isAcp = () => driver() === ACP_DRIVER;
  const source = (): IAcpSource => {
    if (!manual()) return "search";
    return configText(config(), "source") === "local" ? "local" : "manual";
  };
  const instanceId = () => draftInstanceId(driver(), identity(), taken());
  const errors = () => ({
    Selection: acpSelectionError(driver(), source(), agent(), config()),
    InstanceId: instanceIdError(instanceId(), taken()),
  });
  // The settings can list the new instance before its save answers, which makes its own ID a taken one.
  const shownError = (key: "Selection" | "InstanceId") =>
    attempted() && !saving() ? errors()[key] : null;
  const busy = () => saving() || registryState().Preparing !== null;
  const label = () => definition()?.label ?? driver();
  const steps = () => wizardSteps(driver(), source());
  const last = () => step() === addingStep(driver());
  const signsInNext = () => isAcp() && source() !== "local";
  const offersChatGpt = () =>
    driver() === "codex" && instanceLocks(policy(), "codex")?.Config.has("setupMode") !== true;
  const signedIn = () =>
    isSignedIn(
      props.config.providers.find((provider) => provider.instanceId === created()),
      null,
    );
  const summaries = () => [
    source() === "local" && isAcp()
      ? "Local ACP command"
      : isAcp()
        ? (agent()?.name ?? (configText(config(), "agentId").trim() || null))
        : label(),
    identity().Label.trim() || `${label()} Workspace`,
    null,
  ];

  const pick = (next: string) => {
    setDriver(next);
    setManual(false);
    setAttempted(false);
  };
  const identify = (change: Partial<IIdentityDraft>) => {
    const next = { ...identity(), ...change };
    setIdentities((held) => ({ ...held, [driver()]: next }));
  };
  const configure = (next: IConfig) => setConfigs((held) => ({ ...held, [driver()]: next }));
  const chooseAcp = (choice: { Agent: IRegistryAgent | null; Label: string; Config: IConfig }) => {
    setDriver(ACP_DRIVER);
    setAgent(choice.Agent);
    setManual(choice.Agent === null);
    setIdentities((held) => ({
      ...held,
      [ACP_DRIVER]: {
        ...(held[ACP_DRIVER] ?? newIdentity(ACP_DRIVER)),
        Label: choice.Label,
        InstanceId: null,
      },
    }));
    setConfigs((held) => ({ ...held, [ACP_DRIVER]: choice.Config }));
    setVariables([]);
    setAttempted(false);
  };
  // Not `flush()`: a folded panel mounts its content only after the flush that opens it.
  const reveal = (error: "selection-error" | "refusal") =>
    requestAnimationFrame(() =>
      document.getElementById(`${id}-${error}`)?.scrollIntoView({ block: "nearest" }),
    );
  const go = (to: number) => {
    const landing = landingStep(step(), Math.min(to, addingStep(driver())), errors());
    setStep(landing.Step);
    setRefusal(null);
    if (!landing.Blocked) return;
    setAttempted(true);
    if (landing.Step === IDENTITY_STEP) return;
    setShowsMore(true);
    reveal("selection-error");
  };
  const type = (next: string) => {
    setQuery(next);
    void dispatch(searchAcpRegistry, registry, next, true);
  };
  const prepare = async (chosen: IRegistryAgent) => {
    const prepared = await dispatch(prepareAcpAgent, registry, chosen);
    if (prepared === null || prepared === undefined) return;
    chooseAcp({
      Agent: prepared,
      Label: prepared.name,
      Config: registryAgentConfig(prepared),
    });
    setStep(IDENTITY_STEP);
  };
  /** `signsIn` goes on to the new instance's sign-in, where it would otherwise close. */
  const save = async (signsIn: boolean) => {
    if (saving()) return;
    setAttempted(true);
    if (errors().Selection !== null || errors().InstanceId !== null) return;
    const added = instanceId();
    setRefusal(null);
    const answer = await dispatch(
      addProviderInstance,
      environment,
      added as ProviderInstanceId,
      newInstance(driver(), identity(), config(), source() === "local" ? variables() : []),
      !signsIn,
    );
    if (answer === undefined) return;
    if (answer !== null) {
      setRefusal(answer);
      reveal("refusal");
      return;
    }
    setAttempted(false);
    props.onAdded(added);
    if (!signsIn) {
      props.onClose();
      return;
    }
    setCreated(added);
    setStep(CONFIG_STEP);
  };
  const advance = () => (last() ? void save(signsInNext()) : go(step() + 1));
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.repeat || event.isComposing || event.keyCode === 229) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    advance();
  };

  const form = (idPrefix: string) => (
    <Show when={definition()}>
      {(client) => (
        <ProviderForm
          definition={client()}
          instance={{ driver: client().driverKind, config: config() } as IWireInstance}
          idPrefix={idPrefix}
          locks={instanceLocks(policy(), driver())}
          sources={sources()}
          onEdit={(edit) =>
            configure(
              (edit({ driver: client().driverKind, config: config() } as IWireInstance).config ??
                {}) as IConfig,
            )
          }
        />
      )}
    </Show>
  );

  const wizard = () => (
    <Dialog keepsOnOutsidePress onClose={props.onClose}>
      <WizardPopup size="wide">
        <WizardHeader
          title="Add provider"
          description={`Add an account or configure a provider on ${props.environmentLabel}.`}
        >
          <WizardSteps
            steps={steps()}
            currentStep={step()}
            summaries={summaries()}
            isStepDisabled={() => busy() || created() !== null}
            onStepChange={go}
          />
        </WizardHeader>
        <WizardPanel>
          <Show when={step() === 0}>
            <div class="grid gap-2">
              <div id={`${id}-driver`} class="text-sm font-medium text-foreground">
                Provider
              </div>
              <DriverGrid
                labelledBy={`${id}-driver`}
                options={offer().Featured}
                value={driver()}
                disabled={busy()}
                onPick={pick}
              />
              <AccountsNote driver={driver()} providers={props.config.providers} />
              <Show when={offersChatGpt()}>
                <Button
                  variant="ghost-muted"
                  size="xs"
                  class="w-fit"
                  disabled={busy()}
                  onClick={() => setAddsChatGpt(true)}
                >
                  Connect a ChatGPT account instead
                </Button>
              </Show>
            </div>
            <Show when={offer().More.length > 0 || offer().Acp}>
              <Collapsible open={showsMore()} onOpenChange={setShowsMore}>
                <div class="flex pt-2">
                  <CollapsibleTrigger
                    class={buttonVariants({ variant: "ghost-muted", size: "xs" })}
                  >
                    {showsMore() ? "Show less" : "Show more"}
                    <ChevronDown
                      aria-hidden="true"
                      class={`size-3.5 transition-transform ${showsMore() ? "rotate-180" : ""}`}
                    />
                  </CollapsibleTrigger>
                </div>
                <CollapsiblePanel animate={false}>
                  <div class="space-y-4 px-px pt-4">
                    <Show when={offer().More.length > 0}>
                      <DriverGrid
                        label="More providers"
                        options={offer().More}
                        value={driver()}
                        disabled={busy()}
                        onPick={pick}
                      />
                    </Show>
                    <Show when={offer().Acp}>
                      <div class="flex items-center gap-3 text-xs text-muted-foreground">
                        <div aria-hidden="true" class="flex-1 border-t border-border/70" />
                        <span>Or choose from ACP Registry</span>
                        <div aria-hidden="true" class="flex-1 border-t border-border/70" />
                      </div>
                      <Show
                        when={isAcp() && manual()}
                        fallback={
                          <AcpRegistrySearch
                            query={query()}
                            agents={registryState().Agents}
                            searching={searching()}
                            error={registryState().Error}
                            preparing={registryState().Preparing}
                            canAdd={!saving()}
                            isAdded={(agentId) => hasRegistryAgent(props.config.settings, agentId)}
                            onType={type}
                            onSearch={() =>
                              void dispatch(searchAcpRegistry, registry, query(), false)
                            }
                            onAdd={(chosen) => void prepare(chosen)}
                            onManual={() => chooseAcp({ Agent: null, Label: "", Config: {} })}
                            onLocal={() =>
                              chooseAcp({
                                Agent: null,
                                Label: "Local ACP",
                                Config: { source: "local", commandArgs: [] },
                              })
                            }
                          />
                        }
                      >
                        <div class="grid gap-4">
                          <div class="flex items-start justify-between gap-3">
                            <div>
                              <h3 class="m-0 text-sm font-medium text-foreground">
                                {source() === "local" ? "Local ACP command" : "Enter manually"}
                              </h3>
                              <p class="mx-0 mt-0.5 mb-0 text-xs text-muted-foreground">
                                {source() === "local"
                                  ? `Run an installed ACP executable on ${props.environmentLabel}.`
                                  : "Enter an official registry ID and any local executable or auth override."}
                              </p>
                            </div>
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setManual(false);
                                setAttempted(false);
                              }}
                            >
                              Search registry
                            </Button>
                          </div>
                          <div class={ROWS}>
                            {form(`${id}-manual`)}
                            <Show when={source() === "local"}>
                              <VariablesRow
                                variables={variables()}
                                locks={null}
                                sources={sources()}
                                onSave={setVariables}
                              />
                            </Show>
                          </div>
                        </div>
                      </Show>
                      <Show when={shownError("Selection")}>
                        {(error) => (
                          <p id={`${id}-selection-error`} role="alert" class={ERROR}>
                            {error()}
                          </p>
                        )}
                      </Show>
                    </Show>
                  </div>
                </CollapsiblePanel>
              </Collapsible>
            </Show>
          </Show>

          <Show when={step() === IDENTITY_STEP}>
            <Show when={isAcp() && source() === "search" ? agent() : null}>
              {(chosen) => <ChosenAgent agent={chosen()} />}
            </Show>
            <div class={ROWS}>
              <SettingsRowFrame
                title={<label for={`${id}-label`}>Label</label>}
                description={<span id={`${id}-label-help`}>Shown in the provider list.</span>}
                control={
                  <Input
                    id={`${id}-label`}
                    size="sm"
                    class="w-full md:w-56"
                    aria-describedby={`${id}-label-help`}
                    placeholder="e.g. Work"
                    value={identity().Label}
                    onInput={(event) => identify({ Label: event.currentTarget.value })}
                    onKeyDown={onEnter}
                  />
                }
              />
              <SettingsRowFrame
                title={<label for={`${id}-id`}>Instance ID</label>}
                description={
                  <>
                    <span id={`${id}-id-help`}>Letters, digits, '-', or '_'.</span>
                    <Show when={shownError("InstanceId")}>
                      {(error) => (
                        <span
                          id={`${id}-id-error`}
                          role="alert"
                          class="mt-0.5 block text-destructive"
                        >
                          {error()}
                        </span>
                      )}
                    </Show>
                  </>
                }
                control={
                  <Input
                    id={`${id}-id`}
                    size="sm"
                    class="w-full md:w-56"
                    spellcheck="false"
                    autocapitalize="off"
                    autocomplete="off"
                    aria-describedby={
                      shownError("InstanceId") === null
                        ? `${id}-id-help`
                        : `${id}-id-help ${id}-id-error`
                    }
                    aria-invalid={shownError("InstanceId") === null ? undefined : "true"}
                    placeholder={`${driver()}_work`}
                    value={instanceId()}
                    onInput={(event) => identify({ InstanceId: event.currentTarget.value })}
                    onKeyDown={onEnter}
                  />
                }
              />
              <SettingsRowFrame
                title="Accent color"
                description="Optional marker shown in the picker."
                control={
                  <AccentPicker
                    name={identity().Label || label()}
                    value={identity().Accent || undefined}
                    onCommit={(color) => {
                      identify({ Accent: color });
                      return Promise.resolve(true);
                    }}
                  />
                }
              />
            </div>
          </Show>

          <Show when={created()}>
            {(instanceId) => (
              <div class={ROWS}>
                <InstanceSetup config={props.config} instanceId={instanceId()} onEdit={edit} />
              </div>
            )}
          </Show>
          <Show when={step() === CONFIG_STEP && created() === null}>
            <Show
              when={definition() !== undefined && hasProviderFields(definition()!)}
              fallback={
                <p class="m-0 text-sm text-muted-foreground">
                  This driver has no required configuration. You can add the instance now.
                </p>
              }
            >
              <div class={ROWS}>{form(`${id}-config`)}</div>
            </Show>
          </Show>
          <Show when={refusal()}>
            {(reason) => (
              <p
                id={`${id}-refusal`}
                role="alert"
                class="mx-0 mt-3 mb-0 text-sm text-destructive wrap-anywhere"
              >
                Could not add provider instance. {reason()}
              </p>
            )}
          </Show>
        </WizardPanel>
        <WizardFooter>
          <Show
            when={created() === null}
            fallback={
              <Button
                size="sm"
                variant={signedIn() ? "default" : "outline"}
                onClick={() => props.onClose()}
              >
                {signedIn() ? "Done" : "Skip for now"}
              </Button>
            }
          >
            <Button
              size="sm"
              variant={step() === 0 ? "ghost-muted" : "outline"}
              disabled={busy()}
              onClick={() => (step() === 0 ? props.onClose() : go(step() - 1))}
            >
              {step() === 0 ? "Cancel" : "Back"}
            </Button>
            <Show
              when={step() === 0 && driver() === "codex"}
              fallback={
                <Button size="sm" disabled={busy()} onClick={advance}>
                  {!last()
                    ? "Next"
                    : saving()
                      ? "Adding..."
                      : signsInNext()
                        ? "Continue to sign-in"
                        : "Add instance"}
                </Button>
              }
            >
              <Button size="sm" variant="outline" disabled={busy()} onClick={() => go(1)}>
                Configure manually
              </Button>
              <Button size="sm" disabled={busy()} onClick={() => void save(true)}>
                {saving() ? "Adding..." : "Sign in to Codex"}
              </Button>
            </Show>
          </Show>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
  return (
    <Show when={addsChatGpt()} fallback={wizard()}>
      <AddChatGptDialog
        config={props.config}
        note={<AccountsNote driver="codex" providers={props.config.providers} />}
        onAdded={props.onAdded}
        onClose={props.onClose}
      />
    </Show>
  );
}

function DriverGrid(props: {
  options: readonly ProviderClientDefinition[];
  value: string;
  disabled: boolean;
  label?: string;
  labelledBy?: string;
  onPick: (driver: string) => void;
}): JSX.Element {
  return (
    <RadioGroup
      class="grid grid-cols-1 gap-3 sm:grid-cols-2"
      aria-label={props.label}
      aria-labelledby={props.labelledBy}
    >
      <For each={props.options}>
        {(option) => {
          const checked = () => props.value === option.driverKind;
          return (
            <Radio
              class={`${CARD} ${checked() ? CARD_CHECKED : CARD_UNCHECKED}`}
              checked={checked()}
              disabled={props.disabled}
              onPick={() => props.onPick(option.driverKind)}
            >
              <ProviderIcon driver={option.driverKind} size={16} />
              <span class="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                {option.label}
              </span>
              <Show when={checked()}>
                <span
                  aria-hidden="true"
                  class="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
                >
                  <Check class="size-3.5 shrink-0" />
                </span>
              </Show>
              <Show when={option.badgeLabel}>
                {(badge) => (
                  <Badge variant="warning" size="sm">
                    {badge()}
                  </Badge>
                )}
              </Show>
            </Radio>
          );
        }}
      </For>
    </RadioGroup>
  );
}

function AccountsNote(props: { driver: string; providers: IWireServerConfig["providers"] }) {
  const name = () =>
    props.providers.some(
      (provider) => provider.driver === props.driver && provider.auth.status === "authenticated",
    )
      ? ACCOUNT_DRIVERS[props.driver]
      : undefined;
  return (
    <Show when={name()}>
      {(shown) => (
        <Alert variant="info" role="note">
          <Info aria-hidden="true" />
          <AlertDescription>
            <p class="m-0">
              We do not recommend managing multiple {shown()} accounts in T3 Code.{" "}
              <a
                href={ACCOUNTS_FAQ}
                target="_blank"
                rel="noreferrer noopener"
                class="underline underline-offset-2 hover:text-foreground"
              >
                More info
              </a>
            </p>
          </AlertDescription>
        </Alert>
      )}
    </Show>
  );
}

function ChosenAgent(props: { agent: IRegistryAgent }) {
  const links = () =>
    [
      { Label: "Docs", Url: props.agent.website, About: "documentation" },
      { Label: "Source", Url: props.agent.repository, About: "source" },
    ].filter((link) => link.Url);
  return (
    <div class="mb-4 flex items-start justify-between gap-3 border-b border-border/70 pb-3">
      <div class="min-w-0">
        <p class="m-0 truncate text-sm font-medium text-foreground">{props.agent.name}</p>
        <p class="mx-0 mt-0.5 mb-0 text-xs text-muted-foreground">
          v{props.agent.version} · {props.agent.distribution}
        </p>
      </div>
      <div class="flex shrink-0 gap-2 text-2xs">
        <For each={links()}>
          {(link) => (
            <a
              class={inlineButtonVariants()}
              href={link.Url!}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`Open ${link.About} for ${props.agent.name}`}
            >
              {link.Label}
            </a>
          )}
        </For>
      </div>
    </div>
  );
}
