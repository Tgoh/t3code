import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import { describe, expect, it, vi } from "vite-plus/test";

import { SidebarRail, SidebarRestoreHandle } from "./SidebarRail";
import { SIDEBAR_COLLAPSE_RATIO, SIDEBAR_MIN_WIDTH, SIDEBAR_RESTORE_FROM } from "./sidebarWidth";

const COLLAPSE_BELOW = SIDEBAR_MIN_WIDTH * SIDEBAR_COLLAPSE_RATIO;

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

function mount(edge: () => JSX.Element) {
  const captured = new Set<number>();
  const host = document.body.appendChild(document.createElement("div"));
  Object.defineProperty(host, "clientWidth", { value: 1200 });
  const dispose = render(edge, host);
  const button = host.querySelector("button")!;
  Object.assign(button, {
    setPointerCapture: (id: number) => captured.add(id),
    releasePointerCapture: (id: number) => captured.delete(id),
    hasPointerCapture: (id: number) => captured.has(id),
  });
  const send = (type: string, clientX: number, pointerType = "mouse") =>
    button.dispatchEvent(
      pointer(type, { pointerId: 1, pointerType, clientX, buttons: type === "pointerup" ? 0 : 1 }),
    );
  return {
    button,
    send,
    captured,
    [Symbol.dispose]: () => {
      dispose();
      host.remove();
    },
  };
}

function mountRail() {
  const onDrag = vi.fn();
  const onDone = vi.fn();
  const mounted = mount(() => (
    <SidebarRail
      width={300}
      minWidth={SIDEBAR_MIN_WIDTH}
      onDrag={onDrag}
      onDone={onDone}
      onReset={() => {}}
    />
  ));
  return Object.assign(mounted, { onDrag, onDone });
}

function mountHandle() {
  const onDrag = vi.fn();
  const onDone = vi.fn();
  const onShow = vi.fn();
  const mounted = mount(() => (
    <SidebarRestoreHandle
      minWidth={SIDEBAR_MIN_WIDTH}
      onDrag={onDrag}
      onDone={onDone}
      onShow={onShow}
    />
  ));
  return Object.assign(mounted, { onDrag, onDone, onShow });
}

describe("SidebarRail", () => {
  it("drags on a mouse press whose moves arrive as pen events with another id, as WSLg sends them", () => {
    using rail = mountRail();
    rail.send("pointerdown", 300);
    rail.button.dispatchEvent(
      pointer("pointermove", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 1 }),
    );
    expect(rail.onDrag).toHaveBeenLastCalledWith({ Width: 340, Collapsed: false });
    expect(rail.captured.has(7)).toBe(true);
    rail.send("pointerup", 340);
    expect(rail.onDone).toHaveBeenCalledWith({ Width: 340, Collapsed: false });
    expect(rail.captured.size).toBe(0);
  });

  it("ignores a pen that pressed on its own", () => {
    using rail = mountRail();
    rail.send("pointerdown", 300);
    document.dispatchEvent(
      pointer("pointerdown", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 1 }),
    );
    rail.button.dispatchEvent(
      pointer("pointermove", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 1 }),
    );
    expect(rail.onDrag).not.toHaveBeenCalled();
    document.dispatchEvent(
      pointer("pointerup", { pointerId: 7, pointerType: "pen", clientX: 340, buttons: 0 }),
    );
  });

  it("collapses near the window's edge, and comes back out before the release", () => {
    using rail = mountRail();
    rail.send("pointerdown", 300);
    rail.send("pointermove", COLLAPSE_BELOW);
    expect(rail.onDrag).toHaveBeenLastCalledWith({ Width: 208, Collapsed: false });
    rail.send("pointermove", COLLAPSE_BELOW - 1);
    expect(rail.onDrag).toHaveBeenLastCalledWith({ Width: 208, Collapsed: true });
    rail.send("pointermove", 250);
    expect(rail.onDrag).toHaveBeenLastCalledWith({ Width: 250, Collapsed: false });
    rail.send("pointermove", 10);
    rail.send("pointerup", 10);
    expect(rail.onDone).toHaveBeenCalledExactlyOnceWith({ Width: 208, Collapsed: true });
  });

  it("keeps the width of an interrupted drag, but doesn't collapse for one", () => {
    using rail = mountRail();
    rail.send("pointerdown", 300);
    rail.send("pointermove", 340);
    rail.send("pointercancel", 340);
    expect(rail.onDone).toHaveBeenLastCalledWith({ Width: 340, Collapsed: false });
    rail.send("pointerdown", 300);
    rail.send("pointermove", 10);
    rail.send("pointercancel", 10);
    expect(rail.onDone).toHaveBeenLastCalledWith(null);
  });
});

describe("SidebarRestoreHandle", () => {
  it("brings the sidebar back at the dragged width, and the click that follows does nothing", () => {
    using handle = mountHandle();
    handle.send("pointerdown", 12);
    handle.send("pointermove", 12 + SIDEBAR_RESTORE_FROM - 1);
    expect(handle.onDrag).toHaveBeenLastCalledWith({ Width: 208, Collapsed: true });
    handle.send("pointermove", 312);
    expect(handle.onDrag).toHaveBeenLastCalledWith({ Width: 300, Collapsed: false });
    handle.send("pointerup", 312);
    handle.button.click();
    expect(handle.onDone).toHaveBeenCalledExactlyOnceWith({ Width: 300, Collapsed: false });
    expect(handle.onShow).not.toHaveBeenCalled();
  });

  it("stays collapsed when dragged too little", () => {
    using handle = mountHandle();
    handle.send("pointerdown", 12);
    handle.send("pointermove", 30);
    handle.send("pointerup", 30);
    handle.button.click();
    expect(handle.onDone).toHaveBeenCalledExactlyOnceWith(null);
    expect(handle.onShow).not.toHaveBeenCalled();
  });

  it("shows the sidebar on a mouse click, and ignores touch", () => {
    using handle = mountHandle();
    handle.send("pointerdown", 12, "touch");
    handle.send("pointerup", 12, "touch");
    handle.button.click();
    expect(handle.onShow).not.toHaveBeenCalled();
    handle.send("pointerdown", 12);
    handle.send("pointerup", 12);
    handle.button.click();
    expect(handle.onShow).toHaveBeenCalledOnce();
  });
});
