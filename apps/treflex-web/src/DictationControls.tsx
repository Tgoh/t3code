import { MICROPHONE_PERMISSION_ERROR } from "@t3tools/client-runtime/voice-input";
import type { SpeechStreamText } from "@t3tools/contracts";
import { useResource, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";

import Dictation, {
  type IRecording,
  MISSING_MODEL,
  RETRYABLE_TRANSCRIPTIONS,
  STALE_DRAFT,
  cancelDictation,
  prewarmDictation,
  recording,
  skipCleanup,
  stopDictation,
  takesRecording,
} from "./Dictation";
import { retryDictation, showDictatedQuestion } from "./DictationFields";
import { draftShown } from "./dictationPresence";
import Environment from "./Environment";
import {
  canCaptureVoice,
  draftOwner,
  type IDictationLive,
  isPanelField,
} from "./Infrastructure/dictation";
import { Check, CircleAlert, Mic, X } from "./icons";
import { clockNow } from "./timestamps";
import { Button } from "./ui/Button";
import { Spinner } from "./ui/Spinner";
import { createMediaQuery } from "./viewport";
import { visibleThreadId } from "./checkout";
import { openView } from "./Settings";
import { selectThread } from "./Environment";
import ThreadSession from "./ThreadSession";

// iOS can fire mousedown after a prevented pointerdown, and its default blurs the prompt.
const keepFocus = (event: MouseEvent) => event.preventDefault();

const PILL = "flex min-w-0 items-center gap-1.5 rounded-full p-0.5 ring-1 ring-inset";
const PILL_SIZE = "h-9 max-w-fit grow-[1.5] basis-0 sm:h-8";
// Phones give it a row of its own, so the field's buttons stay together below it.
const PILL_COMPACT = "h-7 max-sm:order-first max-sm:basis-full sm:h-6";
const PILL_IDLE = "bg-muted/48 ring-border";
const PILL_ERROR = "bg-destructive/6 text-destructive ring-destructive/24";

const pillClass = (compact: boolean | undefined, tone: string) =>
  `${PILL} ${compact ? PILL_COMPACT : PILL_SIZE} ${tone}`;

const ERROR_LABELS: Record<string, string> = {
  [MICROPHONE_PERMISSION_ERROR]: "Mic blocked",
  "Microphone access is required for voice input.": "Mic blocked",
  "This draft is no longer available.": "Draft unavailable",
  "Another voice recording is already active.": "Already recording",
  "Voice transcription is not available.": "Voice input unavailable",
  "Voice transcription is still finishing. Try again shortly.": "Still transcribing",
  "Voice transcription is not available for this language.": "Language unsupported",
  "Could not prepare voice transcription.": "Couldn’t start",
  "Could not start voice recording.": "Couldn’t start",
  "Voice recording was interrupted.": "Recording interrupted",
  "Could not finish voice recording.": "Couldn’t finish",
  "Could not transcribe this recording.": "Transcription failed",
  "Voice transcription on this environment failed.": "Transcription failed",
  [STALE_DRAFT]: "Draft changed",
  "No speech was detected.": "No speech heard",
  "Microphone processing failed.": "Mic failed",
  "The microphone disconnected.": "Mic disconnected",
  [MISSING_MODEL]: "No model installed",
};

/** Whether the mic attaches a recording to this thread's draft instead of dictating. */
export function useAttachesRecording() {
  const session = useProvider(ThreadSession);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const takes = useSelect(takesRecording, session);
  return () => environmentState().Local.Preferences.RawAudio === true && takes();
}

/**
 * Whether this client offers voice input: a browser that captures, and either a recording to attach
 * or dictation that isn't turned off, on a server that transcribes.
 */
export function useVoiceOffered(attaches: () => boolean) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return () =>
    canCaptureVoice() &&
    (attaches() ||
      (environmentState().Local.Preferences.VoiceDestination !== "off" &&
        environmentState().Replica.Config?.environment.capabilities.voiceTranscription === true));
}

export function MicButton(props: {
  /** As small as the `xs` buttons beside a text field. */
  compact?: boolean;
  attaches: boolean;
  shortcut: string | null;
  disabled: boolean;
  onStart: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const name = () => (props.attaches ? "Record audio" : "Start voice input");
  const label = () => `${name()}${props.shortcut ? ` (${props.shortcut})` : ""}`;
  const prewarm = () => {
    if (!props.attaches) void dispatch(prewarmDictation, environment);
  };
  return (
    <Button
      variant="ghost"
      size={props.compact ? "icon-xs" : "icon-sm"}
      aria-label={name()}
      data-tip={label()}
      disabled={props.disabled}
      onPointerEnter={prewarm}
      onFocus={prewarm}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={() => props.onStart()}
    >
      <Mic />
    </Button>
  );
}

function useLive() {
  const voice = useProvider(Dictation);
  const voiceState = useEntity(voice);
  return useResource(() => voiceState(), "Voice/Dictation");
}

const BARS = Array.from({ length: 24 }, (_, index) => index);

/** A microphone's level, read each time `subscribe` says there's a new one. */
export type ILevels = Pick<IDictationLive, "level" | "subscribe">;

function DictationWaveform() {
  const live = useLive();
  return <Waveform levels={live.value()} />;
}

// The bars are written directly, so a level many times a second never reaches Solid.
export function Waveform(props: { levels: ILevels | undefined }) {
  const still = createMediaQuery("(prefers-reduced-motion: reduce)");
  const bars: HTMLSpanElement[] = [];
  const levels = BARS.map(() => 0);
  createEffect(
    () => {
      const value = props.levels;
      return value === undefined ? undefined : { value, reduced: still() };
    },
    (held) => {
      if (held === undefined) return;
      const { value, reduced } = held;
      const draw = () => {
        levels.copyWithin(0, 1);
        levels[levels.length - 1] = value.level();
        bars.forEach((bar, index) => {
          const level = levels[index] ?? 0;
          bar.style.opacity = String(0.3 + level * 0.55);
          bar.style.transform = `scaleY(${reduced ? 0.4 : Math.max(0.2, level)})`;
        });
      };
      return value.subscribe(draw);
    },
  );
  return (
    <div
      aria-hidden="true"
      class="flex h-4 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden"
    >
      <For each={BARS}>
        {(index) => (
          <span
            ref={(bar) => (bars[index] = bar)}
            class="h-full w-0.5 shrink-0 origin-center scale-y-20 rounded-full bg-foreground opacity-35 transition-[transform,opacity] duration-100 ease-out motion-reduce:transition-none"
          />
        )}
      </For>
    </div>
  );
}

const elapsedLabel = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function Elapsed(props: { startedAt: number | null }) {
  const [now, setNow] = createSignal(clockNow());
  const timer = setInterval(() => setNow(clockNow()), 500);
  onCleanup(() => clearInterval(timer));
  const seconds = () => Math.max(0, Math.floor((now() - (props.startedAt ?? now())) / 1_000));
  return (
    <span class="shrink-0 text-[12px] text-muted-foreground tabular-nums">
      {elapsedLabel(seconds())}
    </span>
  );
}

// Follows ComposerSpeechRecordingPill and VoiceInputErrorPill in apps/web/src/components/chat.
export function DictationPill(props: {
  /** As small as the `xs` buttons beside a text field. */
  compact?: boolean;
  dictation: IRecording;
  onRetry: () => void;
  /** Runs before the recording stops. */
  onFinish?: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const voice = useProvider(Dictation);
  const phase = () => props.dictation.Phase;
  const cancel = () => void dispatch(cancelDictation, voice);
  const waiting = () => {
    if (phase() === "post-processing") return "Cleaning up…";
    if (phase() !== "transcribing") return "Starting…";
    return props.dictation.Attaches ? "Saving…" : "Transcribing…";
  };
  const iconSize = () => (props.compact ? "icon-xs-pill" : "icon-sm-pill");
  return (
    <Show
      when={phase() !== "error"}
      fallback={
        <div class={pillClass(props.compact, PILL_ERROR)}>
          <Button
            variant="ghost"
            size={iconSize()}
            aria-label="Dismiss voice input error"
            data-tip="Dismiss"
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={cancel}
          >
            <X />
          </Button>
          <span
            role="status"
            aria-label={props.dictation.Error ?? "Voice input failed"}
            data-tip={props.dictation.Error ?? undefined}
            class="flex min-w-0 items-center gap-1.5 text-[13px] font-medium [&_svg]:size-3.5 [&_svg]:shrink-0"
          >
            <CircleAlert />
            <span class="truncate">
              {ERROR_LABELS[props.dictation.Error ?? ""] ?? "Voice input failed"}
            </span>
          </span>
          <Show when={props.dictation.ErrorAction} fallback={<span class="w-1.5 shrink-0" />}>
            <Button
              variant="outline"
              size={props.compact ? "xs-pill" : "sm-pill"}
              class="ms-auto"
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => {
                if (props.dictation.ErrorAction === "settings") {
                  cancel();
                  void dispatch(openView, environment, { Kind: "settings", Page: "voice" });
                } else props.onRetry();
              }}
            >
              {props.dictation.ErrorAction === "settings"
                ? "Settings"
                : RETRYABLE_TRANSCRIPTIONS.has(props.dictation.Error ?? "")
                  ? "Retry"
                  : "Record again"}
            </Button>
          </Show>
        </div>
      }
    >
      <div class={pillClass(props.compact, PILL_IDLE)}>
        <Button
          variant="ghost"
          size={iconSize()}
          aria-label="Cancel voice input"
          data-tip="Cancel voice input (Esc)"
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={cancel}
        >
          <X />
        </Button>
        <div
          class="flex min-w-0 flex-1 items-center gap-2 overflow-hidden data-[trailing=false]:pe-2.5"
          data-trailing={phase() === "recording" ? "true" : "false"}
          role="status"
          aria-live={phase() === "recording" ? "off" : "polite"}
          aria-label={phase() === "recording" ? "Recording" : waiting()}
        >
          <Show
            when={phase() === "recording"}
            fallback={
              <>
                <Spinner aria-hidden="true" size="sm" tone="muted" class="shrink-0" />
                <span class="min-w-0 truncate text-[14px] text-muted-foreground">{waiting()}</span>
              </>
            }
          >
            <span aria-hidden="true" class="size-2 shrink-0 rounded-full bg-destructive" />
            <Elapsed startedAt={props.dictation.StartedAt} />
            <div class="me-1.5 flex w-16 min-w-0 shrink grow">
              <DictationWaveform />
            </div>
          </Show>
        </div>
        <Show when={phase() === "post-processing"}>
          <Button
            variant="ghost"
            size={props.compact ? "xs-pill" : "sm-pill"}
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => void dispatch(skipCleanup, voice)}
          >
            Skip
          </Button>
        </Show>
        <Show when={phase() === "recording"}>
          <Button
            size={iconSize()}
            aria-label="Finish voice input"
            data-tip="Finish voice input"
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => {
              props.onFinish?.();
              void dispatch(stopDictation, voice);
            }}
          >
            <Check />
          </Button>
        </Show>
      </div>
    </Show>
  );
}

/** The live transcript while a streaming model listens. */
export function DictationPreview() {
  const live = useLive();
  const [preview, setPreview] = createSignal<SpeechStreamText | null>(null);
  createEffect(
    () => {
      const value = live.value();
      return value === undefined ? undefined : { value, text: value.preview() };
    },
    (held) => {
      if (held === undefined) return;
      const { value, text } = held;
      setPreview(text);
      return value.subscribe(() => setPreview(value.preview()));
    },
  );
  return (
    <Show when={preview()}>
      {(text) => (
        <div
          aria-label="Live transcription"
          class="mx-3 mb-2 flex max-h-32 flex-col-reverse overflow-y-auto rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-[14px] leading-relaxed break-words whitespace-pre-wrap"
        >
          <div>
            <span>{text().committed}</span>
            <span class="text-muted-foreground">{text().tentative}</span>
          </div>
        </div>
      )}
    </Show>
  );
}

/** Shows a recording whose draft isn't on screen, so it can be finished or returned to. */
export function DictationIndicator() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const voice = useProvider(Dictation);
  const voiceRecording = useSelect(recording, voice);
  const held = () => voiceRecording();
  const threadId = () => held().ThreadId;
  const visible = useSelect(visibleThreadId, environment);
  const panelTitle = () => {
    const field = held().Field;
    return field !== null && isPanelField(field) ? field.Title : null;
  };
  const offScreen = () => {
    const id = threadId();
    if (id === null || held().Phase === "idle") return false;
    if (panelTitle() === null && visible() !== id) return true;
    return !draftShown(draftOwner(id, held().Field));
  };
  const title = () => {
    const id = threadId();
    return id === null ? "" : (environmentState().Replica.Shell.Threads[id]?.title ?? "New thread");
  };
  const open = () => {
    void dispatch(selectThread, environment, threadId()!);
    void dispatch(showDictatedQuestion, environment);
  };
  const retry = () => void dispatch(retryDictation, environment);
  return (
    <Show when={offScreen()}>
      <div class="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+12px)] z-100 flex justify-center px-4">
        <div class="pointer-events-auto flex max-w-full items-center gap-1 rounded-full bg-popover p-0.5 shadow-lg/5 ring-1 ring-border">
          <Show
            when={panelTitle()}
            fallback={
              <Button size="sm-pill" variant="ghost" class="min-w-0 shrink" onClick={open}>
                <span class="truncate">{title()}</span>
              </Button>
            }
          >
            {(named) => (
              <span class="max-w-80 min-w-0 shrink truncate px-2.5 text-sm font-medium">
                {named()}
              </span>
            )}
          </Show>
          <DictationPill
            dictation={held()}
            onRetry={retry}
            onFinish={() => {
              // Only the thread's own composer can attach a recording.
              if (held().Attaches) open();
            }}
          />
        </div>
      </div>
    </Show>
  );
}
