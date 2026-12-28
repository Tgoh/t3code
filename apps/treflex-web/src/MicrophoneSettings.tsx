// Follows the Microphone group of apps/web/src/components/settings/VoiceSettingsPanel.tsx, with
// MicrophoneOrderList.tsx and MicrophoneTest.tsx beside it. The order has step buttons, not dragging.
import {
  forgetMicrophone,
  type MicrophoneEntry,
  microphoneEntryKey,
  microphoneOrder,
  moveMicrophone,
  preferredMicrophone,
  rememberMicrophones,
} from "@t3tools/client-runtime/voice-input";
import type { VoiceShortcutMode } from "@t3tools/contracts";
import { createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { clock } from "./audioPlayer";
import { type ILevels, Waveform } from "./DictationControls";
import Environment from "./Environment";
import { ArrowDown, ArrowUp, Mic, Pause, Play, RefreshCw, RotateCcw, Square, X } from "./icons";
import { canCaptureVoice } from "./Infrastructure/dictation";
import { type IMicrophone, listMicrophones } from "./Infrastructure/microphones";
import {
  type IMicrophoneTest,
  TEST_SECONDS,
  testMicrophone,
} from "./Infrastructure/microphoneTest";
import type { IWireClientSettings } from "./Infrastructure/settings";
import { setPreferences } from "./Preferences";
import { writeSetting } from "./Settings";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Button } from "./ui/Button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

const rowSelect = "w-full md:w-auto md:min-w-44";

export function MicrophoneSettings() {
  const environmentState = useEntity(useProvider(Environment));
  return (
    <Show when={environmentState().Local.ClientSettings}>
      {(settings) => (
        <SettingsSection title="Microphone">
          <Show when={canCaptureVoice()}>
            <Microphones settings={settings()} />
          </Show>
          <ShortcutRow />
        </SettingsSection>
      )}
    </Show>
  );
}

function Microphones(props: { settings: IWireClientSettings }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const [devices, setDevices] = createSignal<IMicrophone[]>([]);
  // One just forgotten is still connected, and would come straight back as newly seen.
  const [forgotten, setForgotten] = createSignal<readonly string[]>([]);
  let asked = 0;
  const refresh = async () => {
    const ask = ++asked;
    const found = await listMicrophones();
    if (ask !== asked) return;
    setForgotten([]);
    setDevices(found);
  };
  onSettled(() => {
    void refresh();
    const media = navigator.mediaDevices;
    const changed = () => void refresh();
    media.addEventListener?.("devicechange", changed);
    return () => {
      asked = -1;
      media.removeEventListener?.("devicechange", changed);
    };
  });
  const order = createMemo(() =>
    rememberMicrophones(
      microphoneOrder(props.settings),
      devices().filter((device) => !forgotten().includes(`device:${device.deviceId}`)),
    ),
  );
  const inUse = createMemo(() => preferredMicrophone(order(), devices()));
  const save = (next: readonly MicrophoneEntry[]) =>
    void dispatch(writeSetting, environment, {
      Store: "client",
      Patch: { voiceMicrophones: [...next] },
    });
  // Ids stay hidden until the browser gives access, so what's connected is unknown before it.
  const known = () => devices().some((device) => device.deviceId !== "");
  return (
    <>
      <SettingsRowFrame
        settingId="voiceMicrophone"
        title="Microphone"
        description="Voice input uses the first connected microphone in this list."
        control={
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Refresh microphones"
            data-tip="Refresh microphones"
            onClick={() => void refresh()}
          >
            <RefreshCw />
          </Button>
        }
      >
        <ol
          aria-label="Microphones, preferred first"
          class="mx-0 mt-3 mb-3.5 list-none divide-y divide-border/60 rounded-lg border border-border/60 p-0"
        >
          <For each={order().map(microphoneEntryKey)}>
            {(key, index) => {
              const entry = () => order().find((held) => microphoneEntryKey(held) === key);
              const device = () => devices().find((held) => `device:${held.deviceId}` === key);
              const name = () => {
                const held = entry();
                if (held?.kind !== "device") return "System default";
                return held.label || device()?.label || "Saved microphone";
              };
              return (
                <li class="grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-2 py-1.5 ps-3 pe-1.5 md:grid-cols-[1rem_auto_minmax(0,1fr)_auto]">
                  <span class="text-xs tabular-nums text-muted-foreground">{index() + 1}</span>
                  <span class="col-span-2 text-sm leading-5 break-words md:col-span-1">
                    {name()}
                  </span>
                  <span class="col-start-2 flex md:col-start-auto">
                    <Show
                      when={microphoneEntryKey(inUse()) === key}
                      fallback={
                        <Show when={key !== "default" && known() && device() === undefined}>
                          <span class="text-2xs text-muted-foreground">Not connected</span>
                        </Show>
                      }
                    >
                      <span class="rounded-sm bg-success/12 px-1 text-2xs text-success-foreground">
                        In use
                      </span>
                    </Show>
                  </span>
                  <span class="flex items-center gap-0.5">
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={index() === 0}
                      aria-label={`Move ${name()} up`}
                      onClick={() => save(moveMicrophone(order(), key, -1))}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={index() === order().length - 1}
                      aria-label={`Move ${name()} down`}
                      onClick={() => save(moveMicrophone(order(), key, 1))}
                    >
                      <ArrowDown />
                    </Button>
                    <Show
                      when={key !== "default"}
                      fallback={<span aria-hidden="true" class="size-7 sm:size-6" />}
                    >
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={`Forget ${name()}`}
                        onClick={() => {
                          const next = forgetMicrophone(order(), key);
                          setForgotten((held) => [...held, key]);
                          save(next);
                        }}
                      >
                        <X />
                      </Button>
                    </Show>
                  </span>
                </li>
              );
            }}
          </For>
        </ol>
      </SettingsRowFrame>
      <MicrophoneTest
        microphone={() => {
          const held = inUse();
          return held.kind === "device" ? held.deviceId : "";
        }}
        onAccess={() => void refresh()}
      />
    </>
  );
}

type ITestPhase =
  | { Kind: "idle"; Error: string | null }
  | { Kind: "starting" }
  | { Kind: "recording" }
  | { Kind: "ready"; Url: string; Seconds: number };

const IDLE: ITestPhase = { Kind: "idle", Error: null };

function MicrophoneTest(props: { microphone: () => string; onAccess: () => void }) {
  const [phase, setPhase] = createSignal<ITestPhase>(IDLE);
  let test: IMicrophoneTest | null = null;
  let url: string | null = null;
  let level = 0;
  const listeners = new Set<() => void>();
  const levels: ILevels = {
    level: () => level,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const discard = () => {
    test?.cancel();
    test = null;
    if (url !== null) URL.revokeObjectURL(url);
    url = null;
  };
  onCleanup(discard);
  const start = () => {
    discard();
    setPhase({ Kind: "starting" });
    test = testMicrophone(props.microphone(), {
      onAccess: props.onAccess,
      onRecording: () => setPhase({ Kind: "recording" }),
      onLevel: (next) => {
        level = next;
        for (const listener of listeners) listener();
      },
      onRecorded: (recorded, seconds) => {
        url = recorded;
        setPhase({ Kind: "ready", Url: recorded, Seconds: seconds });
      },
      onFailed: (message) => setPhase({ Kind: "idle", Error: message }),
    });
  };
  const kind = () => phase().Kind;
  const error = () => {
    const held = phase();
    return held.Kind === "idle" ? held.Error : null;
  };
  const ready = () => {
    const held = phase();
    return held.Kind === "ready" ? held : null;
  };
  return (
    <SettingsRowFrame
      settingId="microphoneTest"
      title="Test microphone"
      description="Record ten seconds and play it back. The audio stays on this device."
      control={
        <Show
          when={kind() === "recording" || kind() === "starting"}
          fallback={
            <Button size="sm" variant="outline" onClick={start}>
              <Show when={kind() === "ready"} fallback={<Mic />}>
                <RotateCcw />
              </Show>
              {kind() === "ready" ? "Record again" : "Record"}
            </Button>
          }
        >
          <Button
            size="sm"
            variant="outline"
            aria-label="Stop recording"
            disabled={kind() !== "recording"}
            onClick={() => test?.stop()}
          >
            <Square />
            Stop
          </Button>
        </Show>
      }
    >
      <Show when={kind() !== "idle" || error() !== null}>
        <div
          class={`mt-3 mb-3.5 flex min-h-10 items-center gap-3 rounded-lg border border-border/60 bg-muted/30 py-1 pe-1 ${
            ready() === null ? "ps-3" : "ps-1"
          }`}
        >
          <Show when={error()}>
            {(text) => (
              <p role="alert" class="m-0 min-w-0 flex-1 text-xs text-destructive">
                {text()}
              </p>
            )}
          </Show>
          <Show when={kind() === "starting"}>
            <span role="status" class="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              Opening microphone…
            </span>
          </Show>
          <Show when={kind() === "recording"}>
            <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full bg-destructive" />
            <div class="flex w-24 min-w-0">
              <Waveform levels={levels} />
            </div>
            <TestTime />
          </Show>
          <Show when={ready()} keyed>
            {(held) => <Playback url={held.Url} seconds={held.Seconds} />}
          </Show>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={kind() === "ready" ? "Discard recording" : "Cancel microphone test"}
            onClick={() => {
              discard();
              setPhase(IDLE);
            }}
          >
            <X />
          </Button>
        </div>
      </Show>
    </SettingsRowFrame>
  );
}

const time = "ms-auto shrink-0 text-xs tabular-nums text-muted-foreground";

function TestTime() {
  const [elapsed, setElapsed] = createSignal(0);
  const startedAt = performance.now();
  const timer = setInterval(
    () => setElapsed(Math.min(TEST_SECONDS, (performance.now() - startedAt) / 1_000)),
    250,
  );
  onCleanup(() => clearInterval(timer));
  return (
    <span class={time} aria-label="Recording time">
      {clock(elapsed())} / {clock(TEST_SECONDS)}
    </span>
  );
}

function Playback(props: { url: string; seconds: number }) {
  const [playing, setPlaying] = createSignal(false);
  const [position, setPosition] = createSignal(0);
  const [failed, setFailed] = createSignal(false);
  const audio = new Audio(untrack(() => props.url));
  audio.addEventListener("play", () => setPlaying(true));
  audio.addEventListener("pause", () => setPlaying(false));
  audio.addEventListener("ended", () => setPlaying(false));
  audio.addEventListener("timeupdate", () => setPosition(audio.currentTime));
  audio.addEventListener("error", () => setFailed(true));
  onCleanup(() => audio.pause());
  const toggle = () => {
    if (!audio.paused) {
      audio.pause();
      return;
    }
    setFailed(false);
    if (audio.ended) audio.currentTime = 0;
    audio.play().catch(() => setFailed(true));
  };
  const at = () => Math.min(position(), props.seconds);
  const progress = () => (props.seconds > 0 ? (at() / props.seconds) * 100 : 0);
  return (
    <>
      <Button
        size="icon-sm-pill"
        variant="outline"
        aria-label={playing() ? "Pause recording" : "Play recording"}
        onClick={toggle}
      >
        <Show when={playing()} fallback={<Play />}>
          <Pause />
        </Show>
      </Button>
      <Show
        when={!failed()}
        fallback={
          <p role="alert" class="m-0 min-w-0 flex-1 text-xs text-destructive">
            Could not play this recording. Try recording again.
          </p>
        }
      >
        <input
          type="range"
          aria-label="Recording playback position"
          min={0}
          max={props.seconds}
          step={0.01}
          value={at()}
          style={{
            background: `linear-gradient(to right, var(--primary) ${progress()}%, var(--muted) ${progress()}%)`,
          }}
          onInput={(event) => {
            const next = event.currentTarget.valueAsNumber;
            audio.currentTime = next;
            setPosition(next);
          }}
          class="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-slider-thumb]:size-2.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-moz-range-thumb]:size-2.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary"
        />
      </Show>
      <span class={time}>
        {clock(at())} / {clock(props.seconds)}
      </span>
    </>
  );
}

const SHORTCUT_MODES: Record<VoiceShortcutMode, { Label: string; Hint: string }> = {
  auto: { Label: "Auto", Hint: "Tap to toggle, hold to talk" },
  hold: { Label: "Hold", Hint: "Record while held" },
  toggle: { Label: "Toggle", Hint: "Tap to start, tap to stop" },
};

function ShortcutRow() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const mode = () => environmentState().Local.Preferences.DictationShortcut ?? "toggle";
  return (
    <SettingsRowFrame
      settingId="dictationShortcut"
      title="Dictation shortcut"
      description={`${SHORTCUT_MODES[mode()].Hint}.`}
      control={
        <Select
          value={mode()}
          onValueChange={(value) =>
            void dispatch(setPreferences, environment, {
              DictationShortcut: value as VoiceShortcutMode,
            })
          }
        >
          <SelectTrigger size="sm" class={rowSelect} aria-label="Dictation shortcut mode">
            <SelectValue>{SHORTCUT_MODES[mode()].Label}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <For each={Object.keys(SHORTCUT_MODES) as VoiceShortcutMode[]}>
              {(value) => (
                <SelectItem value={value}>
                  <span class="flex flex-col">
                    {SHORTCUT_MODES[value].Label}
                    <span class="text-xs text-muted-foreground">{SHORTCUT_MODES[value].Hint}</span>
                  </span>
                </SelectItem>
              )}
            </For>
          </SelectPopup>
        </Select>
      }
    />
  );
}
