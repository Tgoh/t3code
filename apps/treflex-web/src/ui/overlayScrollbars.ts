import { type IScrollAxis, trackScrollOverflow } from "./scrollOverflow";

const MIN_THUMB_SIZE = 16;
const SCROLL_TIMEOUT = 500;
const SCROLL_END_TIMEOUT = 100;

type IAxisName = "x" | "y";

export interface IOverflow {
  x: boolean;
  y: boolean;
}

interface IBar {
  track: HTMLElement;
  thumb: HTMLElement;
}

interface IDrag {
  axis: IAxisName;
  bar: IBar;
  pointerId: number;
  from: number;
  scroll: number;
}

const toggle = (element: HTMLElement, name: string, on: boolean) => {
  if (element.hasAttribute(name) !== on) element.toggleAttribute(name, on);
};

const trackLength = (bar: IBar, axis: IAxisName) =>
  axis === "y" ? bar.track.offsetHeight : bar.track.offsetWidth;
const thumbLength = (bar: IBar, axis: IAxisName) =>
  axis === "y" ? bar.thumb.offsetHeight : bar.thumb.offsetWidth;

/** The thumb's size and its distance from the start edge; a bounce shrinks it against the end it's pinned to. */
function thumbPlace(axis: IScrollAxis, track: number) {
  const resting = Math.max(MIN_THUMB_SIZE, Math.min(track, axis.view) * (axis.view / axis.content));
  const clamped = Math.min(Math.max(axis.scrolled, 0), axis.max);
  const past = axis.scrolled - clamped;
  const size = Math.max(MIN_THUMB_SIZE, (resting * axis.content) / (axis.content + Math.abs(past)));
  const offset = axis.max === 0 ? 0 : (clamped / axis.max) * (track - resting);
  return { size, offset: past > 0 ? offset + resting - size : offset };
}

/**
 * Base UI's ScrollArea scrollbars over a natively scrolling viewport: `data-hovering` and
 * `data-scrolling` on each bar, the thumb's size and place, dragging it, and a press or the wheel on
 * its track. `onOverflow` says which bars to render, and `attach` takes each once it's in the page.
 */
export function createOverlayScrollbars(
  root: HTMLElement,
  viewport: HTMLElement,
  options: { tabIndex?: number | undefined; onOverflow: (overflow: IOverflow) => void },
) {
  const bars: Record<IAxisName, IBar | undefined> = { x: undefined, y: undefined };
  const scrolling: Record<IAxisName, ReturnType<typeof setTimeout> | undefined> = {
    x: undefined,
    y: undefined,
  };
  const position = { x: 0, y: 0 };
  let overflow: IOverflow = { x: false, y: false };
  let measured = false;
  let hovering = false;
  let touch = false;
  let byReader = false;
  let scrollEnd: ReturnType<typeof setTimeout> | undefined;
  let drag: IDrag | null = null;

  const showState = (axis: IAxisName) => {
    const track = bars[axis]?.track;
    if (track === undefined) return;
    toggle(track, "data-hovering", hovering);
    toggle(track, "data-scrolling", scrolling[axis] !== undefined);
  };
  const setHovering = (next: boolean) => {
    if (hovering === next) return;
    hovering = next;
    showState("x");
    showState("y");
  };
  const stopScrolling = (axis: IAxisName) => {
    clearTimeout(scrolling[axis]);
    scrolling[axis] = undefined;
    showState(axis);
  };
  const startScrolling = (axis: IAxisName) => {
    clearTimeout(scrolling[axis]);
    scrolling[axis] = setTimeout(() => stopScrolling(axis), SCROLL_TIMEOUT);
    showState(axis);
  };
  const scrolledTo = (x: number, y: number) => {
    if (y !== position.y) startScrolling("y");
    if (x !== position.x) startScrolling("x");
    position.x = x;
    position.y = y;
  };

  const { remeasure, stop } = trackScrollOverflow(viewport, {
    tabIndex: options.tabIndex,
    track: {
      measure: (metrics) => {
        const over = !measured && viewport.matches(":hover");
        const places = (["x", "y"] as const).flatMap((axis) => {
          const bar = bars[axis];
          if (bar === undefined || metrics[axis].max === 0) return [];
          return [{ axis, bar, ...thumbPlace(metrics[axis], trackLength(bar, axis)) }];
        });
        return () => {
          measured = true;
          if (over) setHovering(true);
          for (const { axis, bar, size, offset } of places) {
            const { style } = bar.thumb;
            style.setProperty(axis === "y" ? "height" : "width", `${size}px`);
            style.transform =
              axis === "y"
                ? `translate3d(0,${offset}px,0)`
                : `translate3d(${metrics.rtl ? -offset : offset}px,0,0)`;
          }
          const next = { x: metrics.x.max > 0, y: metrics.y.max > 0 };
          if (next.x === overflow.x && next.y === overflow.y) return;
          overflow = next;
          options.onOverflow(next);
        };
      },
      scrolled: ({ x, y }) => {
        // iOS sends no touch event for a finger that catches a fling, so on touch every scroll counts.
        if (touch || byReader) scrolledTo(x.scrolled, y.scrolled);
        clearTimeout(scrollEnd);
        scrollEnd = setTimeout(() => (byReader = false), SCROLL_END_TIMEOUT);
      },
    },
  });

  const listening = new AbortController();
  const passive = { passive: true, signal: listening.signal };
  const onPointer = (event: PointerEvent) => {
    touch = event.pointerType === "touch";
    if (!touch) setHovering(true);
  };
  const onReader = () => (byReader = true);
  root.addEventListener("pointerenter", onPointer, passive);
  root.addEventListener("pointermove", onPointer, passive);
  root.addEventListener("pointerdown", (event) => (touch = event.pointerType === "touch"), passive);
  root.addEventListener("pointerleave", () => setHovering(false), passive);
  viewport.addEventListener("wheel", onReader, passive);
  viewport.addEventListener("pointerenter", onReader, passive);
  viewport.addEventListener("pointermove", onReader, passive);
  viewport.addEventListener("keydown", onReader, passive);

  const scrollRange = (axis: IAxisName) =>
    axis === "y"
      ? viewport.scrollHeight - viewport.clientHeight
      : viewport.scrollWidth - viewport.clientWidth;
  const scrollTo = (axis: IAxisName, value: number) => {
    if (axis === "y") viewport.scrollTop = value;
    else viewport.scrollLeft = value;
  };
  const scrollOf = (axis: IAxisName) => (axis === "y" ? viewport.scrollTop : viewport.scrollLeft);
  const isRtl = () => getComputedStyle(viewport).direction === "rtl";
  const noteScroll = () =>
    scrolledTo(isRtl() ? -viewport.scrollLeft : viewport.scrollLeft, viewport.scrollTop);

  const attach = (axis: IAxisName, track: HTMLElement, thumb: HTMLElement) => {
    const bar: IBar = { track, thumb };
    bars[axis] = bar;
    showState(axis);
    const along = (event: PointerEvent) => (axis === "y" ? event.clientY : event.clientX);
    const endDrag = (event: PointerEvent) => {
      if (drag?.pointerId !== event.pointerId) return;
      drag = null;
      stopScrolling(axis);
      if (thumb.hasPointerCapture(event.pointerId)) thumb.releasePointerCapture(event.pointerId);
    };
    const jumpTo = (event: PointerEvent): boolean => {
      const size = thumbLength(bar, axis);
      const room = trackLength(bar, axis) - size;
      if (room <= 0) return false;
      const rect = track.getBoundingClientRect();
      const ratio = (along(event) - (axis === "y" ? rect.top : rect.left) - size / 2) / room;
      const range = scrollRange(axis);
      scrollTo(axis, axis === "x" && isRtl() ? -(1 - ratio) * range : ratio * range);
      noteScroll();
      return true;
    };
    const removing = new AbortController();
    const { signal } = removing;
    track.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0) return;
        if (drag?.bar.thumb.hasPointerCapture(drag.pointerId) === true) return;
        if (event.target !== thumb && !jumpTo(event)) return;
        const { pointerId } = event;
        drag = { axis, bar, pointerId, from: along(event), scroll: scrollOf(axis) };
        thumb.setPointerCapture(pointerId);
      },
      { signal },
    );
    thumb.addEventListener(
      "pointermove",
      (event) => {
        if (drag?.pointerId !== event.pointerId) return;
        // The browser can drop the capture without a release, which would leave a hover dragging.
        if (event.buttons % 2 === 0) return endDrag(event);
        const room = trackLength(bar, axis) - thumbLength(bar, axis);
        const ratio = room <= 0 ? 0 : (along(event) - drag.from) / room;
        scrollTo(axis, drag.scroll + ratio * scrollRange(axis));
        event.preventDefault();
        startScrolling(axis);
      },
      { signal },
    );
    track.addEventListener("pointerup", endDrag, { signal });
    track.addEventListener("pointercancel", endDrag, { signal });
    // A native scrollbar's press doesn't move focus.
    track.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
    track.addEventListener(
      "wheel",
      (event) => {
        const delta = axis === "y" ? event.deltaY : event.deltaX;
        if (event.ctrlKey || delta === 0) return;
        const range = scrollRange(axis);
        const back = axis === "x" && isRtl();
        const [min, max] = back ? [-range, 0] : [0, range];
        const at = scrollOf(axis);
        if ((at <= min && delta < 0) || (at >= max && delta > 0)) return;
        event.preventDefault();
        scrollTo(axis, Math.min(max, Math.max(min, at + delta)));
        noteScroll();
      },
      { passive: false, signal },
    );
    remeasure();
    return () => {
      removing.abort();
      if (drag?.bar === bar) drag = null;
      if (bars[axis] === bar) bars[axis] = undefined;
      // The other bar runs to the corner again.
      if (!listening.signal.aborted) remeasure();
    };
  };

  return {
    attach,
    dispose: () => {
      stop();
      listening.abort();
      clearTimeout(scrollEnd);
      clearTimeout(scrolling.x);
      clearTimeout(scrolling.y);
    },
  };
}
