import { type JSX, Portal } from "@solidjs/web";
import { createSignal, For, onCleanup } from "solid-js";

interface ISlot<T> {
  Element: HTMLElement;
  Metadata: () => T;
  Update: (metadata: T) => void;
  Focused: HTMLElement | null;
}

/**
 * Draws Solid content in the elements Pierre's `renderAnnotation` asks for. Pierre asks again for
 * an annotation whose metadata is a new object, so `key` says which are the same one: it keeps its
 * element, and what's focused in it. No two annotations on screen can share a key.
 */
export function createNoteSlots<T>(options: { key: (metadata: T) => string }) {
  const held = new Map<string, ISlot<T>>();
  const [slots, setSlots] = createSignal<readonly ISlot<T>[]>([]);
  const publish = () => setSlots([...held.values()]);
  // Pierre doesn't say when it lets go of an element, but one taken out of the page loses its size.
  const removals = new ResizeObserver((entries) => {
    const before = held.size;
    for (const { target } of entries) {
      if (target.isConnected) continue;
      removals.unobserve(target);
      for (const [key, slot] of held) if (slot.Element === target) held.delete(key);
    }
    if (held.size !== before) publish();
  });
  onCleanup(() => removals.disconnect());

  const add = (key: string, metadata: T): HTMLElement => {
    const element = document.createElement("div");
    // In a box, so metadata that is itself a function isn't taken for an updater.
    const [box, setBox] = createSignal({ Metadata: metadata });
    const slot: ISlot<T> = {
      Element: element,
      Metadata: () => box().Metadata,
      Update: (next) => setBox({ Metadata: next }),
      Focused: null,
    };
    element.addEventListener("focusin", ({ target }) => {
      slot.Focused = target instanceof HTMLElement ? target : null;
    });
    element.addEventListener("focusout", () => {
      // Taking the element out of the page blurs it too, and `element` below then needs to know.
      queueMicrotask(() => {
        if (!element.contains(document.activeElement)) slot.Focused = null;
      });
    });
    held.set(key, slot);
    removals.observe(element);
    publish();
    return element;
  };

  return {
    /** The element for an annotation, for `renderAnnotation` to return. */
    element: (metadata: T): HTMLElement => {
      const key = options.key(metadata);
      const slot = held.get(key);
      if (slot === undefined) return add(key, metadata);
      slot.Update(metadata);
      const focused = slot.Focused;
      if (focused !== null)
        queueMicrotask(() => {
          const active = document.activeElement;
          if (focused.isConnected && (active === null || active === document.body))
            focused.focus({ preventScroll: true });
        });
      return slot.Element;
    },
    /** Draws every annotation on screen. Render it once, outside what Pierre scrolls. */
    Notes: (props: { children: (metadata: () => T) => JSX.Element }): JSX.Element => (
      <For each={slots()}>
        {(slot) => <Portal mount={slot.Element}>{props.children(slot.Metadata)}</Portal>}
      </For>
    ),
  };
}
