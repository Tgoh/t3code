import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createRowHold, POINTER_REST_MS } from "./rowHold";
import { createRowShiftGuard } from "./rowShiftGuard";

const pointer = (type: string, pointerId = 1) => new PointerEvent(type, { pointerId });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("holding the sidebar's rows", () => {
  const start = (engaged = () => false) => {
    const changes: boolean[] = [];
    const hold = createRowHold({ engaged, onChange: (held) => changes.push(held) });
    return { changes, hold, [Symbol.dispose]: hold.dispose };
  };

  it("holds while a pointer moves over them and lets go once it rests", () => {
    using held = start();
    held.hold.onPointerMove();
    vi.advanceTimersByTime(POINTER_REST_MS - 100);
    held.hold.onPointerMove();
    vi.advanceTimersByTime(POINTER_REST_MS - 100);
    expect(held.changes).toEqual([true]);
    vi.advanceTimersByTime(100);
    expect(held.changes).toEqual([true, false]);
  });

  it("holds through a press that lasts, wherever it's released", () => {
    using held = start();
    held.hold.onPointerDown(pointer("pointerdown"));
    vi.advanceTimersByTime(POINTER_REST_MS * 5);
    window.dispatchEvent(pointer("pointerup", 2));
    vi.advanceTimersByTime(POINTER_REST_MS * 5);
    expect(held.changes).toEqual([true]);
    window.dispatchEvent(pointer("pointercancel"));
    vi.advanceTimersByTime(POINTER_REST_MS * 2);
    expect(held.changes).toEqual([true, false]);
  });

  it("holds while a menu or rename is open, and lets go when it's gone without a word", () => {
    let open = true;
    using held = start(() => open);
    held.hold.hold();
    vi.advanceTimersByTime(POINTER_REST_MS * 5);
    expect(held.changes).toEqual([true]);
    open = false;
    vi.advanceTimersByTime(POINTER_REST_MS);
    expect(held.changes).toEqual([true, false]);
  });

  it("lets go after the sidebar goes away mid-hold", () => {
    const held = start(() => true);
    held.hold.onPointerDown(pointer("pointerdown"));
    held.hold.dispose();
    vi.advanceTimersByTime(POINTER_REST_MS);
    expect(held.changes).toEqual([true, false]);
  });
});

describe("a press on a row that moved by itself", () => {
  it("is dropped just after the move, in a nested folder too, then lands again", () => {
    const list = document.body.appendChild(document.createElement("ul"));
    list.innerHTML = `<li><ul><li><div role="button">Row</div></li></ul></li>`;
    const button = list.querySelector<HTMLElement>("[role=button]")!;
    const tops = { row: 0 };
    Object.defineProperties(button.parentElement!, {
      offsetTop: { get: () => tops.row },
      offsetHeight: { value: 32 },
    });
    const onClick = vi.fn();
    button.addEventListener("click", onClick);
    const press = () => {
      for (const type of ["pointerdown", "pointerup", "click"])
        button.dispatchEvent(
          new PointerEvent(type, { pointerId: 1, detail: 1, bubbles: true, cancelable: true }),
        );
    };
    vi.advanceTimersByTime(10_000);
    const guard = createRowShiftGuard(list);
    tops.row = 37;
    guard.update();
    press();
    expect(onClick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    press();
    expect(onClick).toHaveBeenCalledTimes(1);
    guard.dispose();
    list.remove();
  });
});
