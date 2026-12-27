import { createRoot, flush } from "solid-js";
import { describe, expect, it } from "vite-plus/test";

import { createRowSweep, type ISweepAction } from "./rowSweep";

const ROW_HEIGHT = 30;
const WIDTH = 200;
const middleOf = (index: number) => index * ROW_HEIGHT + ROW_HEIGHT / 2;

const place = (element: Element, top: number, height: number) => {
  element.getBoundingClientRect = () => new DOMRect(0, top, WIDTH, height);
};

/** A list of rows whose pinned one sits in another section than the rest. */
function start() {
  const ids = ["a", "b", "pinned", "c", "d"];
  const list = document.createElement("ul");
  place(list, 0, ids.length * ROW_HEIGHT);
  const buttons = Object.fromEntries(
    ids.map((id, index) => {
      const row = document.createElement("li");
      row.dataset.threadItem = id;
      place(row, index * ROW_HEIGHT, ROW_HEIGHT);
      const button = document.createElement("button");
      row.append(button);
      list.append(row);
      return [id, button];
    }),
  );
  document.body.append(list);
  const applied: [ISweepAction, string[]][] = [];
  const clicks: string[] = [];
  for (const id of ids) buttons[id]!.addEventListener("click", () => clicks.push(id));
  const { sweep, dispose } = createRoot((stop) => ({
    dispose: stop,
    sweep: createRowSweep({
      list: () => list,
      canApply: (id, originId) => (id === "pinned") === (originId === "pinned"),
      onApply: (action, swept) => applied.push([action, swept]),
    }),
  }));
  const pointer = (type: string, y: number, init: PointerEventInit = {}) =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      buttons: type === "pointerup" ? 0 : 1,
      clientX: 10,
      clientY: y,
      ...init,
    });
  const send = (type: string, y: number, init?: PointerEventInit) => {
    document.body.dispatchEvent(pointer(type, y, init));
    flush();
  };
  return {
    applied,
    clicks,
    click: (id: string) => buttons[id]!.click(),
    press: (id: string, action: ISweepAction = "settle", init?: PointerEventInit) => {
      const event = pointer("pointerdown", middleOf(ids.indexOf(id)), init);
      buttons[id]!.addEventListener(
        "pointerdown",
        (down) => sweep.begin(down as PointerEvent, id, action),
        { once: true },
      );
      buttons[id]!.dispatchEvent(event);
    },
    move: (y: number, init?: PointerEventInit) => send("pointermove", y, init),
    release: (y: number, init?: PointerEventInit) => send("pointerup", y, init),
    send,
    cancel: sweep.cancel,
    swept: () => [...(sweep.sweep()?.Ids ?? [])],
    [Symbol.dispose]: () => {
      dispose();
      list.remove();
    },
  };
}

describe("sweeping a row's action over others", () => {
  it("applies it to the rows between, up or down, that share the first one's section", () => {
    using held = start();
    held.press("b");
    held.move(middleOf(3));
    expect(held.swept()).toEqual(["b", "c"]);
    held.move(middleOf(0));
    expect(held.swept()).toEqual(["a", "b"]);
    held.move(middleOf(9));
    expect(held.swept()).toEqual(["b", "c", "d"]);
    held.release(middleOf(3));
    expect(held.applied).toEqual([["settle", ["b", "c"]]]);
    expect(held.swept()).toEqual([]);
  });

  it("leaves a press that hardly moves to the button's own click", () => {
    using held = start();
    held.press("a");
    held.move(middleOf(0) + 5);
    held.release(middleOf(0) + 5);
    held.click("a");
    expect(held.applied).toEqual([]);
    expect(held.clicks).toEqual(["a"]);
  });

  it("drops the click that ends a sweep, and only that one", () => {
    using held = start();
    held.press("a", "unsettle");
    held.move(middleOf(1));
    held.release(middleOf(0));
    held.click("a");
    expect(held.applied).toEqual([["unsettle", ["a"]]]);
    expect(held.clicks).toEqual([]);
    held.click("a");
    expect(held.clicks).toEqual(["a"]);
  });

  it("applies nothing when released beside the list, and picks up again on the way back in", () => {
    using held = start();
    held.press("a");
    held.move(middleOf(1));
    held.move(middleOf(1), { clientX: WIDTH + 50 });
    expect(held.swept()).toEqual([]);
    held.move(middleOf(1));
    expect(held.swept()).toEqual(["a", "b"]);
    held.release(middleOf(1), { clientX: WIDTH + 50 });
    expect(held.applied).toEqual([]);
  });

  it.each([
    ["Escape", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))],
    ["a blur", () => window.dispatchEvent(new Event("blur"))],
    ["a resize", () => window.dispatchEvent(new Event("resize"))],
  ])("ends without applying on %s", (_, interrupt) => {
    using held = start();
    held.press("a");
    held.move(middleOf(1));
    interrupt();
    flush();
    expect(held.swept()).toEqual([]);
    held.release(middleOf(1));
    held.click("a");
    expect(held.applied).toEqual([]);
    expect(held.clicks).toEqual([]);
  });

  it("applies nothing once a move shows the release went missing", () => {
    using held = start();
    held.press("a");
    held.move(middleOf(1));
    held.move(middleOf(3), { buttons: 0 });
    held.release(middleOf(3));
    expect(held.applied).toEqual([]);
  });

  it("leaves a finger's swipe to the browser's scroll, and ends when a menu opens under it", () => {
    using held = start();
    const touch = { pointerType: "touch" };
    held.press("a", "settle", touch);
    for (const y of [20, 30, 40, 50]) held.move(middleOf(0) + y, touch);
    expect(held.swept()).toEqual([]);
    held.send("pointercancel", middleOf(1), touch);
    held.move(middleOf(3), touch);
    held.release(middleOf(3), touch);
    expect(held.applied).toEqual([]);

    held.press("a", "settle", touch);
    held.cancel();
    for (const y of [20, 30, 40, 50, 60, 70]) held.move(middleOf(0) + y, touch);
    held.release(middleOf(3), touch);
    expect(held.applied).toEqual([]);
  });

  it("starts from a finger the browser doesn't take over", () => {
    using held = start();
    const touch = { pointerType: "touch" };
    held.press("a", "unsnooze", touch);
    for (const y of [17, 18, 19, 20, 30]) held.move(middleOf(0) + y, touch);
    expect(held.swept()).toEqual(["a", "b"]);
    held.release(middleOf(1), touch);
    expect(held.applied).toEqual([["unsnooze", ["a", "b"]]]);
  });
});
