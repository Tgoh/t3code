// Follows TextGeneratorWizard and TextGenerationTaskPicker in
// apps/web/src/components/settings/TextGeneratorsSettings.tsx.
import { createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import {
  draftedGenerator,
  GENERATOR_PRESETS,
  GENERATOR_TASKS,
  generatorBrand,
  generatorName,
  generatorPatch,
  generatorRows,
  type IGeneratorDraft,
  type IGeneratorPreset,
  type IGeneratorRow,
  needsKey,
  newGeneratorDraft,
  newGeneratorId,
  storedKey,
  textTargets,
} from "./generatorConfig";
import { GeneratorIcon } from "./GeneratorIcon";
import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireServerConfig, IWireSettingsPatch } from "./Infrastructure/settings";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { trySettings } from "./Settings";
import { type IIconOf, TaskModelPicker } from "./TaskModelPicker";
import TextGenerators, {
  checkGenerator,
  readGeneratorModels,
  testGenerator,
} from "./TextGenerators";
import { Button } from "./ui/Button";
import { Dialog, DialogClose, focusInput } from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";
import { Radio, RadioGroup } from "./ui/RadioGroup";
import { Spinner } from "./ui/Spinner";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "./ui/Wizard";

const STEPS = ["Connect", "Use it"];
const FIELD = "grid gap-1.5";
const ERROR = "m-0 text-sm text-destructive wrap-anywhere";
const UNSAVED = "The change was not saved. Try again.";
const CARD =
  "flex cursor-pointer flex-col items-center gap-2 rounded-lg border px-2 py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset disabled:cursor-default disabled:opacity-64";
const CARD_CHECKED =
  "border-primary bg-primary/5 font-medium text-foreground ring-1 ring-primary ring-inset";
const CARD_UNCHECKED =
  "border-border bg-background text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:ring-ring";

/** Checks a model API by listing its models, saves it, then offers it to each text task. */
export default function TextGeneratorWizard(props: {
  config: IWireServerConfig;
  /** Null to add one. */
  editing: IGeneratorRow | null;
  onClose: () => void;
}) {
  const id = createUniqueId();
  const environment = useProvider(Environment);
  const generators = useProvider(TextGenerators);
  const generatorsState = useEntity(generators);
  const dispatch = useDispatch();
  const secretSources = useSecretSources();
  // The dialog keeps what it opened on, as the row changes once it's saved.
  const editing = untrack(() => props.editing);
  const existing = editing?.Config ?? null;
  const [step, setStep] = createSignal(0);
  const [draft, setDraft] = createSignal(newGeneratorDraft(existing));
  const [keyValid, setKeyValid] = createSignal(true);
  const [connecting, setConnecting] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  const [savedId, setSavedId] = createSignal(editing?.Id ?? null);
  const listed = () => {
    const held = savedId();
    return held !== null && Object.hasOwn(props.config.settings.textGenerators, held);
  };
  // A new generator is saved before the config stream lists it.
  const wasListed = createMemo<boolean>((held) => held === true || listed());
  /** Someone removed it meanwhile, so saving would add it back. */
  const removed = () => savedId() !== null && wasListed() && !listed();
  const config = () => draftedGenerator(existing, draft());
  const canConnect = () => keyValid() && config() !== null && !connecting() && !removed();
  const asksUrl = () =>
    existing === null
      ? draft().Preset.Id === "custom"
      : !["openai", "anthropic", "openrouter"].includes(generatorBrand(existing));
  const name = () => {
    const held = config();
    return held === null ? draft().Preset.Label : generatorName(held);
  };
  const models = () => generatorsState().Models[savedId() ?? ""]?.List ?? [];

  const change = (next: Partial<IGeneratorDraft>) => {
    setRefusal(null);
    setDraft((held) => ({ ...held, ...next }));
  };
  const connect = async () => {
    const next = config();
    if (!canConnect() || next === null) return;
    const isNew = savedId() === null;
    const target = savedId() ?? newGeneratorId(draft().Preset, props.config);
    const fail = (reason: string) => {
      setConnecting(false);
      setRefusal(reason);
    };
    setConnecting(true);
    setRefusal(null);
    const unreachable = await dispatch(checkGenerator, generators, target, next);
    if (unreachable !== null) {
      fail(unreachable ?? UNSAVED);
      return;
    }
    if (removed()) {
      setConnecting(false);
      return;
    }
    const refused = await dispatch(
      trySettings,
      environment,
      generatorPatch(props.config, target, next, isNew),
    );
    if (refused !== null) {
      fail(refused ?? UNSAVED);
      return;
    }
    setConnecting(false);
    setSavedId(target);
    setStep(1);
    for (const row of generatorRows(props.config)) {
      if (row.Id === target || !row.Config.enabled) continue;
      void dispatch(readGeneratorModels, generators, row.Id, false);
    }
  };

  return (
    <Dialog
      keepsOnOutsidePress
      onClose={() => {
        if (!connecting()) props.onClose();
      }}
    >
      <WizardPopup initialFocus={focusInput} showCloseButton={!connecting()}>
        <WizardHeader
          title={editing === null ? "Add a text generator" : `Edit ${editing.Name}`}
          description="Writes thread titles, commit messages, and other short text without starting a coding agent. Your API key is stored on this environment."
        >
          <WizardSteps
            steps={STEPS}
            currentStep={step()}
            isStepDisabled={(index) => index > step() || connecting()}
            onStepChange={setStep}
          />
        </WizardHeader>
        <WizardPanel>
          <Show
            when={step() === 0}
            fallback={
              <div class="grid gap-4">
                <p class="m-0 text-sm text-muted-foreground">
                  {name()} is connected and lists {models().length}{" "}
                  {models().length === 1 ? "model" : "models"}. Switch any of these to it, or keep
                  what they use now.
                </p>
                <div class="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-4">
                  <For each={GENERATOR_TASKS}>
                    {(task) => <TaskRow config={props.config} task={task} />}
                  </For>
                </div>
              </div>
            }
          >
            <form
              id={`${id}-form`}
              class="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void connect();
              }}
            >
              <Show when={existing === null}>
                <div class={FIELD}>
                  <span id={`${id}-service`} class="text-sm font-medium">
                    Service
                  </span>
                  <ServiceCards
                    labelledBy={`${id}-service`}
                    value={draft().Preset}
                    disabled={connecting() || savedId() !== null}
                    onPick={(preset) => change({ Preset: preset, BaseUrl: preset.BaseUrl })}
                  />
                </div>
              </Show>
              <Show when={asksUrl()}>
                <div class={FIELD}>
                  <Label for={`${id}-url`}>Base URL</Label>
                  <Input
                    id={`${id}-url`}
                    placeholder="http://localhost:11434/v1"
                    autocapitalize="off"
                    autocomplete="off"
                    spellcheck="false"
                    disabled={connecting()}
                    value={draft().BaseUrl}
                    onInput={(event) => change({ BaseUrl: event.currentTarget.value })}
                  />
                </div>
              </Show>
              <div class={FIELD}>
                <Label for={`${id}-key`}>
                  {needsKey(existing, draft()) ? "API key" : "API key (optional)"}
                </Label>
                <SecretSourceInput
                  id={`${id}-key`}
                  size="default"
                  label="API key"
                  value={draft().Key}
                  configured={storedKey(existing) !== "" || savedId() !== null}
                  sources={secretSources()}
                  onInput={(text) => change({ Key: text })}
                  onSecretChange={(secret) => change({ Key: secret ?? "" })}
                  onValidityChange={setKeyValid}
                />
              </div>
              <div class={FIELD}>
                <Label for={`${id}-name`}>Name (optional)</Label>
                <Input
                  id={`${id}-name`}
                  placeholder={
                    editing?.Name ??
                    (draft().Preset.Id === "custom" ? "e.g. My local model" : draft().Preset.Label)
                  }
                  disabled={connecting()}
                  value={draft().Label}
                  onInput={(event) => change({ Label: event.currentTarget.value })}
                />
              </div>
              <Show when={removed()}>
                <p role="alert" class={ERROR}>
                  This text generator no longer exists.
                </p>
              </Show>
              <Show when={refusal()}>
                {(reason) => (
                  <p role="alert" class={ERROR}>
                    {reason()}
                  </p>
                )}
              </Show>
            </form>
          </Show>
        </WizardPanel>
        <WizardFooter>
          <Show
            when={step() === 0}
            fallback={
              <>
                <Button variant="ghost" class="sm:mr-auto" onClick={() => setStep(0)}>
                  Back
                </Button>
                <DialogClose
                  ref={(button: HTMLButtonElement) => queueMicrotask(() => button.focus())}
                >
                  Done
                </DialogClose>
              </>
            }
          >
            <DialogClose variant="outline" disabled={connecting()}>
              Cancel
            </DialogClose>
            <Button type="submit" form={`${id}-form`} disabled={!canConnect()}>
              <Show when={connecting()}>
                <Spinner />
              </Show>
              {connecting() ? "Connecting" : existing === null ? "Connect" : "Save and continue"}
            </Button>
          </Show>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}

function ServiceCards(props: {
  labelledBy: string;
  value: IGeneratorPreset;
  disabled: boolean;
  onPick: (preset: IGeneratorPreset) => void;
}) {
  return (
    <RadioGroup class="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-labelledby={props.labelledBy}>
      <For each={GENERATOR_PRESETS}>
        {(preset) => {
          const checked = () => props.value.Id === preset.Id;
          return (
            <Radio
              class={`${CARD} ${checked() ? CARD_CHECKED : CARD_UNCHECKED}`}
              checked={checked()}
              disabled={props.disabled}
              onPick={() => props.onPick(preset)}
            >
              <GeneratorIcon
                brand={generatorBrand({ kind: preset.Kind, baseUrl: preset.BaseUrl })}
                size={20}
              />
              {preset.Id === "custom" ? "Custom" : preset.Label}
            </Radio>
          );
        }}
      </For>
    </RadioGroup>
  );
}

type ITested = { Key: string; Error: string | null };

/** One text task's model, saved as it's picked. */
function TaskRow(props: { config: IWireServerConfig; task: (typeof GENERATOR_TASKS)[number] }) {
  const environment = useProvider(Environment);
  const generators = useProvider(TextGenerators);
  const generatorsState = useEntity(generators);
  const dispatch = useDispatch();
  const [testing, setTesting] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  const [tested, setTested] = createSignal<ITested | null>(null);
  const settings = () => props.config.settings;
  const own = () => settings()[props.task.Key] as IWireModelSelection | null;
  const selection = () => own() ?? (settings().textGenerationModelSelection as IWireModelSelection);
  const targets = createMemo(() =>
    textTargets(props.config, generatorsState().Models, selection()),
  );
  const rows = createMemo(() => generatorRows(props.config));
  // An agent would start a whole session to answer.
  const testable = () => Object.hasOwn(settings().textGenerators, selection().instanceId);
  const key = () => `${selection().instanceId}:${selection().model}`;
  const result = () => (tested()?.Key === key() ? tested() : null);
  const iconOf: IIconOf = (instanceId, surface) => {
    const row = rows().find((held) => held.Id === instanceId);
    if (row === undefined) return undefined;
    return (
      <ProviderIcon
        driver={row.Brand}
        mark={() => <GeneratorIcon brand={row.Brand} name={row.Name} size={16} />}
        badge={row.Brand === "openaiCompatible" ? undefined : targets().Badges[instanceId]}
        {...(surface === undefined ? {} : { surface })}
      />
    );
  };
  const pick = async (next: IWireModelSelection) => {
    setSaving(true);
    setRefusal(null);
    const answer = await dispatch(trySettings, environment, {
      [props.task.Key]: next,
    } as IWireSettingsPatch);
    setSaving(false);
    if (answer !== null) setRefusal(answer ?? UNSAVED);
  };
  const test = async () => {
    const { instanceId, model } = selection();
    const asked = key();
    setTesting(true);
    const error = await dispatch(testGenerator, generators, instanceId, model);
    setTesting(false);
    if (error !== undefined) setTested({ Key: asked, Error: error });
  };
  const failure = () => refusal() ?? result()?.Error;
  return (
    <>
      <div class="grid min-w-0 gap-0.5 pe-2">
        <span class="text-sm">{props.task.Label}</span>
        <Show
          when={failure()}
          fallback={
            <Show
              when={result()}
              fallback={
                <Show when={own() === null}>
                  <span class="text-xs text-muted-foreground">
                    Follows the text generation model
                  </span>
                </Show>
              }
            >
              <span role="status" class="text-xs text-muted-foreground wrap-anywhere">
                {selection().model} answered. It works.
              </span>
            </Show>
          }
        >
          {(reason) => (
            <span role="alert" class="text-xs text-destructive wrap-anywhere">
              {reason()}
            </span>
          )}
        </Show>
      </div>
      <div class="max-w-48 justify-self-end">
        <TaskModelPicker
          providers={targets().Providers}
          selection={selection()}
          disabled={saving()}
          offersOptions={false}
          iconOf={iconOf}
          onChange={(next) => void pick(next)}
        />
      </div>
      <div class="justify-self-end">
        <Show when={testable()}>
          <Button
            size="xs"
            variant="outline"
            aria-label={`Test the model for ${props.task.Label}`}
            aria-busy={testing() ? "true" : "false"}
            disabled={testing()}
            onClick={() => void test()}
          >
            <span class="relative">
              <span class={testing() ? "invisible" : undefined}>Test</span>
              <Show when={testing()}>
                <span class="absolute inset-0 flex items-center justify-center">
                  <Spinner />
                </span>
              </Show>
            </span>
          </Button>
        </Show>
      </div>
    </>
  );
}
