import { createSignal, onCleanup } from "solid-js";

import { isPressMove } from "./pressPointer";

const ACTIVATION_DISTANCE = 6;
const DROP_EVENT = "treflex-thread-drop";
export const DROP_TARGET = "data-thread-drop";
export const DROP_OVER = "data-thread-over";

export interface IDraggedThread {
  Id: string;
  Title: string;
}

interface ICarried {
  /** The title of the row under the pointer when it was pressed. */
  Title: string;
  Count: number;
}

/** Marks an element as taking dropped threads; its `data-thread-over` is set while one is over it. */
export const THREAD_DROP_TARGET = { [DROP_TARGET]: "" };

export function onThreadDrop(target: HTMLElement, take: (threads: IDraggedThread[]) => void) {
  const listener = (event: Event) => take((event as CustomEvent<IDraggedThread[]>).detail);
  target.addEventListener(DROP_EVENT, listener);
  return () => target.removeEventListener(DROP_EVENT, listener);
}

const targetAt = (event: PointerEvent) =>
  document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>(`[${DROP_TARGET}]`) ?? null;

// Follows SidebarPointerSensor in apps/web/src/components/Sidebar.pointer.ts, the context drag of
// apps/web/src/components/Sidebar.tsx, and apps/web/src/components/chat/threadContextDrag.ts.
/**
 * Carries threads from the sidebar to a message box with a mouse or pen. The drag shows only once
 * the pointer leaves the list sideways: inside it, a press still clicks or reorders.
 */
export function createThreadDrag(options: { list: () => HTMLElement | undefined }) {
  const [carried, setCarried] = createSignal<ICarried | null>(null, { ownedWrite: true });
  let ghost: HTMLElement | undefined;
  let at = { x: 0, y: 0 };
  let stop: (() => void) | null = null;

  const allowClicks = () => {
    document.removeEventListener("click", swallowClick, true);
    document.removeEventListener("pointerdown", allowClicks, true);
  };
  const swallowClick = (event: Event) => {
    event.stopPropagation();
    allowClicks();
  };
  onCleanup(() => {
    stop?.();
    allowClicks();
  });

  const placeGhost = () => {
    if (ghost !== undefined) ghost.style.transform = `translate(${at.x + 12}px, ${at.y + 12}px)`;
  };
  /** Whether a mouse or pen has left the list sideways, where a drag stops reordering it. */
  const isOutside = (event: PointerEvent) => {
    if (event.pointerType === "touch") return false;
    const bounds = options.list()?.getBoundingClientRect();
    return bounds !== undefined && (event.clientX < bounds.left || event.clientX > bounds.right);
  };

  const begin = (press: PointerEvent, id: string, threads: () => IDraggedThread[]) => {
    if (press.pointerType === "touch" || !press.isPrimary || press.button !== 0) return;
    stop?.();
    allowClicks();
    let moved = false;
    let left = false;
    let over: HTMLElement | null = null;

    const setOver = (target: HTMLElement | null) => {
      if (target === over) return;
      over?.removeAttribute(DROP_OVER);
      target?.setAttribute(DROP_OVER, "");
      over = target;
    };
    const onMove = (event: PointerEvent) => {
      if (!isPressMove(press, event)) return;
      // A release outside the window can go missing, so nothing says where it was meant to land.
      if ((event.buttons & 1) === 0) return finish();
      if (!moved) {
        const distance = Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY);
        if (distance <= ACTIVATION_DISTANCE) return;
        moved = true;
        document.addEventListener("selectionchange", clearSelection);
        clearSelection();
      }
      if (event.cancelable) event.preventDefault();
      if (!isOutside(event)) {
        setOver(null);
        setCarried(null);
        return;
      }
      at = { x: event.clientX, y: event.clientY };
      if (carried() === null) {
        const held = threads();
        const pressed = held.find((thread) => thread.Id === id);
        if (pressed === undefined) return finish();
        setCarried({ Title: pressed.Title, Count: held.length });
      }
      left = true;
      placeGhost();
      setOver(targetAt(event));
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      const target = moved && isOutside(event) ? targetAt(event) : null;
      const dropped = target === null ? [] : threads();
      finish();
      if (dropped.length > 0)
        target!.dispatchEvent(new CustomEvent(DROP_EVENT, { detail: dropped }));
    };
    const onPointerCancel = (event: PointerEvent) => {
      if (event.pointerId === press.pointerId) finish();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape that ends a drag isn't also the page's.
      if (left) event.preventDefault();
      finish();
    };
    const onVisibility = () => {
      if (document.hidden) finish();
    };
    const clearSelection = () => document.getSelection()?.removeAllRanges();
    const preventDefault = (event: Event) => event.preventDefault();
    const finish = () => {
      stop = null;
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onPointerCancel, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("dragstart", preventDefault);
      document.removeEventListener("selectionchange", clearSelection);
      for (const type of ["blur", "pagehide", "resize"]) window.removeEventListener(type, finish);
      setOver(null);
      setCarried(null);
      if (!left) return;
      // The button may still be down, so the click to drop can come much later, or never.
      document.addEventListener("click", swallowClick, true);
      document.addEventListener("pointerdown", allowClicks, true);
    };
    stop = finish;
    document.addEventListener("pointermove", onMove, { capture: true, passive: false });
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onPointerCancel, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("dragstart", preventDefault);
    for (const type of ["blur", "pagehide", "resize"]) window.addEventListener(type, finish);
  };

  return {
    /** The threads a drag holds outside the list, or null. */
    carried,
    begin,
    isOutside,
    setGhost: (element: HTMLElement) => {
      ghost = element;
      placeGhost();
    },
  };
}
