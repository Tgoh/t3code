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
  /** What dropping them here does, when the place itself doesn't say. */
  Hint?: string;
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
 * Carries threads from the sidebar to a message box, a project's folder or a thread group with a
 * mouse or pen. The drag shows only once the pointer leaves the list sideways or is over a row that
 * takes the threads: elsewhere in the list, a press still clicks or reorders.
 */
export function createThreadDrag(options: {
  list: () => HTMLElement | undefined;
  /** The folder's header or the row at an element of the list, when a drop there does something. */
  folderAt: (element: Element, threads: IDraggedThread[]) => HTMLElement | null;
  hintAt?: (target: HTMLElement, threads: IDraggedThread[]) => string | null;
  onFolderDrop: (target: HTMLElement, threads: IDraggedThread[]) => void;
}) {
  const [carried, setCarried] = createSignal<ICarried | null>(null, { ownedWrite: true });
  let ghost: HTMLElement | undefined;
  let at = { x: 0, y: 0 };
  let stop: (() => void) | null = null;
  let pressed: () => IDraggedThread[] = () => [];
  let onlyBeside = false;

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
  const isBeside = (event: PointerEvent) => {
    if (event.pointerType === "touch") return false;
    const bounds = options.list()?.getBoundingClientRect();
    return bounds !== undefined && (event.clientX < bounds.left || event.clientX > bounds.right);
  };
  const folderUnder = (event: PointerEvent) => {
    if (event.pointerType === "touch" || onlyBeside) return null;
    const element = document.elementFromPoint(event.clientX, event.clientY);
    return element === null ? null : options.folderAt(element, pressed());
  };
  /**
   * Whether a mouse or pen is where a drag doesn't reorder the list: beside it, or over a folder
   * that takes the threads.
   */
  const isOutside = (event: PointerEvent) => isBeside(event) || folderUnder(event) !== null;

  /** `groupTitle` names a thread group dragged whole, which only a message box takes. */
  const begin = (
    press: PointerEvent,
    id: string,
    threads: () => IDraggedThread[],
    groupTitle?: string,
  ) => {
    if (press.pointerType === "touch" || !press.isPrimary || press.button !== 0) return;
    stop?.();
    allowClicks();
    pressed = threads;
    onlyBeside = groupTitle !== undefined;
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
      const beside = isBeside(event);
      const folder = beside ? null : folderUnder(event);
      if (!beside && folder === null) {
        setOver(null);
        setCarried(null);
        return;
      }
      at = { x: event.clientX, y: event.clientY };
      const shown = carried();
      const hint =
        folder === over
          ? shown?.Hint
          : folder === null
            ? undefined
            : (options.hintAt?.(folder, threads()) ?? undefined);
      if (shown === null || shown.Hint !== hint) {
        const held = threads();
        const title = groupTitle ?? held.find((thread) => thread.Id === id)?.Title;
        if (title === undefined) return finish();
        setCarried({
          Title: title,
          Count: held.length,
          ...(hint === undefined ? {} : { Hint: hint }),
        });
      }
      left = true;
      placeGhost();
      setOver(folder ?? targetAt(event));
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      const beside = moved && isBeside(event);
      const folder = moved && !beside ? folderUnder(event) : null;
      const target = beside ? targetAt(event) : null;
      const dropped = target === null && folder === null ? [] : threads();
      finish();
      if (dropped.length === 0) return;
      if (folder !== null) options.onFolderDrop(folder, dropped);
      else target!.dispatchEvent(new CustomEvent(DROP_EVENT, { detail: dropped }));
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
    /** The threads a drag holds beside the list or over a folder, or null. */
    carried,
    begin,
    isOutside,
    setGhost: (element: HTMLElement) => {
      ghost = element;
      placeGhost();
    },
  };
}
