import {
  recentRecordingPeaks,
  recordingPeaks,
  waveformBars,
} from "@t3tools/client-runtime/voice-input";
import type { AssetResource } from "@t3tools/contracts";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import { Pause, Play, TriangleAlert, X } from "./icons";
import {
  EMPTY_MEDIA_URL,
  type IMediaUrl,
  loadMediaUrl,
  mediaFailed,
  retryMediaUrl,
} from "./markdownImage";
import { cancelDetachedMedia } from "./previewDom";
import { cleanupRef } from "./ui/cleanupRef";

const RecordingUrl = createProvider<IMediaUrl>("RecordingUrl", { component: true });

const MAX_FETCHED_SECONDS = 60;
const STEP_SECONDS = 5;

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const finite = (seconds: number) => (Number.isFinite(seconds) ? seconds : 0);

// Follows the voice branch of AudioChip in apps/web/src/components/files/AudioPreview.tsx, with
// useVoiceSource in voiceWaveform.ts and InlineAudioPreview.tsx beside it.
/** A recording with its waveform. It loads once scrolled into view and stops when it leaves the page. */
export function VoicePlayer(props: {
  name: string;
  seconds: number;
  /** The recording where this page holds its bytes; otherwise the server signs `attachmentId`. */
  heldUrl?: string | undefined;
  attachmentId?: string | undefined;
  mimeType: string;
  environmentId: string;
  /** A message that is nothing but the recording. */
  bubble?: boolean;
  onOpen?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
  /** Holds back `onRemove`; the recording still plays. */
  disabled?: boolean;
}) {
  const signed = useProvider(RecordingUrl, () => ({ ...EMPTY_MEDIA_URL }));
  const signedState = useEntity(signed);
  const dispatch = useDispatch();
  const [visible, setVisible] = createSignal(false);
  const [prepared, setPrepared] = createSignal<{
    From: string;
    Url: string;
    Peaks: number[];
  } | null>(null);
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const [playing, setPlaying] = createSignal(false);
  const [readyUrl, setReadyUrl] = createSignal<string | null>(null);
  const [duration, setDuration] = createSignal(0);
  const [elapsed, setElapsed] = createSignal(0);
  let audio: HTMLAudioElement | undefined;

  const cachedPeaks = untrack(() => recentRecordingPeaks(props.name));
  const resource = (): AssetResource | null =>
    props.attachmentId === undefined
      ? null
      : {
          _tag: "attachment",
          attachmentId: props.attachmentId,
          fileName: props.name,
          mimeType: props.mimeType,
          disposition: "inline",
        };
  const sign = (action: typeof loadMediaUrl) => {
    const wanted = untrack(resource);
    if (wanted !== null) {
      void dispatch(
        action,
        signed,
        untrack(() => props.environmentId),
        wanted,
      );
    }
  };
  const address = () => props.heldUrl ?? signedState().Url;
  const drawsPeaks = () => cachedPeaks === undefined && !props.name.endsWith(".m4a");
  /** A signed recording short enough to read whole, which is then played from those bytes. */
  const fetched = () =>
    props.heldUrl === undefined && drawsPeaks() && props.seconds <= MAX_FETCHED_SECONDS;
  const ready = () => {
    const held = prepared();
    return held !== null && held.From === address() ? held : null;
  };
  const src = () => ready()?.Url ?? (fetched() ? null : address());
  const peaks = () => cachedPeaks ?? ready()?.Peaks;
  const failed = () => signedState().Failed || (src() !== null && failedUrl() === src());

  createEffect(
    () =>
      visible() && drawsPeaks() && (props.heldUrl !== undefined || fetched()) ? address() : null,
    (from) => {
      if (from === null) return;
      const held = untrack(() => props.heldUrl !== undefined);
      const controller = new AbortController();
      let made: string | undefined;
      const read = async () => {
        const response = await fetch(from, { signal: controller.signal });
        if (!response.ok) throw new Error("Audio unavailable");
        const blob = await response.blob();
        const levels = recordingPeaks(await blob.arrayBuffer());
        if (controller.signal.aborted) return;
        if (!held) made = URL.createObjectURL(blob);
        setPrepared({ From: from, Url: made ?? from, Peaks: levels });
      };
      read().catch(() => {
        if (!controller.signal.aborted) setPrepared({ From: from, Url: from, Peaks: [] });
      });
      return () => {
        controller.abort();
        if (made !== undefined) URL.revokeObjectURL(made);
      };
    },
  );

  const fail = () => {
    setPlaying(false);
    const shown = src();
    const wanted = resource();
    if (wanted !== null && props.heldUrl === undefined && shown === address()) {
      void dispatch(mediaFailed, signed, props.environmentId, wanted);
    } else setFailedUrl(shown);
  };
  const retry = () => {
    setFailedUrl(null);
    if (props.heldUrl === undefined) sign(retryMediaUrl);
  };
  const open = () => props.onOpen ?? (failed() ? retry : undefined);
  const toggle = () => {
    if (failed()) {
      open()?.();
      return;
    }
    const element = audio;
    if (element === undefined) return;
    if (!element.paused) {
      element.pause();
      return;
    }
    element.play().catch((error: unknown) => {
      // A recording that can't load also fires `error`, which reports it.
      if (element.error !== null) return;
      if (!(error instanceof DOMException && error.name === "AbortError")) fail();
    });
  };

  const total = () => duration() || props.seconds;
  const position = () => (elapsed() >= total() && !playing() ? 0 : elapsed());
  const seek = (seconds: number) => {
    if (audio === undefined) return;
    audio.currentTime = seconds;
    setElapsed(audio.currentTime);
  };
  const layout = () =>
    props.bubble
      ? "w-60 bg-message-action py-2 pr-4 pl-2 text-message-action-foreground"
      : props.onRemove !== undefined
        ? "w-60 bg-info/10 py-1 pr-1.5 pl-1 text-info-foreground"
        : "w-full min-w-48 max-w-72";

  return (
    <span
      ref={cleanupRef((container: HTMLSpanElement) => {
        const observer = new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer.disconnect();
          setVisible(true);
          if (untrack(() => props.heldUrl) === undefined) sign(loadMediaUrl);
        });
        observer.observe(container);
        return () => observer.disconnect();
      })}
      dir="ltr"
      data-voice-player
      class={`inline-flex max-w-full items-center gap-2.5 rounded-full align-middle font-medium select-none ${layout()}`}
    >
      <Show when={visible() && !failed() ? src() : null}>
        {(url) => (
          <audio
            ref={cleanupRef((element: HTMLAudioElement) => {
              audio = element;
              return () => {
                if (audio === element) audio = undefined;
                cancelDetachedMedia(element);
              };
            })}
            hidden
            preload="metadata"
            src={url()}
            aria-label={props.name}
            onLoadedMetadata={(event) => {
              setReadyUrl(url());
              setDuration(finite(event.currentTarget.duration));
            }}
            onDurationChange={(event) => setDuration(finite(event.currentTarget.duration))}
            onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={fail}
          />
        )}
      </Show>
      <button
        type="button"
        // Not held back until the sound has loaded: iOS may load nothing before the first tap.
        disabled={!failed() && (!visible() || src() === null)}
        onClick={toggle}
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
          disabled={failed() || src() === null || readyUrl() !== src()}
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
            seek(Math.max(0, Math.min(total(), position() + delta)));
          }}
          onInput={(event) => seek(event.currentTarget.valueAsNumber)}
        />
      </span>
      <button
        type="button"
        onClick={() => {
          audio?.pause();
          open()?.();
        }}
        disabled={open() === undefined}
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
