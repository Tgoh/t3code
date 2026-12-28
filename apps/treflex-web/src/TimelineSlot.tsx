import type { JSX } from "@solidjs/web";
import { createRenderEffect, createSignal, flush, onCleanup, Show, untrack } from "solid-js";

import { cleanupRef } from "./ui/cleanupRef";

/** In heights of the view beyond its edge: a slot fills inside the first and empties past the second. */
const FILL_SCREENS = 1.5;
const EMPTY_SCREENS = 3;
const REST_MS = 200;
/** How long a refilled slot holds its old height for images and diagrams that are still loading. */
const FLOOR_MS = 3000;
const MEASURE_BUDGET_MS = 8;
const MEASURE_GAP_MS = 16;
/** A response's guessed height before any has been measured. */
const UNKNOWN_HEIGHT = 400;

const CONTROL =
  "button, a, summary, input, select, textarea, video, audio, [role=button], [role=menuitem], [role=tab]";
/** What keeps its slot drawn unused: a field to answer in, and an app showing full screen. */
const KEPT =
  "input:not([type=checkbox], [type=radio], [type=range]), textarea, [data-mcp-app-fullscreen]";

interface ISlot {
  Element: HTMLElement;
  Filled: () => boolean;
  /** Its rows go, and their height stays. */
  Empty: (height: number) => void;
  /** Draws its rows, no shorter than the height they left when `floored`. */
  Fill: (floored: boolean) => void;
  /** Lets a refilled slot take its rows' own height. */
  Settle: () => void;
}

export interface ITimelineSlots {
  /** Has the responses these rows start come into the page undrawn, at a guessed height. */
  Reserve: (rows: readonly string[]) => void;
  /** The height a response comes in undrawn at, or null for one to draw. */
  Reserved: (id: string) => number | null;
  /** Whether any height is a guess, so that places move as rows are drawn. */
  Guessing: () => boolean;
  Add: (id: string, slot: ISlot) => () => void;
  /** Draws a slot's rows. */
  Show: (id: string) => void;
  /** Notes that an empty slot's rows changed, or every slot's with no id, so their height is wrong. */
  Stale: (id?: string) => void;
  /** Looks again, once the timeline is still, at what can go and what needs measuring. */
  Rest: () => void;
}

/**
 * Takes the rows of responses far from the view out of the page, each leaving a box of the height it
 * was measured at, so nothing on screen moves. One the reader has used keeps its rows, and with them
 * whatever its components hold.
 */
export function createTimelineSlots(options: {
  scroller: () => HTMLElement;
  /** Answers, as things stand now, whether a slot has to keep its rows wherever it is. */
  keeper: () => (slot: HTMLElement, id: string) => boolean;
  /** Whether a scroll write now could be lost or stop a fling. */
  busy: () => boolean;
}): ITimelineSlots {
  const slots = new Map<string, ISlot>();
  const ids = new WeakMap<Element, string>();
  const refilled = new Map<ISlot, number>();
  const stale = new Set<ISlot>();
  const used = new WeakSet<Element>();
  const reserved = new Map<string, number>();
  const listening = new AbortController();
  let resting: ReturnType<typeof setTimeout> | undefined;
  let measuring: ReturnType<typeof setTimeout> | undefined;
  let near: IntersectionObserver | undefined;
  let far: IntersectionObserver | undefined;

  const keeper = () => {
    const keeps = options.keeper();
    return ({ Element: element }: ISlot, id: string) =>
      used.has(element) || keeps(element, id) || element.querySelector(KEPT) !== null;
  };

  // The browser moves a reader near the top down at the first layout of a shorter page, and leaves them
  // there once it's as tall as before.
  const steadily = (run: () => void) => {
    const content = slots.values().next().value?.Element.parentElement;
    if (content == null) return;
    content.style.minHeight = `${content.getBoundingClientRect().height}px`;
    run();
    content.style.minHeight = "";
  };

  // The observer reports only changes, so a slot it had to pass over is looked at again at rest.
  const sweep = (held: Iterable<[string, ISlot]> = slots) => {
    const keeps = keeper();
    const view = options.scroller().getBoundingClientRect();
    const margin = view.height * EMPTY_SCREENS;
    const leaving: [ISlot, number][] = [];
    for (const [id, slot] of held) {
      if (!slot.Filled()) continue;
      const { top, bottom, height } = slot.Element.getBoundingClientRect();
      if (bottom > view.top - margin && top < view.bottom + margin) continue;
      if (!keeps(slot, id)) leaving.push([slot, height]);
    }
    for (const [slot, height] of leaving) {
      refilled.delete(slot);
      slot.Empty(height);
    }
  };
  const dropFloors = () => {
    const now = performance.now();
    for (const [slot, since] of refilled) {
      const { style } = slot.Element;
      const floor = style.minHeight;
      const held = slot.Element.getBoundingClientRect().height;
      style.minHeight = "";
      const own = slot.Element.getBoundingClientRect().height;
      style.minHeight = floor;
      if (own < held - 1 && now - since < FLOOR_MS) continue;
      refilled.delete(slot);
      slot.Settle();
    }
  };
  // Only those reaching below the view's top: a wrong height above it moves nothing on screen, and
  // those rows take their own height when they're drawn.
  const measureStale = () => {
    clearTimeout(measuring);
    if (stale.size === 0 || options.busy()) return;
    const { top } = options.scroller().getBoundingClientRect();
    const due = [...stale]
      .map((slot) => ({ Slot: slot, Box: slot.Element.getBoundingClientRect() }))
      .filter(({ Box }) => Box.bottom > top)
      .sort((left, right) => left.Box.top - right.Box.top);
    const started = performance.now();
    const heights = new Map<ISlot, number>();
    steadily(() => {
      for (const { Slot, Box } of due) {
        Slot.Fill(false);
        flush();
        Slot.Empty(Slot.Element.getBoundingClientRect().height);
        stale.delete(Slot);
        heights.set(Slot, Box.height);
        if (performance.now() - started > MEASURE_BUDGET_MS) break;
      }
      flush();
      even(heights);
    });
    if (heights.size < due.length) measuring = setTimeout(measureStale, MEASURE_GAP_MS);
  };
  const rest = () => {
    clearTimeout(resting);
    resting = setTimeout(() => {
      if (options.busy()) {
        rest();
        return;
      }
      steadily(dropFloors);
      sweep();
      flush();
      drawNear();
      measureStale();
      if (refilled.size > 0) rest();
    }, REST_MS);
  };
  const fill = (slot: ISlot) => {
    if (slot.Filled()) return;
    const known = !stale.delete(slot);
    slot.Fill(known);
    if (known) refilled.set(slot, performance.now());
    rest();
  };
  // iOS drops a scroll write made mid-scroll, so what a guessed height was out by is taken from the
  // guesses furthest below: the rows on screen stay the same distance from the end.
  const even = (heights: ReadonlyMap<ISlot, number>) => {
    const view = options.scroller().getBoundingClientRect();
    let over = 0;
    for (const [slot, was] of heights) {
      const { bottom, height } = slot.Element.getBoundingClientRect();
      if (bottom > view.top) over += height - was;
    }
    if (over === 0) return;
    const spare = [...stale]
      .map((slot) => ({ Slot: slot, Box: slot.Element.getBoundingClientRect() }))
      .filter(({ Box }) => Box.top > view.bottom)
      .sort((left, right) => right.Box.top - left.Box.top);
    for (const { Slot, Box } of spare) {
      const height = Math.max(0, Box.height - over);
      over -= Box.height - height;
      Slot.Empty(height);
      if (over === 0) break;
    }
    flush();
  };
  const draw = (coming: readonly ISlot[]) => {
    const guessed = new Map<ISlot, number>();
    for (const slot of coming) {
      if (stale.has(slot)) guessed.set(slot, slot.Element.getBoundingClientRect().height);
      fill(slot);
    }
    if (guessed.size === 0) return;
    steadily(() => {
      flush();
      even(guessed);
    });
  };
  const drawNear = () => {
    const view = options.scroller().getBoundingClientRect();
    const margin = view.height * FILL_SCREENS;
    draw(
      [...slots.values()].filter((slot) => {
        if (slot.Filled()) return false;
        const { top, bottom } = slot.Element.getBoundingClientRect();
        return bottom > view.top - margin && top < view.bottom + margin;
      }),
    );
  };

  const use = (target: EventTarget | null) => {
    const slot = target instanceof Element ? target.closest("[data-response]") : null;
    if (slot !== null) used.add(slot);
  };
  const listen = (scroller: HTMLElement) => {
    const heard = { capture: true, passive: true, signal: listening.signal };
    let pointed: EventTarget | null = null;
    for (const type of ["pointerdown", "touchstart", "wheel", "keydown"])
      scroller.addEventListener(type, (event) => (pointed = event.target), heard);
    scroller.addEventListener(
      "click",
      ({ target }) => {
        if (target instanceof Element && target.closest(CONTROL) !== null) use(target);
      },
      heard,
    );
    // Media events don't bubble, but a capturing listener hears them.
    for (const type of ["input", "change", "play"])
      scroller.addEventListener(type, (event) => use(event.target), heard);
    // A running command's output scrolls itself, so only a box the reader was over counts.
    scroller.addEventListener(
      "scroll",
      ({ target }) => {
        if (target === scroller || !(target instanceof Element)) return;
        if (pointed instanceof Node && target.contains(pointed)) use(target);
      },
      heard,
    );
    // A press inside a frame reaches this page only as the window losing focus to it.
    window.addEventListener(
      "blur",
      () => {
        if (document.activeElement instanceof HTMLIFrameElement) use(document.activeElement);
      },
      { signal: listening.signal },
    );
  };
  const observe = () => {
    const root = options.scroller();
    listen(root);
    const slotOf = (element: Element) => slots.get(ids.get(element) ?? "");
    const margin = (screens: number) => ({ root, rootMargin: `${screens * 100}% 0px` });
    near = new IntersectionObserver((entries) => {
      draw(
        entries.flatMap(({ isIntersecting, target }) =>
          isIntersecting ? (slotOf(target) ?? []) : [],
        ),
      );
    }, margin(FILL_SCREENS));
    // Only says which to look at: reports from two frames can come together, so one can be out of date.
    far = new IntersectionObserver((entries) => {
      const left = new Map<string, ISlot>();
      for (const { isIntersecting, target } of entries) {
        const slot = slotOf(target);
        if (!isIntersecting && slot !== undefined) left.set(ids.get(target)!, slot);
      }
      if (left.size > 0) sweep(left);
    }, margin(EMPTY_SCREENS));
  };
  onCleanup(() => {
    clearTimeout(resting);
    clearTimeout(measuring);
    listening.abort();
    near?.disconnect();
    far?.disconnect();
  });

  return {
    Reserve: (rows) => {
      const known = [...slots.values()].filter((slot) => !stale.has(slot));
      const total = known.reduce(
        (sum, slot) => sum + slot.Element.getBoundingClientRect().height,
        0,
      );
      const height = known.length === 0 ? UNKNOWN_HEIGHT : total / known.length;
      for (const id of rows) reserved.set(id, height);
    },
    Reserved: (id) => {
      const height = reserved.get(id) ?? null;
      reserved.delete(id);
      return height;
    },
    Guessing: () => stale.size > 0,
    Add: (id, slot) => {
      if (near === undefined) observe();
      slots.set(id, slot);
      ids.set(slot.Element, id);
      if (!slot.Filled()) {
        stale.add(slot);
        rest();
      }
      near!.observe(slot.Element);
      far!.observe(slot.Element);
      return () => {
        if (slots.get(id) === slot) slots.delete(id);
        refilled.delete(slot);
        stale.delete(slot);
        near!.unobserve(slot.Element);
        far!.unobserve(slot.Element);
      };
    },
    Show: (id) => {
      const slot = slots.get(id);
      if (slot !== undefined) fill(slot);
    },
    Stale: (id) => {
      for (const slot of id === undefined ? slots.values() : [slots.get(id)]) {
        if (slot === undefined) continue;
        if (!slot.Filled()) stale.add(slot);
        else if (refilled.delete(slot)) slot.Settle();
      }
      if (stale.size > 0) rest();
    },
    Rest: rest,
  };
}

const sameItems = (left: readonly unknown[], right: readonly unknown[]) =>
  left.length === right.length && left.every((item, index) => item === right[index]);

/** One response's place in the timeline. With no `slots` it always holds its rows. */
export function TimelineSlot(props: {
  id: string;
  slots: ITimelineSlots | null;
  /** What its rows show, watched while they're out of the page. */
  items: () => readonly unknown[];
  /** Tab reached the box its rows left. */
  onFocus: (box: HTMLElement, from: EventTarget | null) => void;
  children: JSX.Element;
}) {
  let box = untrack(() => props.slots?.Reserved(props.id) ?? null);
  const [emptied, setEmptied] = createSignal<number | null>(box);
  const [floor, setFloor] = createSignal<number | null>(null);
  const attach = cleanupRef((element: HTMLDivElement) =>
    untrack(() =>
      props.slots?.Add(props.id, {
        Element: element,
        // Not the signal, which reads as its old value until the flush.
        Filled: () => box === null,
        Empty: (height) => {
          box = height;
          setFloor(null);
          setEmptied(height);
        },
        Fill: (floored) => {
          setFloor(floored ? box : null);
          setEmptied(null);
          box = null;
        },
        Settle: () => setFloor(null),
      }),
    ),
  );
  createRenderEffect(
    () => (emptied() === null ? null : props.items()),
    (now, before) => {
      if (now && before && !sameItems(now, before)) untrack(() => props.slots?.Stale(props.id));
    },
  );
  const whenEmptied = <T,>(value: T) => (emptied() === null ? undefined : value);
  const px = (value: number | null) => (value === null ? undefined : `${value}px`);
  return (
    <div
      class="flow-root"
      data-response={props.id}
      data-empty={whenEmptied("")}
      tabindex={whenEmptied(0)}
      role={whenEmptied("group" as const)}
      aria-label={whenEmptied("More messages")}
      ref={attach}
      style={{ height: px(emptied()), "min-height": px(floor()) }}
      onFocus={(event) => {
        if (event.target === event.currentTarget)
          props.onFocus(event.currentTarget, event.relatedTarget);
      }}
    >
      <Show when={emptied() === null}>{props.children}</Show>
    </div>
  );
}
