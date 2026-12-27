import { createSignal, onCleanup, Show } from "solid-js";

import { Headphones, Pause } from "./icons";
import type { EpubNarrationCue } from "./stockFiles";
import { Button } from "./ui/Button";

// Follows apps/web/src/components/files/EpubNarration.tsx.

const ACTIVE_CLASS = "t3-epub-narration-active";
const SYNCHRONIZE_MS = 50;
/** Clips closer than this play on without a seek, which would be heard. */
const MAX_GAP_SECONDS = 0.02;

/** Plays a chapter's recorded narration, marking the passage being read in its `document`. */
export function EpubNarration(props: {
  cues: readonly EpubNarrationCue[];
  document: () => Document | null;
}) {
  const [playing, setPlaying] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let player!: HTMLAudioElement;
  let active = false;
  let index = 0;
  let request = 0;
  let marked: Element | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  const mark = (cue: EpubNarrationCue | undefined) => {
    const inner = props.document();
    const target = (cue?.anchor && inner?.getElementById(cue.anchor)) || null;
    if (target === marked) return;
    marked?.classList.remove(ACTIVE_CLASS);
    marked = target;
    if (target === null || !inner?.defaultView) return;
    target.classList.add(ACTIVE_CLASS);
    const box = target.getBoundingClientRect();
    if (box.top < 0 || box.bottom > inner.defaultView.innerHeight)
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const pause = () => {
    active = false;
    request += 1;
    player.pause();
    setPlaying(false);
  };
  const finish = () => {
    pause();
    index = 0;
    player.removeAttribute("src");
    mark(undefined);
  };
  const fail = () => {
    finish();
    setFailed(true);
  };
  const play = (cue: EpubNarrationCue, resume: boolean) => {
    request += 1;
    const command = request;
    const sameSource = player.getAttribute("src") === cue.src;
    const reload = sameSource && player.error !== null;
    const start = resume && sameSource ? player.currentTime : cue.begin;
    if (!sameSource) player.src = cue.src;
    else if (reload) player.load();
    if (!resume || !sameSource || reload) player.currentTime = start;
    void player.play().catch(() => {
      if (command === request) fail();
    });
  };
  const advance = () => {
    const previous = props.cues[index];
    index += 1;
    const next = props.cues[index];
    if (next === undefined) {
      finish();
      return;
    }
    if (
      player.ended ||
      previous?.src !== next.src ||
      previous.end === undefined ||
      Math.abs(next.begin - previous.end) > MAX_GAP_SECONDS
    )
      play(next, false);
  };
  const synchronize = () => {
    const cue = props.cues[index];
    if (!active || cue === undefined) return;
    if (!player.seeking && cue.end !== undefined && player.currentTime >= cue.end) advance();
    if (active) mark(props.cues[index]);
  };
  const stopTimer = () => clearInterval(timer);
  onCleanup(() => {
    active = false;
    request += 1;
    stopTimer();
    player.pause();
  });
  const toggle = () => {
    if (active) {
      pause();
      return;
    }
    const cue = props.cues[index];
    if (cue === undefined) return;
    setFailed(false);
    setPlaying(true);
    active = true;
    play(cue, true);
  };
  return (
    <div class="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-border/60 px-3 py-1">
      <Button size="sm" variant="outline" class="max-sm:h-11" onClick={toggle}>
        <Show when={playing()} fallback={<Headphones />}>
          <Pause />
        </Show>
        {playing() ? "Pause narration" : "Read aloud"}
      </Button>
      <Show when={failed()}>
        <span role="status" class="text-xs">
          Could not play narration.
        </span>
      </Show>
      <audio
        ref={player}
        preload="none"
        onPlaying={() => {
          stopTimer();
          synchronize();
          timer = setInterval(synchronize, SYNCHRONIZE_MS);
        }}
        onPause={stopTimer}
        onTimeUpdate={synchronize}
        onError={() => {
          if (active && player.error) fail();
        }}
        onEnded={() => {
          if (active && player.ended) advance();
        }}
      />
    </div>
  );
}
