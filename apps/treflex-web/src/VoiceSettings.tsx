import {
  AuthSettingsWriteScope,
  CLOUD_SPEECH_LABELS,
  CLOUD_SPEECH_PROVIDER_NAMES,
  CloudSpeechProvider,
  DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import { useInFlight, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import CloudVoiceDialog from "./CloudVoiceDialog";
import { CloudModelRow, CloudVoiceIcon } from "./CloudVoiceRows";
import Dictation from "./Dictation";
import Environment from "./Environment";
import { KeyRound } from "./icons";
import { canCaptureVoice, type IVoiceModel } from "./Infrastructure/dictation";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { CleanupRows, CloudLanguageRow, DictionaryRows, LanguageRow } from "./SpeechSettings";
import { Button } from "./ui/Button";
import {
  Select,
  SelectGroup,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "./ui/Select";
import { Switch } from "./ui/Switch";
import { cancelDownload, downloadModel, megabytes, selectModel } from "./VoiceModels";
import { setRawAudio, setVoiceDestination, startsUnasked } from "./Dictation";

const rowSelect = "w-full md:w-auto md:min-w-44";

const modelLabel = (model: IVoiceModel) =>
  `${model.name}${model.recommended ? " (recommended)" : ""}${
    model.state === "installed" ? "" : ` · ${megabytes(model.size)}`
  }`;

function modelState(model: IVoiceModel): string {
  switch (model.state) {
    case "installed":
      return model.active ? "Installed and in use." : "Installed.";
    case "downloading":
      return `Downloading… ${Math.round(((model.downloaded ?? 0) / Math.max(1, model.size)) * 100)}%`;
    case "verifying":
      return "Verifying the download…";
    case "downloadable":
      return `Not downloaded. Downloads ${megabytes(model.size)} to this server.`;
  }
}

// Follows the transcription destination, models and raw audio rows of
// apps/web/src/components/settings/VoiceSettingsPanel.tsx, for this client's one environment.
export function VoiceSetup() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const destination = () => environmentState().Local.Preferences.VoiceDestination;
  const cloud = () => {
    const held = destination();
    return held !== null && typeof held === "object" ? held : null;
  };
  const capabilities = () => environmentState().Replica.Config?.environment.capabilities;
  const unasked = useSelect(startsUnasked, environment);
  const supported = () => capabilities()?.voiceTranscription === true;
  const cloudSupported = () => capabilities()?.cloudVoiceTranscription === true;
  // The service being set up, which dictation doesn't use until its dialog says so.
  const [asked, setAsked] = createSignal<CloudSpeechProvider | null>(null);
  const chosen = () => {
    const held = destination();
    return held !== null && typeof held === "object" ? held.Provider : held;
  };
  const choose = (value: string) => {
    if (value === "server" || value === "off")
      void dispatch(setVoiceDestination, environment, value);
    else setAsked(value as CloudSpeechProvider);
  };
  const chosenLabel = () => {
    const held = cloud();
    if (held !== null) return CLOUD_SPEECH_LABELS[held.Provider];
    return destination() === "server" ? environmentState().Label : "Off";
  };
  const about = () => {
    const held = cloud();
    if (held !== null)
      return cloudSupported()
        ? `Where your speech is turned into text. ${environmentState().Label} sends your recordings to ${CLOUD_SPEECH_PROVIDER_NAMES[held.Provider]}.`
        : `${environmentState().Label} can't send audio to ${CLOUD_SPEECH_PROVIDER_NAMES[held.Provider]}. Choose another destination.`;
    if (unasked())
      return `Where your speech is turned into text. Your first dictation uses ${environmentState().Label}, so audio stays on this computer.`;
    return supported()
      ? `Where your speech is turned into text. ${environmentState().Label} transcribes it with a model on that machine; audio goes nowhere else.`
      : `${environmentState().Label} can't transcribe audio on this platform.`;
  };
  const canManageKey = () => sessionGrantsScope(environmentState().Session, AuthSettingsWriteScope);
  return (
    <SettingsSection title="Voice input">
      <SettingsRowFrame
        settingId="voiceDestination"
        title="Transcribe with"
        description={about()}
        control={
          <div class="flex w-full min-w-0 items-center gap-2 md:w-auto">
            <Select value={chosen()} onValueChange={choose}>
              <SelectTrigger size="sm" class={rowSelect} aria-label="Transcribe with">
                <SelectValue placeholder="Choose…">
                  <Show when={cloud()} fallback={chosenLabel()}>
                    {(held) => (
                      <span class="flex min-w-0 items-center gap-2">
                        <CloudVoiceIcon provider={held().Provider} />
                        <span class="truncate">{chosenLabel()}</span>
                      </span>
                    )}
                  </Show>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="server" disabled={!supported()}>
                  {environmentState().Label}
                </SelectItem>
                <SelectItem value="off">Off</SelectItem>
                <Show when={cloudSupported()}>
                  <SelectGroup label={`Cloud via ${environmentState().Label}`}>
                    <For each={CloudSpeechProvider.literals}>
                      {(provider) => (
                        <SelectItem value={provider}>
                          <span class="flex items-center gap-2">
                            <CloudVoiceIcon provider={provider} />
                            {CLOUD_SPEECH_LABELS[provider]}
                          </span>
                        </SelectItem>
                      )}
                    </For>
                  </SelectGroup>
                </Show>
              </SelectPopup>
            </Select>
            <Show when={cloudSupported() && canManageKey() && cloud()}>
              {(held) => (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Manage key"
                  data-tip="Manage key"
                  onClick={() => setAsked(held().Provider)}
                >
                  <KeyRound />
                </Button>
              )}
            </Show>
          </div>
        }
      />
      <Show when={asked()} keyed>
        {(provider) => (
          <CloudVoiceDialog
            provider={provider}
            active={cloud()?.Provider === provider}
            onClose={() => setAsked(null)}
          />
        )}
      </Show>
      <Show when={!canCaptureVoice()}>
        <SettingsRowFrame
          title="This browser can't record here"
          description="Dictation needs a secure page (HTTPS or localhost) and a browser with microphone access."
        />
      </Show>
      <Show when={destination() === "server" && supported()}>
        <ModelRow />
        <LanguageRow />
      </Show>
      <Show when={cloud()?.Provider === "openrouter" && cloudSupported()}>
        <CloudModelRow model={cloud()?.Model ?? DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL} />
      </Show>
      <Show when={cloud() !== null && cloudSupported()}>
        <CloudLanguageRow />
      </Show>
      <DictionaryRows />
      <CleanupRows />
      <SettingsRowFrame
        settingId="voiceRawAudio"
        title="Raw audio"
        description="Attach a recording instead of transcribing it when the model supports audio."
        control={
          <Switch
            checked={environmentState().Local.Preferences.RawAudio === true}
            aria-label="Raw audio"
            onCheckedChange={(on) => void dispatch(setRawAudio, environment, on)}
          />
        }
      />
    </SettingsSection>
  );
}

function ModelRow() {
  const voice = useProvider(Dictation);
  const dispatch = useDispatch();
  const voiceState = useEntity(voice);
  const [picked, setPicked] = createSignal<string | null>(null);
  const downloading = useInFlight(downloadModel, () => voiceState());
  const models = () => voiceState().Models;
  const ordered = () =>
    [...(models() ?? [])].sort(
      (a, b) =>
        Number(b.state === "installed") - Number(a.state === "installed") ||
        Number(b.recommended) - Number(a.recommended),
    );
  const active = () => models()?.find((model) => model.active) ?? null;
  const chosen = () =>
    models()?.find((model) => model.id === (picked() ?? active()?.id)) ?? ordered()[0] ?? null;
  return (
    <SettingsRowFrame
      settingId="voiceModel"
      title="Model"
      description={
        <>
          {chosen() === null ? "Loading models…" : modelState(chosen()!)}
          <Show when={chosen()?.description}>
            {(text) => <span class="mt-1 block">{text()}</span>}
          </Show>
        </>
      }
      control={
        <>
          <Select
            value={chosen()?.id ?? null}
            disabled={models() === null || downloading()}
            onValueChange={setPicked}
          >
            <SelectTrigger
              size="sm"
              class={`${rowSelect} md:max-w-64`}
              aria-label="Transcription model"
            >
              <SelectValue>{chosen() === null ? "" : modelLabel(chosen()!)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <For each={ordered()}>
                {(model) => <SelectItem value={model.id}>{modelLabel(model)}</SelectItem>}
              </For>
            </SelectPopup>
          </Select>
          <Show when={chosen()}>
            {(model) => (
              <Show
                when={model().state === "downloadable"}
                fallback={
                  <Show
                    when={model().state === "downloading"}
                    fallback={
                      <Show when={model().state === "installed" && !model().active}>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void dispatch(selectModel, voice, model().id)}
                        >
                          Use
                        </Button>
                      </Show>
                    }
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void dispatch(cancelDownload, voice, model().id)}
                    >
                      Cancel
                    </Button>
                  </Show>
                }
              >
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void dispatch(downloadModel, voice, model().id)}
                >
                  Download
                </Button>
              </Show>
            )}
          </Show>
        </>
      }
    />
  );
}
