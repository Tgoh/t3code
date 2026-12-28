import type { AssetResource } from "@t3tools/contracts";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import {
  EMPTY_MEDIA_URL,
  type IMediaUrl,
  loadMediaUrl,
  mediaFailed,
  refreshMediaUrl,
  retryMediaUrl,
} from "./markdownImage";
import { cancelDetachedMedia } from "./previewDom";
import { cleanupRef } from "./ui/cleanupRef";

const SoundUrl = createProvider<IMediaUrl>("SoundUrl", { component: true });

export interface ISound {
  name: string;
  mimeType: string;
  environmentId: string;
  /** The sound where this page holds its bytes; otherwise the server signs `attachmentId`. */
  heldUrl?: string | undefined;
  attachmentId?: string | undefined;
  /** What the server signs in place of an attachment. Fixed for the mount. */
  resource?: AssetResource | undefined;
  onOpen?: (() => void) | undefined;
}

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const finite = (seconds: number) => (Number.isFinite(seconds) ? seconds : 0);

// Follows AudioChip in apps/web/src/components/files/AudioPreview.tsx, with InlineAudioPreview.tsx
// beside it.
/**
 * One sound's address and playback. It loads once `container` is scrolled into view, and stops
 * when its element leaves the page. `source` says what to play in place of the address.
 */
export function createAudioPlayer(
  sound: ISound,
  source?: (address: string | null) => string | null,
) {
  const signed = useProvider(SoundUrl, () => ({ ...EMPTY_MEDIA_URL }));
  const signedState = useEntity(signed);
  const dispatch = useDispatch();
  const [visible, setVisible] = createSignal(false);
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const [playing, setPlaying] = createSignal(false);
  const [readyUrl, setReadyUrl] = createSignal<string | null>(null);
  const [duration, setDuration] = createSignal(0);
  const [elapsed, setElapsed] = createSignal(0);
  let audio: HTMLAudioElement | undefined;

  const resource = (): AssetResource | null =>
    sound.attachmentId === undefined
      ? (sound.resource ?? null)
      : {
          _tag: "attachment",
          attachmentId: sound.attachmentId,
          fileName: sound.name,
          mimeType: sound.mimeType,
          disposition: "inline",
        };
  const sign = (action: typeof loadMediaUrl) => {
    const wanted = untrack(resource);
    if (wanted !== null) {
      void dispatch(
        action,
        signed,
        untrack(() => sound.environmentId),
        wanted,
      );
    }
  };
  const { resource: file } = sound;
  if (file?._tag === "media-file") {
    const environmentState = useEntity(useProvider(Environment));
    createEffect(
      () => environmentState().Local.ThreadSessions[file.threadId]?.FilesRevision ?? 0,
      () => {
        if (untrack(visible))
          void dispatch(
            refreshMediaUrl,
            signed,
            untrack(() => sound.environmentId),
            file,
          );
      },
      { defer: true },
    );
  }
  const address = () => sound.heldUrl ?? signedState().Url;
  const src = () => (source === undefined ? address() : source(address()));
  const failed = () => signedState().Failed || (src() !== null && failedUrl() === src());
  const fail = () => {
    setPlaying(false);
    const shown = src();
    const wanted = resource();
    if (wanted !== null && sound.heldUrl === undefined && shown === address()) {
      void dispatch(mediaFailed, signed, sound.environmentId, wanted);
    } else setFailedUrl(shown);
  };
  const retry = () => {
    setFailedUrl(null);
    if (sound.heldUrl === undefined) sign(retryMediaUrl);
  };
  const open = () => sound.onOpen ?? (failed() ? retry : undefined);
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
      // A sound that can't load also fires `error`, which reports it.
      if (element.error !== null) return;
      if (!(error instanceof DOMException && error.name === "AbortError")) fail();
    });
  };
  const seek = (seconds: number) => {
    if (audio === undefined) return;
    audio.currentTime = seconds;
    setElapsed(audio.currentTime);
  };
  return {
    visible,
    address,
    src,
    failed,
    playing,
    duration,
    elapsed,
    ready: () => src() !== null && readyUrl() === src(),
    /** Not held back until the sound has loaded: iOS may load nothing before the first tap. */
    playable: () => failed() || (visible() && src() !== null),
    /** Opens the file, or loads a failed one again where nothing opens it. */
    open,
    toggle,
    seek,
    pause: () => audio?.pause(),
    container: cleanupRef((element: HTMLElement) => {
      const observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setVisible(true);
        if (untrack(() => sound.heldUrl) === undefined) sign(loadMediaUrl);
      });
      observer.observe(element);
      return () => observer.disconnect();
    }),
    element: () => (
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
            aria-label={sound.name}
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
    ),
  };
}
