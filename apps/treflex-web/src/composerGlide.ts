// Follows apps/web/src/components/chat/useDraftHeroLayoutTransition.ts.
import { createEffect, onCleanup, onSettled, untrack } from "solid-js";

import { focusComposerAtEnd } from "./composerFocus";

const EASING = "cubic-bezier(0.4, 0, 0.2, 1)";

/** A box that was still gliding down, or held the caret, as its new thread turned into a thread. */
interface IHandedOver {
  ThreadId: string;
  /** Where the box glides from, on screen. */
  From: number;
  StartedAt: number;
  Focused: boolean;
}

let handedOver: IHandedOver | null = null;

const boxTop = (lane: HTMLElement | undefined): number | null =>
  lane?.querySelector("[data-chat-composer-form]")?.getBoundingClientRect().top ?? null;

function glide(lane: HTMLElement, from: number, duration: number, elapsed = 0): Animation | null {
  const to = boxTop(lane);
  const left = duration - elapsed;
  if (to === null || left <= 0 || Math.abs(from - to) < 0.5) return null;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const animation = lane.animate(
    [{ transform: `translateY(${from - to}px)` }, { transform: "translateY(0)" }],
    { duration, easing: EASING },
  );
  animation.currentTime = elapsed;
  return animation;
}

/** Glides a new thread's message box between the middle of the page and its foot. */
export function createComposerGlide(options: {
  lane: () => HTMLElement | undefined;
  centred: () => boolean;
  threadId: () => string;
  duration: () => number;
}) {
  let running: Animation | null = null;
  let started: { From: number; At: number } | null = null;
  let focused = false;
  const threadId = untrack(options.threadId);
  // The first half runs before the page changes, so its measure is where the box was.
  createEffect(
    () => ({ Centred: options.centred(), Top: untrack(() => boxTop(options.lane())) }),
    ({ Centred, Top }, previous) => {
      const lane = options.lane();
      if (previous === undefined || previous.Centred === Centred || Top === null || !lane) return;
      running?.cancel();
      started = Centred ? null : { From: Top, At: performance.now() };
      running = glide(lane, Top, untrack(options.duration));
    },
  );
  onSettled(() => {
    const lane = options.lane();
    if (lane === undefined) return;
    const follow = () => (focused = lane.contains(document.activeElement));
    // Removing the box also blurs it, so the check waits to see whether it's still there.
    const leave = () =>
      queueMicrotask(() => {
        if (lane.isConnected) follow();
      });
    lane.addEventListener("focusin", follow);
    lane.addEventListener("focusout", leave);
    return () => {
      lane.removeEventListener("focusin", follow);
      lane.removeEventListener("focusout", leave);
    };
  });
  onCleanup(() => {
    handedOver =
      started === null
        ? null
        : { ThreadId: threadId, From: started.From, StartedAt: started.At, Focused: focused };
  });
}

/** Carries on, in the thread's own message box, what its new thread's box was doing as it was sent. */
export function resumeComposerGlide(threadId: string, lane: HTMLElement, duration: number): void {
  const held = handedOver;
  handedOver = null;
  if (held?.ThreadId !== threadId) return;
  glide(lane, held.From, duration, performance.now() - held.StartedAt);
  if (held.Focused) focusComposerAtEnd(threadId);
}
