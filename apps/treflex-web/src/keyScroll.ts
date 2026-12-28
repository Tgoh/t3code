const KEYS = ["PageUp", "PageDown", "Home", "End"] as const;
export type IScrollKey = (typeof KEYS)[number];

// Chrome's own figures: how long its keyboard animation runs, and how far a page goes, which on a Mac
// leaves at most 40px of the last page in view.
const DURATION_MS = 150;
const PAGE_FRACTION = 0.875;
const MAC_OVERLAP_PX = 40;

export function pageStep(height: number, mac: boolean): number {
  return Math.floor(Math.max(height * PAGE_FRACTION, mac ? height - MAC_OVERLAP_PX : 0));
}

/** Where a scroll is, `at` (0 to 1) of the way through, having left at `speed` pixels a duration. */
export function easeTo(from: number, to: number, speed: number, at: number): number {
  if (at >= 1) return to;
  const square = at * at;
  const cube = square * at;
  const place =
    (2 * cube - 3 * square + 1) * from +
    (cube - 2 * square + at) * speed +
    (3 * square - 2 * cube) * to;
  return to >= from ? Math.min(place, to) : Math.max(place, to);
}

/** The plain scroll key an event is for, or null if something inside `scroller` has a use for it. */
export function scrollKeyFor(event: KeyboardEvent, scroller: Element): IScrollKey | null {
  const key = KEYS.find((held) => held === event.key);
  if (key === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return null;
  const { target } = event;
  if (!(target instanceof Element) || !scroller.contains(target)) return null;
  if (target.closest("audio, video") !== null) return null;
  const up = key === "PageUp" || key === "Home";
  for (let held = target; held !== scroller; held = held.parentElement!) {
    const range = held.scrollHeight - held.clientHeight;
    if (range <= 0) continue;
    const { overflowY, overscrollBehaviorY } = getComputedStyle(held);
    if (overflowY !== "auto" && overflowY !== "scroll") continue;
    const room = up ? held.scrollTop >= 1 : held.scrollTop <= range - 1;
    if (room || overscrollBehaviorY !== "auto") return null;
  }
  return key;
}

/** Scrolls as Chrome does for a key, but carries on through layout changes, which end Chrome's own. */
export function createKeyScroll(scroller: () => HTMLElement) {
  let frame: number | null = null;
  let target: number | (() => number) = 0;
  let from = 0;
  let started = 0;
  let speed = 0;
  let top = 0;
  let drawn = 0;
  let velocity = 0;
  const goal = () => (typeof target === "number" ? target : target());
  const stop = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  const step = (now: number) => {
    const at = Math.max(0, now - started) / DURATION_MS;
    const next = easeTo(from, goal(), speed, at);
    if (now > drawn) velocity = ((next - top) / (now - drawn)) * DURATION_MS;
    top = next;
    drawn = Math.max(drawn, now);
    scroller().scrollTop = next;
    frame = at >= 1 ? null : requestAnimationFrame(step);
  };
  return {
    /** Heads for a `scrollTop`, at the speed of any scroll under way. A function is read each frame. */
    to(next: number | (() => number)) {
      target = next;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        stop();
        scroller().scrollTop = goal();
        return;
      }
      if (frame === null) {
        top = scroller().scrollTop;
        drawn = performance.now();
        velocity = 0;
      } else cancelAnimationFrame(frame);
      from = top;
      started = drawn;
      speed = velocity;
      frame = requestAnimationFrame(step);
    },
    /** Where a scroll under way is headed. */
    target: () => (frame === null ? null : goal()),
    /** Takes in a correction that moved the scroller by `by`. */
    shift(by: number) {
      from += by;
      top += by;
      if (typeof target === "number") target += by;
    },
    stop,
  };
}
