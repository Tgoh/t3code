import { createSignal, onCleanup } from "solid-js";

import { isPressMove } from "./pressPointer";
import { movedOrder } from "./RightPanel";

export interface ITabBox {
  Id: string;
  Left: number;
  Width: number;
}

const ACTIVATION_PX = 6;
const EDGE_PX = 32;
const EDGE_STEP_PX = 8;

/** The tab whose centre is closest to the dragged one's, which may be the dragged one itself. */
export function dropTarget(boxes: readonly ITabBox[], draggedId: string, delta: number): string {
  const dragged = boxes.find((box) => box.Id === draggedId);
  if (dragged === undefined) return draggedId;
  const centre = dragged.Left + dragged.Width / 2 + delta;
  const distance = (box: ITabBox) => Math.abs(box.Left + box.Width / 2 - centre);
  return boxes.reduce((best, box) => (distance(box) < distance(best) ? box : best)).Id;
}

/** How far each tab sits from its place while `movedIds` are dragged over the target. */
export function tabShifts(
  boxes: readonly ITabBox[],
  movedIds: readonly string[],
  targetId: string,
  delta: number,
): Record<string, number> {
  const shifts: Record<string, number> = {};
  for (const id of movedIds) shifts[id] = delta;
  const order = movedOrder(
    boxes.map((box) => box.Id),
    movedIds,
    targetId,
  );
  if (order === null) return shifts;
  const gap = boxes.length < 2 ? 0 : boxes[1]!.Left - boxes[0]!.Left - boxes[0]!.Width;
  let left = boxes[0]!.Left;
  for (const id of order) {
    const box = boxes.find((held) => held.Id === id)!;
    if (!movedIds.includes(id)) shifts[id] = left - box.Left;
    left += box.Width + gap;
  }
  return shifts;
}

interface IDrag {
  Ids: string[];
  TargetId: string;
  Shifts: Record<string, number>;
}

/**
 * Reorders tabs by mouse or pen. A touch pans the strip instead. Each tab element carries its id
 * in `data-tab-id`.
 */
export function createTabDrag(input: {
  viewport: () => HTMLElement | undefined;
  /** The tabs that move with the grabbed one, itself included. */
  grab: (id: string) => string[];
  drop: (ids: string[], targetId: string) => Promise<unknown>;
}) {
  const [drag, setDrag] = createSignal<IDrag | null>(null);
  let stop = () => {};
  onCleanup(() => stop());

  const onPointerDown = (press: PointerEvent, id: string) => {
    const viewport = input.viewport();
    if (press.button !== 0 || press.pointerType === "touch" || press.shiftKey) return;
    if (viewport === undefined) return;
    stop();
    let boxes: ITabBox[] | null = null;
    let current: IDrag | null = null;
    let ids: string[] = [];
    let pointerX = press.clientX;
    let startScroll = 0;
    let frame = 0;

    const start = () => {
      ids = input.grab(id);
      startScroll = viewport.scrollLeft;
      boxes = [...viewport.querySelectorAll<HTMLElement>("[data-tab-id]")].map((tab) => ({
        Id: tab.dataset.tabId!,
        Left: tab.offsetLeft,
        Width: tab.offsetWidth,
      }));
      document.body.style.userSelect = "none";
    };
    const place = () => {
      const grabbed = boxes?.find((box) => box.Id === id);
      const last = boxes?.at(-1);
      if (boxes === null || grabbed === undefined || last === undefined) return;
      const travelled = pointerX - press.clientX + viewport.scrollLeft - startScroll;
      const delta = Math.min(
        last.Left + last.Width - grabbed.Left - grabbed.Width,
        Math.max(boxes[0]!.Left - grabbed.Left, travelled),
      );
      const targetId = dropTarget(boxes, id, delta);
      current = { Ids: ids, TargetId: targetId, Shifts: tabShifts(boxes, ids, targetId, delta) };
      setDrag(current);
    };
    const scrollAtEdge = () => {
      frame = 0;
      const { left, right } = viewport.getBoundingClientRect();
      const step =
        pointerX < left + EDGE_PX ? -EDGE_STEP_PX : pointerX > right - EDGE_PX ? EDGE_STEP_PX : 0;
      const before = viewport.scrollLeft;
      viewport.scrollLeft += step;
      if (viewport.scrollLeft === before) return;
      place();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const onMove = (event: PointerEvent) => {
      if (!isPressMove(press, event)) return;
      pointerX = event.clientX;
      if (boxes === null) {
        if (Math.abs(pointerX - press.clientX) < ACTIVATION_PX) return;
        start();
      }
      event.preventDefault();
      place();
      if (frame === 0) frame = requestAnimationFrame(scrollAtEdge);
    };
    const end = () => {
      stop = () => {};
      cancelAnimationFrame(frame);
      document.body.style.removeProperty("user-select");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
    };
    const onCancel = () => {
      end();
      setDrag(null);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      end();
      if (boxes === null) return;
      swallowClick();
      if (current === null || ids.includes(current.TargetId)) setDrag(null);
      // Held until the new order is in, or the tabs would jump back for a moment.
      else void input.drop(ids, current.TargetId).finally(() => setDrag(null));
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || boxes === null) return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    stop = end;
  };

  return {
    onPointerDown,
    active: () => drag() !== null,
    dragging: (id: string) => drag()?.Ids.includes(id) === true,
    shift: (id: string) => drag()?.Shifts[id] ?? 0,
  };
}

/** Drops the click a drag's release would fire on the tab under it. */
function swallowClick() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true));
}
