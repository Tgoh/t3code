import { render } from "@solidjs/web";
import { describe, expect, it, vi } from "vite-plus/test";

import { SidebarRail } from "./SidebarRail";

function pointer(
  type: string,
  init: { pointerId: number; pointerType: string; clientX: number; buttons: number },
) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, ...init });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId },
    pointerType: { value: init.pointerType },
  });
  return event;
}

function mountRail() {
  const captured = new Set<number>();
  const host = document.body.appendChild(document.createElement("div"));
  Object.defineProperty(host, "clientWidth", { value: 1200 });
  const onResize = vi.fn();
  const onDone = vi.fn();
  const dispose = render(
    () => <SidebarRail width={300} onResize={onResize} onDone={onDone} onReset={() => {}} />,
    host,
  );
  const rail = host.querySelector("button")!;
  Object.assign(rail, {
    setPointerCapture: (id: number) => captured.add(id),
    releasePointerCapture: (id: number) => captured.delete(id),
    hasPointerCapture: (id: number) => captured.has(id),
  });
  return {
    rail,
    onResize,
    onDone,
    captured,
    [Symbol.dispose]: () => {
      dispose();
      host.remove();
    },
  };
}

describe("SidebarRail", () => {
  it("drags on a mouse press whose moves arrive as pen events with another id, as WSLg sends them", () => {
    using mounted = mountRail();
    const { rail } = mounted;
    rail.dispatchEvent(
      pointer("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 300, buttons: 1 }),
    );
    rail.dispatchEvent(
      pointer("pointermove", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 1 }),
    );
    expect(mounted.onResize).toHaveBeenLastCalledWith(340);
    expect(mounted.captured.has(7)).toBe(true);
    rail.dispatchEvent(
      pointer("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 340, buttons: 0 }),
    );
    expect(mounted.onDone).toHaveBeenCalledWith(340);
    expect(mounted.captured.size).toBe(0);
  });

  it("ignores a pen that pressed on its own", () => {
    using mounted = mountRail();
    const { rail } = mounted;
    rail.dispatchEvent(
      pointer("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 300, buttons: 1 }),
    );
    document.dispatchEvent(
      pointer("pointerdown", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 1 }),
    );
    rail.dispatchEvent(
      pointer("pointermove", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 1 }),
    );
    expect(mounted.onResize).not.toHaveBeenCalled();
    document.dispatchEvent(
      pointer("pointerup", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 0 }),
    );
  });
});
