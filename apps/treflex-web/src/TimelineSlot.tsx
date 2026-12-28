import type { JSX } from "@solidjs/web";
import { createSignal, flush, Show, untrack } from "solid-js";

import { cleanupRef } from "./ui/cleanupRef";

/** In heights of the view beyond its edge: a slot fills inside the first and empties past the second. */
const FILL_SCREENS = 1.5;
const EMPTY_SCREENS = 3;
const REST_MS = 200;

interface ISlot {
  Element: HTMLElement;
  Filled: () => boolean;
  /** Its rows go, and their height stays. */
  Empty: (height: number) => void;
  Fill: () => void;
  /** Lets a refilled slot take its rows' own height. */
  Settle: () => void;
}

export interface ITimelineSlots {
  Add: (id: string, slot: ISlot) => () => void;
  /** Draws these slots' rows now. */
  Show: (ids: readonly string[]) => void;
}

/**
 * Takes the rows of responses far from the view out of the page, each leaving a box of the height it
 * was measured at, so nothing on screen moves.
 */
export function createTimelineSlots(options: {
  scroller: () => HTMLElement;
  /** Whether a slot has to keep its rows, wherever it is. */
  keeps: (slot: HTMLElement, id: string) => boolean;
  /** Whether a scroll write now could be lost or stop a fling. */
  busy: () => boolean;
}): ITimelineSlots {
  const slots = new Map<string, ISlot>();
  const ids = new WeakMap<Element, string>();
  const refilled = new Set<ISlot>();
  let resting: ReturnType<typeof setTimeout> | undefined;
  let near: IntersectionObserver | undefined;
  let far: IntersectionObserver | undefined;

  // The observer reports only changes, so a slot it had to pass over is looked at again at rest.
  const sweep = () => {
    const view = options.scroller().getBoundingClientRect();
    const margin = view.height * EMPTY_SCREENS;
    const leaving: [ISlot, number][] = [];
    for (const [id, slot] of slots) {
      if (!slot.Filled()) continue;
      const { top, bottom, height } = slot.Element.getBoundingClientRect();
      if (bottom > view.top - margin && top < view.bottom + margin) continue;
      if (!options.keeps(slot.Element, id)) leaving.push([slot, height]);
    }
    for (const [slot, height] of leaving) slot.Empty(height);
  };
  const settle = () => {
    clearTimeout(resting);
    resting = setTimeout(() => {
      if (options.busy()) {
        settle();
        return;
      }
      for (const slot of refilled) slot.Settle();
      refilled.clear();
      sweep();
    }, REST_MS);
  };
  const fill = (slot: ISlot) => {
    if (slot.Filled()) return;
    slot.Fill();
    refilled.add(slot);
    settle();
  };
  const slotOf = (element: Element) => slots.get(ids.get(element) ?? "");
  const observe = () => {
    const root = options.scroller();
    const margin = (screens: number) => ({ root, rootMargin: `${screens * 100}% 0px` });
    near = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const slot = slotOf(entry.target);
        if (entry.isIntersecting && slot !== undefined) fill(slot);
      }
    }, margin(FILL_SCREENS));
    far = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const slot = slotOf(entry.target);
        if (entry.isIntersecting || slot === undefined || !slot.Filled()) continue;
        if (options.keeps(slot.Element, ids.get(entry.target)!)) continue;
        refilled.delete(slot);
        slot.Empty(entry.boundingClientRect.height);
      }
    }, margin(EMPTY_SCREENS));
  };

  return {
    Add: (id, slot) => {
      if (near === undefined) observe();
      slots.set(id, slot);
      ids.set(slot.Element, id);
      near!.observe(slot.Element);
      far!.observe(slot.Element);
      return () => {
        if (slots.get(id) === slot) slots.delete(id);
        refilled.delete(slot);
        near!.unobserve(slot.Element);
        far!.unobserve(slot.Element);
      };
    },
    Show: (wanted) => {
      for (const id of wanted) {
        const slot = slots.get(id);
        if (slot !== undefined) fill(slot);
      }
      flush();
    },
  };
}

export function TimelineSlot(props: {
  id: string;
  slots: ITimelineSlots | null;
  children: JSX.Element;
}) {
  const [emptied, setEmptied] = createSignal<number | null>(null);
  const [floor, setFloor] = createSignal<number | null>(null);
  let box: number | null = null;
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
        Fill: () => {
          setFloor(box);
          setEmptied(null);
          box = null;
        },
        Settle: () => setFloor(null),
      }),
    ),
  );
  const px = (value: number | null) => (value === null ? undefined : `${value}px`);
  return (
    <div
      class="flow-root"
      data-response={props.id}
      data-empty={emptied() === null ? undefined : ""}
      ref={attach}
      style={{ height: px(emptied()), "min-height": px(floor()) }}
    >
      <Show when={emptied() === null}>{props.children}</Show>
    </div>
  );
}
