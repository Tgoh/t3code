/** How long after its last move or release a pointer may still be about to press a row. */
export const POINTER_REST_MS = 2_000;

/**
 * Says when the sidebar's rows must keep their places: while a pointer moves over them or is down,
 * and while `engaged` holds, as for an open menu. It checks again on a timer rather than waiting to
 * be told, so a menu or rename whose thread is deleted under it can't leave the rows held.
 */
export function createRowHold(options: {
  engaged: () => boolean;
  onChange: (held: boolean) => void;
}) {
  const pressed = new Set<number>();
  let activeAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const check = () => {
    timer = undefined;
    const rest = activeAt + POINTER_REST_MS - performance.now();
    if (!disposed && (pressed.size > 0 || options.engaged()))
      timer = setTimeout(check, POINTER_REST_MS);
    else if (!disposed && rest > 0) timer = setTimeout(check, rest);
    else options.onChange(false);
  };
  const hold = () => {
    if (timer !== undefined || disposed) return;
    timer = setTimeout(check, POINTER_REST_MS);
    options.onChange(true);
  };
  const active = () => {
    activeAt = performance.now();
    hold();
  };
  // A press can end anywhere: a drag leaves the list, and a touch scroll cancels it.
  const onRelease = (event: PointerEvent) => {
    if (pressed.delete(event.pointerId)) active();
  };
  window.addEventListener("pointerup", onRelease, true);
  window.addEventListener("pointercancel", onRelease, true);

  return {
    /** Holds the rows from now until `engaged` is false and the pointer rests. */
    hold,
    onPointerMove: active,
    onPointerDown: (event: PointerEvent) => {
      pressed.add(event.pointerId);
      active();
    },
    dispose: () => {
      disposed = true;
      window.removeEventListener("pointerup", onRelease, true);
      window.removeEventListener("pointercancel", onRelease, true);
    },
  };
}
