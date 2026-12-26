// Follows createSidebarShiftGuard in apps/web/src/components/Sidebar.shiftGuard.ts, for rows nested
// in project folders.

/** How long a row that moved by itself ignores presses, which were aimed at the row before it. */
const MOVED_ROW_PRESS_DELAY_MS = 500;
/** A move this soon after the user's own press or key is theirs. */
const OWN_INPUT_WINDOW_MS = 500;

const PRESS_FOLLOW_UPS = ["click", "auxclick", "dblclick", "contextmenu"] as const;

// Typing can't move rows, but Enter and shortcuts in a field can.
function editsText(event: KeyboardEvent) {
  const target = event.target;
  const editable =
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement);
  return editable && event.key !== "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey;
}

const ROW = "li > [role=button]";

/** Each row's top; `list` must be the nearest positioned ancestor of every row's `li`. */
function readTops(list: HTMLElement) {
  const tops = new Map<HTMLElement, number>();
  for (const button of list.querySelectorAll(ROW)) {
    const row = button.parentElement!;
    tops.set(row, list.offsetTop + row.offsetTop);
  }
  return tops;
}

/** Drops presses on rows that something other than the user just moved under the pointer. */
export function createRowShiftGuard(list: HTMLElement) {
  let tops = readTops(list);
  const movedAt = new WeakMap<Element, number>();
  let lastInputAt = Number.NEGATIVE_INFINITY;
  // Only a dropped press's own release ends the drop, so another pointer can't let its click through.
  const heldDrops = new Set<number>();
  let pressDropped = false;
  let releasedDrop: number | null = null;

  const rowOf = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest(ROW)?.parentElement : null;
    return row != null && list.contains(row) ? row : null;
  };
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const onPointerDown = (event: PointerEvent) => {
    heldDrops.delete(event.pointerId);
    if (releasedDrop === event.pointerId) releasedDrop = null;
    const now = performance.now();
    const row = rowOf(event.target);
    const moved = row === null ? undefined : movedAt.get(row);
    if (moved !== undefined && now - moved < MOVED_ROW_PRESS_DELAY_MS) {
      heldDrops.add(event.pointerId);
      pressDropped = true;
      swallow(event);
      return;
    }
    pressDropped = false;
    lastInputAt = now;
  };
  const onPointerUp = (event: PointerEvent) => {
    const dropped = heldDrops.delete(event.pointerId);
    releasedDrop = dropped ? event.pointerId : null;
    pressDropped = dropped;
    if (dropped) {
      if (rowOf(event.target) !== null) swallow(event);
      return;
    }
    lastInputAt = performance.now();
  };
  const onPointerCancel = (event: PointerEvent) => {
    heldDrops.delete(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    pressDropped = false;
    if (!editsText(event)) lastInputAt = performance.now();
  };
  const onPressFollowUp = (event: MouseEvent) => {
    // A click from the keyboard has no click count.
    if (event.type === "click" && event.detail === 0) return;
    const dropped =
      event instanceof PointerEvent && event.pointerId >= 0
        ? heldDrops.has(event.pointerId) || releasedDrop === event.pointerId
        : pressDropped;
    if (dropped && rowOf(event.target) !== null) swallow(event);
  };

  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerCancel, true);
  window.addEventListener("keydown", onKeyDown, true);
  for (const type of PRESS_FOLLOW_UPS) window.addEventListener(type, onPressFollowUp, true);

  return {
    /** Call after each change that can move rows. */
    update() {
      const next = readTops(list);
      const now = performance.now();
      const ownMove = tops.size === 0 || now - lastInputAt < OWN_INPUT_WINDOW_MS;
      for (const [row, top] of next) {
        const previous = tops.get(row);
        if (previous === top) continue;
        // Under half a row, the pointer is still over the row it aimed at.
        if (previous !== undefined && Math.abs(top - previous) * 2 < row.offsetHeight) continue;
        if (ownMove) movedAt.delete(row);
        else movedAt.set(row, now);
      }
      tops = next;
    },
    dispose() {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      window.removeEventListener("keydown", onKeyDown, true);
      for (const type of PRESS_FOLLOW_UPS) window.removeEventListener(type, onPressFollowUp, true);
    },
  };
}
