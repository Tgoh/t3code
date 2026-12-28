import { createSignal, onCleanup } from "solid-js";

import { isPressMove } from "./pressPointer";

const SWEEP_DISTANCE = 6;
// A browser that scrolls with a finger takes it over after about 15px and cancels the pointer. Safari
// can send two more moves before that, so a sweep waits for a few more.
const TOUCH_SLOP = 16;
const TOUCH_MOVES_BEFORE_SWEEP = 4;

export type ISweepAction = "settle" | "unsettle" | "unsnooze";

interface ISweep<A> {
  Action: A;
  Ids: ReadonlySet<string>;
}

// Follows startActionSweep in apps/web/src/components/Sidebar.tsx, SidebarPointerSensor in
// Sidebar.pointer.ts, and resolveSidebarSweepKeys and sidebarThreadKeyAtY in Sidebar.logic.ts.
/**
 * A press on a row's action button, dragged across other rows to apply it to each. Rows of `list`
 * carry their id in `attribute`, which is `data-thread-item` unless given.
 */
export function createRowSweep<A extends string = ISweepAction>(options: {
  list: () => HTMLElement | undefined;
  attribute?: string;
  /** Whether a sweep that began on `originId` takes `id`. */
  canApply: (id: string, originId: string) => boolean;
  onApply: (action: A, ids: string[]) => void;
}) {
  const attribute = options.attribute ?? "data-thread-item";
  const [sweep, setSweep] = createSignal<ISweep<A> | null>(null, { ownedWrite: true });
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

  const idsBetween = (originId: string, y: number): string[] => {
    const list = options.list();
    if (list === undefined) return [];
    const viewport = list
      .closest("[data-slot=scroll-area-viewport], [data-sweep-viewport]")
      ?.getBoundingClientRect();
    const visibleY = viewport ? Math.min(Math.max(y, viewport.top), viewport.bottom - 1) : y;
    const rows = [...list.querySelectorAll<HTMLElement>(`li[${attribute}]`)];
    const ids = rows.map((row) => row.getAttribute(attribute)!);
    const below = rows.findIndex((row) => row.getBoundingClientRect().top > visibleY);
    const target = below === -1 ? rows.length - 1 : Math.max(0, below - 1);
    const origin = ids.indexOf(originId);
    if (origin === -1) return [];
    return ids
      .slice(Math.min(origin, target), Math.max(origin, target) + 1)
      .filter((id) => options.canApply(id, originId));
  };
  const isOutside = (event: PointerEvent) => {
    const bounds = options.list()?.getBoundingClientRect();
    return bounds === undefined || event.clientX < bounds.left || event.clientX > bounds.right;
  };

  const begin = (press: PointerEvent, originId: string, action: A) => {
    if (!press.isPrimary || press.button !== 0) return;
    stop?.();
    allowClicks();
    let sweeping = false;
    let movesPastSlop = 0;
    let ids: string[] = [];

    const sweepTo = (event: PointerEvent) => {
      ids = isOutside(event) ? [] : idsBetween(originId, event.clientY);
      setSweep(ids.length === 0 ? null : { Action: action, Ids: new Set(ids) });
    };
    const onMove = (event: PointerEvent) => {
      if (!isPressMove(press, event)) return;
      // The release went missing, so nothing says where the sweep was meant to end.
      if ((event.buttons & 1) === 0) return finish(sweeping);
      if (!sweeping) {
        const distance = Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY);
        const starts =
          press.pointerType === "touch"
            ? distance > TOUCH_SLOP && ++movesPastSlop > TOUCH_MOVES_BEFORE_SWEEP
            : distance > SWEEP_DISTANCE;
        if (!starts) return;
        sweeping = true;
        document.addEventListener("selectionchange", clearSelection);
        clearSelection();
      }
      if (event.cancelable) event.preventDefault();
      sweepTo(event);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      if (sweeping) sweepTo(event);
      const swept = ids;
      finish(sweeping);
      if (swept.length > 0) options.onApply(action, swept);
    };
    const onPointerCancel = (event: PointerEvent) => {
      if (event.pointerId === press.pointerId) cancel();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape that ends a sweep isn't also the page's.
      if (sweeping) event.preventDefault();
      cancel();
    };
    const onVisibility = () => {
      if (document.hidden) cancel();
    };
    const clearSelection = () => document.getSelection()?.removeAllRanges();
    const preventDefault = (event: Event) => event.preventDefault();
    const cancel = () => finish(true);
    const finish = (dropsClick: boolean) => {
      stop = null;
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onPointerCancel, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("dragstart", preventDefault);
      document.removeEventListener("contextmenu", preventDefault);
      document.removeEventListener("selectionchange", clearSelection);
      for (const type of ["blur", "pagehide", "resize"]) window.removeEventListener(type, cancel);
      setSweep(null);
      if (!dropsClick) return;
      // The button may still be down, so the click to drop can come much later, or never.
      document.addEventListener("click", swallowClick, true);
      document.addEventListener("pointerdown", allowClicks, true);
    };
    stop = cancel;
    document.addEventListener("pointermove", onMove, { capture: true, passive: false });
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onPointerCancel, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("dragstart", preventDefault);
    document.addEventListener("contextmenu", preventDefault);
    for (const type of ["blur", "pagehide", "resize"]) window.addEventListener(type, cancel);
  };

  return { sweep, begin, cancel: () => stop?.() };
}
