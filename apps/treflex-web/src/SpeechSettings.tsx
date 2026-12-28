// Follows the language, dictionary, cleanup and engine rows of
// apps/web/src/components/settings/VoiceSettingsPanel.tsx, and SpeechLanguageSelect.tsx beside it.
import { speechLanguageLabel } from "@t3tools/client-runtime/speech-model-search";
import {
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  type EnvironmentSpeechStatus,
  type SpeechAcceleration,
  type SpeechCustomWords,
  type SpeechModelUnloadTimeout,
} from "@t3tools/contracts";
import { cloudSpeechLanguages, effectiveSpeechLanguage } from "@t3tools/shared/speech";
import { For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { AdvancedSettings } from "./AdvancedSettings";
import Dictation, { setCleanup } from "./Dictation";
import { DictionaryEditor } from "./DictionaryEditor";
import Environment from "./Environment";
import type { IWireClientSettings } from "./Infrastructure/settings";
import { ModelSetting } from "./ModelSetting";
import { saveServerSettings, writeSetting } from "./Settings";
import { SettingsRowFrame } from "./SettingsView";
import { SpeechModelBrowser } from "./SpeechModelBrowser";
import { Button } from "./ui/Button";
import { DraftInput } from "./ui/DraftInput";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Switch } from "./ui/Switch";
import { Textarea } from "./ui/Textarea";
import { changeEngine, followMemory, SpeechMemory } from "./VoiceModels";

const LOCALE = "en";
const rowSelect = "w-full md:w-auto md:min-w-44";

type ISupported = Extract<EnvironmentSpeechStatus, { supported: true }>;
type ILanguages = Pick<ISupported, "languages" | "supportsLanguageDetection">;

function useClientSettings() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  return {
    settings: () => environmentState().Local.ClientSettings,
    save: (Patch: Partial<IWireClientSettings>) =>
      void dispatch(writeSetting, environment, { Store: "client", Patch }),
  };
}

/** The server's transcriber as last read, or null until it's read and where there isn't one. */
function useTranscriber() {
  const voiceState = useEntity(useProvider(Dictation));
  return () => {
    const status = voiceState().Status;
    return status?.supported === true ? status : null;
  };
}

const byLabel = (left: string, right: string) =>
  speechLanguageLabel(left, LOCALE).localeCompare(speechLanguageLabel(right, LOCALE), LOCALE);

/** What the picker shows, and the language asked for where the model doesn't have it. */
export function languageChoice(model: ILanguages | null, asked: string) {
  const languages = model?.languages ?? [];
  const used =
    model === null
      ? asked
      : effectiveSpeechLanguage(
          { languages, supportsLanguageDetection: model.supportsLanguageDetection ?? false },
          asked,
        );
  const label = used === "auto" ? "Auto-detect" : speechLanguageLabel(used, LOCALE);
  const Missing =
    asked !== "auto" && asked !== used ? `${speechLanguageLabel(asked, LOCALE)} unavailable` : null;
  if (Missing !== null) return { Label: `${label} (${Missing})`, Missing };
  return { Label: asked === "auto" && used !== "auto" ? `Auto (${label})` : label, Missing };
}

export function LanguageRow() {
  const voiceState = useEntity(useProvider(Dictation));
  const transcriber = useTranscriber();
  return (
    <Show when={voiceState().Status?.supported !== false}>
      <LanguageSelectRow
        model={transcriber()}
        description={
          transcriber() === null
            ? "Checking which languages the model supports…"
            : transcriber()!.supportsLanguageDetection
              ? `${transcriber()!.model} detects the language automatically.`
              : `${transcriber()!.model} uses one fixed language.`
        }
      />
    </Show>
  );
}

export const CloudLanguageRow = () => (
  <LanguageSelectRow
    model={cloudSpeechLanguages}
    description="The provider detects your language automatically."
  />
);

function LanguageSelectRow(props: { model: ILanguages | null; description: string }) {
  const client = useClientSettings();
  const asked = () => client.settings()?.speechLanguage ?? "auto";
  const choice = () => languageChoice(props.model, asked());
  return (
    <SettingsRowFrame
      settingId="speechLanguage"
      title="Language"
      description={props.description}
      control={
        <Select
          value={asked()}
          disabled={props.model === null}
          onValueChange={(value) => client.save({ speechLanguage: value })}
        >
          <SelectTrigger
            size="sm"
            class={`${rowSelect} md:max-w-64`}
            aria-label="Transcription language"
          >
            <SelectValue>{choice().Label}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="auto">Auto</SelectItem>
            <Show when={choice().Missing}>
              {(missing) => (
                <SelectItem value={asked()} disabled>
                  {missing()}
                </SelectItem>
              )}
            </Show>
            <For each={[...(props.model?.languages ?? [])].sort(byLabel)}>
              {(code) => <SelectItem value={code}>{speechLanguageLabel(code, LOCALE)}</SelectItem>}
            </For>
          </SelectPopup>
        </Select>
      }
    />
  );
}

export function DictionaryRows() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const client = useClientSettings();
  return (
    <>
      <SettingsRowFrame
        settingId="speechDictionary"
        title="Your dictionary"
        description="Names and terms to spell your way, saved on this device."
      >
        <DictionaryEditor
          label="dictionary"
          words={client.settings()?.speechCustomWords ?? []}
          onChange={(words) => client.save({ speechCustomWords: words })}
        />
      </SettingsRowFrame>
      <Show when={environmentState().Replica.Config}>
        {(config) => (
          <SettingsRowFrame
            settingId="speechSharedDictionary"
            title="Shared dictionary"
            description="Used by everyone who dictates on this environment. A project can have its own in Projects."
          >
            <DictionaryEditor
              label="shared dictionary"
              words={config().settings.speechProjectCustomWords as SpeechCustomWords}
              onChange={(words) =>
                void dispatch(saveServerSettings, environment, { speechProjectCustomWords: words })
              }
            />
          </SettingsRowFrame>
        )}
      </Show>
    </>
  );
}

export function CleanupRows() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const client = useClientSettings();
  const cleansUp = () => environmentState().Local.Preferences.CleanupGrant !== null;
  const prompt = () =>
    client.settings()?.speechPostProcessingPrompt ?? { mode: "default", customInstructions: "" };
  const custom = () => prompt().mode === "custom";
  return (
    <>
      <SettingsRowFrame
        settingId="speechCleanup"
        title="Clean up transcripts"
        description="Off by default. Sends the transcript and nearby draft text, never audio, to the cleanup model."
        control={
          <Switch
            checked={cleansUp()}
            aria-label="Clean up transcripts"
            onCheckedChange={(on) => void dispatch(setCleanup, environment, on)}
          />
        }
      />
      <Show when={cleansUp()}>
        <SettingsRowFrame
          title="Instructions"
          description={
            custom()
              ? "Your own instructions for cleanup."
              : "Fix punctuation, numbers, lists, and spoken corrections."
          }
          control={
            <Select
              value={prompt().mode}
              onValueChange={(mode) => {
                const own = prompt().customInstructions;
                client.save({
                  speechPostProcessingPrompt: {
                    mode: mode === "custom" ? "custom" : "default",
                    customInstructions:
                      mode === "custom" && own.trim() === ""
                        ? DEFAULT_SPEECH_POST_PROCESSING_PROMPT
                        : own,
                  },
                });
              }}
            >
              <SelectTrigger size="sm" class={rowSelect} aria-label="Cleanup instructions">
                <SelectValue>{custom() ? "Custom" : "Built-in"}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="default">Built-in</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectPopup>
            </Select>
          }
        >
          <Show when={custom()}>
            <div class="mt-3 max-w-2xl pb-3.5">
              <Textarea
                aria-label="Custom cleanup instructions"
                maxlength={10_000}
                value={prompt().customInstructions}
                onInput={(event) =>
                  client.save({
                    speechPostProcessingPrompt: {
                      mode: "custom",
                      customInstructions: event.currentTarget.value,
                    },
                  })
                }
              />
            </div>
          </Show>
        </SettingsRowFrame>
        <SettingsRowFrame
          settingId="speechCleanupModel"
          title="Cleanup model"
          description="Model for transcript cleanup, such as a cheaper or faster one. When disabled, use the text generation model configured for this environment."
          control={
            <ModelSetting settingKey="speechPostProcessingModelSelection" title="Cleanup model" />
          }
        />
        <SettingsRowFrame
          settingId="speechCorrectionWord"
          title="Correction cue"
          description="The phrase you say to fix a mistake, like “scratch that”."
          control={
            <DraftInput
              size="sm"
              class="w-full sm:w-40"
              maxlength={50}
              placeholder="sorry"
              aria-label="Correction cue"
              value={client.settings()?.speechCorrectionWord ?? ""}
              onCommit={(cue) => client.save({ speechCorrectionWord: cue.trim() })}
            />
          }
        />
      </Show>
    </>
  );
}

const UNLOAD_LABELS: Record<SpeechModelUnloadTimeout, string> = {
  never: "Never",
  immediately: "Immediately",
  min_2: "After 2 minutes",
  min_5: "After 5 minutes",
  min_10: "After 10 minutes",
  min_15: "After 15 minutes",
  hour_1: "After 1 hour",
};

function hardwareLabel({ acceleration, gpuDevices }: ISupported): string {
  if (acceleration === "auto") return "Auto";
  if (acceleration === "cpu") return "CPU";
  return gpuDevices.find((device) => `gpu:${device.id}` === acceleration)?.name ?? "Selected GPU";
}

/** How the server runs its model, folded away as few people need it. */
export function EngineRows() {
  const environmentState = useEntity(useProvider(Environment));
  const transcriber = useTranscriber();
  const status = () =>
    environmentState().Local.Preferences.VoiceDestination === "server" ? transcriber() : null;
  return (
    <Show when={status()}>
      {(held) => (
        <AdvancedSettings settingIds={["speechHardware", "speechUnload", "speechModels"]}>
          <HardwareRow status={held()} />
          <UnloadRow status={held()} />
          <Show when={held().modelLoadState !== undefined}>
            <MemoryRow />
          </Show>
          <SpeechModelBrowser status={held()} />
        </AdvancedSettings>
      )}
    </Show>
  );
}

function useEngine() {
  const voice = useProvider(Dictation);
  const voiceState = useEntity(voice);
  const dispatch = useDispatch();
  return {
    busy: useInFlight(changeEngine, () => voiceState()),
    change: (command: Parameters<typeof changeEngine>[1]) =>
      void dispatch(changeEngine, voice, command),
  };
}

function HardwareRow(props: { status: ISupported }) {
  const engine = useEngine();
  return (
    <SettingsRowFrame
      settingId="speechHardware"
      title="Hardware"
      description="Auto uses the environment’s GPU when it has one."
      control={
        <Select
          value={props.status.acceleration}
          disabled={engine.busy()}
          onValueChange={(value) =>
            engine.change({ Command: "acceleration", Value: value as SpeechAcceleration })
          }
        >
          <SelectTrigger size="sm" class={rowSelect} aria-label="Transcription hardware">
            <SelectValue>{hardwareLabel(props.status)}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="auto">Auto</SelectItem>
            <SelectItem value="cpu">CPU</SelectItem>
            <For each={props.status.gpuDevices}>
              {(device) => <SelectItem value={`gpu:${device.id}`}>{device.name}</SelectItem>}
            </For>
          </SelectPopup>
        </Select>
      }
    />
  );
}

function UnloadRow(props: { status: ISupported }) {
  const engine = useEngine();
  return (
    <SettingsRowFrame
      settingId="speechUnload"
      title="Unload model"
      description="Release the model’s memory on the environment after it sits idle."
      control={
        <Select
          value={props.status.modelUnloadTimeout}
          disabled={engine.busy()}
          onValueChange={(value) =>
            engine.change({ Command: "unloadTimeout", Value: value as SpeechModelUnloadTimeout })
          }
        >
          <SelectTrigger size="sm" class={rowSelect} aria-label="Unload model">
            <SelectValue>{UNLOAD_LABELS[props.status.modelUnloadTimeout]}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <For each={Object.keys(UNLOAD_LABELS) as SpeechModelUnloadTimeout[]}>
              {(timeout) => <SelectItem value={timeout}>{UNLOAD_LABELS[timeout]}</SelectItem>}
            </For>
          </SelectPopup>
        </Select>
      }
    />
  );
}

function MemoryRow() {
  const engine = useEngine();
  const dispatch = useDispatch();
  const memory = useProvider(SpeechMemory, () => ({ LoadState: undefined }));
  const memoryState = useEntity(memory);
  onSettled(() => void dispatch(followMemory, memory));
  const description = () => {
    switch (memoryState().LoadState) {
      case "busy":
        return "The speech engine is busy.";
      case "unloaded":
        return "No speech model is loaded.";
      case null:
        return "Model memory status is unavailable.";
      default:
        return "The model reloads the next time you transcribe.";
    }
  };
  return (
    <SettingsRowFrame
      title="Model memory"
      description={<span aria-live="polite">{description()}</span>}
      control={
        <Button
          variant="outline"
          size="sm"
          disabled={engine.busy() || memoryState().LoadState !== "loaded"}
          onClick={() => engine.change({ Command: "unload" })}
        >
          Unload now
        </Button>
      }
    />
  );
}
