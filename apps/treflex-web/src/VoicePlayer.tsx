import {
  recentRecordingPeaks,
  recordingPeaks,
  waveformBars,
} from "@t3tools/client-runtime/voice-input";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";

import { clock, createAudioPlayer, type ISound } from "./audioPlayer";
import { Pause, Play, TriangleAlert, X } from "./icons";

const MAX_FETCHED_SECONDS = 60;
const STEP_SECONDS = 5;

// Follows the voice branch of AudioChip in apps/web/src/components/files/AudioPreview.tsx, with
// useVoiceSource in voiceWaveform.ts beside it.
/** A recording with its waveform. */
export function VoicePlayer(
  props: ISound & {
    seconds: number;
    /** A message that is nothing but the recording. */
    bubble?: boolean;
    onRemove?: (() => void) | undefined;
    /** Holds back `onRemove`; the recording still plays. */
    disabled?: boolean;
  },
) {
  const [prepared, setPrepared] = createSignal<{
    From: string;
    Url: string;
    Peaks: number[];
  } | null>(null);
  const cachedPeaks = untrack(() => recentRecordingPeaks(props.name));
  const drawsPeaks = () => cachedPeaks === undefined && !props.name.endsWith(".m4a");
  /** A signed recording short enough to read whole, which is then played from those bytes. */
  const fetched = () =>
    props.heldUrl === undefined && drawsPeaks() && props.seconds <= MAX_FETCHED_SECONDS;
  const read = (address: string | null) => {
    const held = prepared();
    return held !== null && held.From === address ? held : null;
  };
  const player = createAudioPlayer(
    props,
    (address) => read(address)?.Url ?? (fetched() ? null : address),
  );
  const { failed, playing } = player;
  const peaks = () => cachedPeaks ?? read(player.address())?.Peaks;

  createEffect(
    () =>
      player.visible() && drawsPeaks() && (props.heldUrl !== undefined || fetched())
        ? player.address()
        : null,
    (from) => {
      if (from === null) return;
      const held = untrack(() => props.heldUrl !== undefined);
      const controller = new AbortController();
      let made: string | undefined;
      const load = async () => {
        const response = await fetch(from, { signal: controller.signal });
        if (!response.ok) throw new Error("Audio unavailable");
        const blob = await response.blob();
        const levels = recordingPeaks(await blob.arrayBuffer());
        if (controller.signal.aborted) return;
        if (!held) made = URL.createObjectURL(blob);
        setPrepared({ From: from, Url: made ?? from, Peaks: levels });
      };
      load().catch(() => {
        if (!controller.signal.aborted) setPrepared({ From: from, Url: from, Peaks: [] });
      });
      return () => {
        controller.abort();
        if (made !== undefined) URL.revokeObjectURL(made);
      };
    },
  );

  const total = () => player.duration() || props.seconds;
  const position = () => (player.elapsed() >= total() && !playing() ? 0 : player.elapsed());
  const layout = () =>
    props.bubble
      ? "w-60 bg-message-action py-2 pr-4 pl-2 text-message-action-foreground"
      : props.onRemove !== undefined
        ? "w-60 bg-info/10 py-1 pr-1.5 pl-1 text-info-foreground"
        : "w-full min-w-48 max-w-72";

  return (
    <span
      ref={player.container}
      dir="ltr"
      data-voice-player
      class={`inline-flex max-w-full items-center gap-2.5 rounded-full align-middle font-medium select-none ${layout()}`}
    >
      {player.element()}
      <button
        type="button"
        disabled={!player.playable()}
        onClick={player.toggle}
        class={`flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform active:scale-90 disabled:cursor-default [&_svg]:size-4 ${
          props.bubble
            ? "bg-message-action-foreground text-message-action"
            : "bg-message-action text-message-action-foreground"
        }`}
        aria-label={
          failed()
            ? "Audio unavailable. Open the file or retry playback."
            : playing()
              ? "Pause recording"
              : "Play recording"
        }
      >
        <Show when={!failed()} fallback={<TriangleAlert />}>
          <Show when={playing()} fallback={<Play class="ml-0.5 fill-current" />}>
            <Pause class="fill-current" />
          </Show>
        </Show>
      </button>
      <span class="relative flex h-8 min-w-0 flex-1 items-center justify-between rounded-sm has-focus-visible:outline-2">
        <For each={waveformBars}>
          {(_bar, index) => (
            <span
              aria-hidden="true"
              class="w-[2%] max-w-[3px] rounded-full bg-current"
              style={{
                height: `${3 + (peaks()?.[index()] ?? 0) * 23}px`,
                opacity:
                  position() === 0 || index() / waveformBars.length < position() / total()
                    ? 1
                    : 0.36,
              }}
            />
          )}
        </For>
        <input
          type="range"
          aria-label="Recording playback position"
          max={total()}
          step={0.01}
          value={position()}
          disabled={failed() || !player.ready()}
          class="absolute inset-0 m-0 w-full cursor-pointer opacity-0"
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const delta =
              event.key === "ArrowRight"
                ? STEP_SECONDS
                : event.key === "ArrowLeft"
                  ? -STEP_SECONDS
                  : 0;
            if (delta === 0) return;
            event.preventDefault();
            player.seek(Math.max(0, Math.min(total(), position() + delta)));
          }}
          onInput={(event) => player.seek(event.currentTarget.valueAsNumber)}
        />
      </span>
      <button
        type="button"
        onClick={() => {
          player.pause();
          player.open()?.();
        }}
        disabled={player.open() === undefined}
        aria-label="Audio preview"
        class="shrink-0 cursor-pointer rounded-sm text-xs tabular-nums disabled:cursor-default"
      >
        {failed() ? "Unavailable" : clock(Math.max(1, Math.round(total() - position())))}
      </button>
      <Show when={props.onRemove}>
        {(remove) => (
          <button
            type="button"
            aria-label="Discard recording"
            disabled={props.disabled}
            class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-info/15 disabled:cursor-default disabled:opacity-50 [&_svg]:size-4"
            onClick={() => remove()()}
          >
            <X />
          </button>
        )}
      </Show>
    </span>
  );
}
