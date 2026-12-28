import { Match, Show, Switch } from "solid-js";

import { clock, createAudioPlayer, type ISound } from "./audioPlayer";
import { CONTEXT_CHIP_LABEL } from "./ContextChip";
import { Pause, Play, TriangleAlert } from "./icons";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { Spinner } from "./ui/Spinner";

// Follows AudioChip in apps/web/src/components/files/AudioPreview.tsx.
/** A sound file that plays in place, with its name opening it. */
export function AudioChip(
  props: ISound & {
    /** A message that is nothing but sound files. */
    bubble?: boolean;
  },
) {
  const player = createAudioPlayer(props);
  const { failed, playing, elapsed, duration } = player;
  const loading = () => !player.playable();
  const time = () => {
    if (failed()) return "Unavailable";
    if (!player.ready()) return "...";
    if (duration() === 0) return clock(elapsed());
    return elapsed() > 0 || playing()
      ? `${clock(elapsed())} / ${clock(duration())}`
      : clock(duration());
  };
  const action = () => {
    if (failed()) return `Audio unavailable. ${props.onOpen ? "Open" : "Retry"} ${props.name}`;
    if (loading()) return `Loading ${props.name}`;
    return `${playing() ? "Pause" : "Play"} ${props.name}`;
  };
  return (
    <span
      ref={player.container}
      data-audio-chip
      data-tip={failed() ? "Audio unavailable. Open the file or retry playback." : props.name}
      class={`relative isolate inline-flex max-w-full items-center overflow-hidden font-medium leading-[normal] [&_svg]:size-[1em] [&_svg]:shrink-0 ${
        props.bubble
          ? "w-64 gap-2 rounded-2xl bg-message px-3 py-2 text-sm text-message-foreground"
          : `gap-[0.2em] rounded-sm ${failed() ? "text-destructive-foreground" : "text-(--file-link)"}`
      }`}
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-0 left-0 -z-10 bg-(--file-link)/17"
        style={{
          width: `${duration() > 0 ? Math.min(100, (elapsed() / duration()) * 100) : 0}%`,
        }}
      />
      {player.element()}
      <button
        type="button"
        class="inline-flex size-[1em] shrink-0 cursor-pointer items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-current disabled:cursor-default pointer-coarse:after:absolute pointer-coarse:after:inset-y-0 pointer-coarse:after:left-0 pointer-coarse:after:w-7"
        aria-label={action()}
        disabled={loading()}
        onClick={player.toggle}
      >
        <Switch fallback={<Play />}>
          <Match when={failed()}>
            <TriangleAlert />
          </Match>
          <Match when={loading()}>
            <Spinner aria-hidden="true" />
          </Match>
          <Match when={playing()}>
            <Pause />
          </Match>
        </Switch>
      </button>
      <Show
        when={player.open()}
        fallback={
          <span dir="ltr" class="max-w-72 min-w-0 self-baseline">
            <MiddleTruncate value={props.name} />
          </span>
        }
      >
        {(open) => (
          <button
            type="button"
            dir="ltr"
            class={`group/chip min-w-0 cursor-pointer self-baseline rounded-sm text-left focus-visible:outline-2 focus-visible:outline-current ${props.bubble ? "flex-1" : "max-w-72"}`}
            aria-label={`${failed() && !props.onOpen ? "Retry" : "Preview"} ${props.name}`}
            onClick={() => {
              player.pause();
              open()();
            }}
          >
            <span class={CONTEXT_CHIP_LABEL}>
              <MiddleTruncate value={props.name} />
            </span>
          </button>
        )}
      </Show>
      <span dir="ltr" class="shrink-0 self-baseline text-3xs tabular-nums">
        {time()}
      </span>
    </span>
  );
}
