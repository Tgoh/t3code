import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createListDrag } from "./listDrag";
import {
  createThreadDrag,
  type IDraggedThread,
  onThreadDrop,
  THREAD_DROP_TARGET,
} from "./threadDrag";

const WIDTH = 200;
const INSIDE = { clientX: 100, clientY: 10 };
const OVER_BOX = { clientX: 400, clientY: 10 };
const BETWEEN = { clientX: 260, clientY: 10 };
const OVER_FOLDER = { clientX: 100, clientY: 75 };

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/**
 * A list with pinned rows and a folder beside a message box, pressed as the sidebar's rows are. The
 * folder takes one thread.
 */
function start(held: IDraggedThread[] = [{ Id: "a", Title: "Alpha" }]) {
  const list = document.createElement("ul");
  list.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, 60);
  const rows = ["a", "b"].map((id, index) => {
    const row = document.createElement("li");
    row.dataset.pinId = id;
    row.getBoundingClientRect = () => new DOMRect(0, index * 30, WIDTH, 30);
    list.append(row);
    return row;
  });
  const folder = list.appendChild(document.createElement("div"));
  const box = document.createElement("form");
  for (const [name, value] of Object.entries(THREAD_DROP_TARGET)) box.setAttribute(name, value);
  document.body.append(list, box);
  // jsdom lays nothing out, so it finds no element at a point.
  document.elementFromPoint = (x, y) =>
    x >= 300 ? box : x > WIDTH ? document.body : y > 60 ? folder : list;
  const dropped: IDraggedThread[][] = [];
  const moved: IDraggedThread[][] = [];
  const reordered: string[][] = [];
  const clicks = vi.fn();
  document.body.addEventListener("click", clicks);
  stops.push(() => document.body.removeEventListener("click", clicks));
  stops.push(onThreadDrop(box, (threads) => dropped.push(threads)));
  const drags = createRoot((dispose) => {
    stops.push(dispose);
    const thread = createThreadDrag({
      list: () => list,
      folderAt: (element, threads) => (element === folder && threads.length === 1 ? folder : null),
      onFolderDrop: (_, threads) => moved.push(threads),
    });
    const pin = createListDrag({
      list: () => list,
      blocks: () => rows,
      idOf: (row) => row.dataset.pinId!,
      onDrop: (_, order) => reordered.push(order),
      isOutside: thread.isOutside,
    });
    return { thread, pin };
  });
  const send = (type: string, init: PointerEventInit) => {
    const event = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      buttons: type === "pointerup" ? 0 : 1,
      ...init,
    });
    rows[0]!.dispatchEvent(event);
    flush();
  };
  rows[0]!.addEventListener("pointerdown", (event) => {
    drags.thread.begin(event, "a", () => held);
    drags.pin.begin(event, "a");
  });
  return {
    ...drags,
    box,
    folder,
    dropped,
    moved,
    reordered,
    clicks,
    click: () => rows[0]!.click(),
    press: (init: PointerEventInit = {}) => send("pointerdown", { ...INSIDE, ...init }),
    move: (init: PointerEventInit) => send("pointermove", init),
    release: (init: PointerEventInit) => send("pointerup", init),
    key: (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      flush();
      return event;
    },
  };
}

describe("dragging threads to a message box", () => {
  it("drops every thread it carries, naming the pressed one on the way", () => {
    const held = [
      { Id: "b", Title: "Beta" },
      { Id: "a", Title: "Alpha" },
    ];
    const { thread, box, dropped, reordered, clicks, click, press, move, release } = start(held);
    press();
    move(BETWEEN);
    expect(thread.carried()).toEqual({ Title: "Alpha", Count: 2 });
    expect(box.hasAttribute("data-thread-over")).toBe(false);
    move(OVER_BOX);
    expect(box.hasAttribute("data-thread-over")).toBe(true);
    release(OVER_BOX);
    expect(dropped).toEqual([held]);
    expect(reordered).toEqual([]);
    expect(thread.carried()).toBeNull();
    expect(box.hasAttribute("data-thread-over")).toBe(false);
    click();
    expect(clicks).not.toHaveBeenCalled();
    press();
    release(INSIDE);
    click();
    expect(clicks).toHaveBeenCalledOnce();
  });

  it("still clicks after a small slip, and reorders a pin inside the list", () => {
    const { thread, reordered, dropped, clicks, click, press, move, release } = start();
    press();
    move({ clientX: 104, clientY: 12 });
    release({ clientX: 104, clientY: 12 });
    click();
    expect(clicks).toHaveBeenCalledOnce();
    press();
    move({ clientX: 100, clientY: 55 });
    expect(thread.carried()).toBeNull();
    release({ clientX: 100, clientY: 55 });
    expect(reordered).toEqual([["b", "a"]]);
    expect(dropped).toEqual([]);
  });

  it("goes back to reordering when the pointer returns to the list", () => {
    const { thread, reordered, press, move, release } = start();
    press();
    move(OVER_BOX);
    move({ clientX: 100, clientY: 55 });
    expect(thread.carried()).toBeNull();
    release({ clientX: 100, clientY: 55 });
    expect(reordered).toEqual([["b", "a"]]);
  });

  it("drops nothing away from a message box, after Escape, or without its release", () => {
    const { thread, dropped, press, move, release, key } = start();
    press();
    move(BETWEEN);
    release(BETWEEN);
    press();
    move(OVER_BOX);
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(thread.carried()).toBeNull();
    release(OVER_BOX);
    press();
    move(OVER_BOX);
    move({ ...OVER_BOX, buttons: 0 });
    release(OVER_BOX);
    expect(dropped).toEqual([]);
  });

  it("leaves a finger to the list", () => {
    const { thread, dropped, moved, press, move, release } = start();
    for (const over of [OVER_BOX, OVER_FOLDER]) {
      press({ pointerType: "touch" });
      move({ ...over, pointerType: "touch" });
      expect(thread.carried()).toBeNull();
      release({ ...over, pointerType: "touch" });
    }
    expect(dropped).toEqual([]);
    expect(moved).toEqual([]);
  });
});

describe("dragging a thread to a project's folder", () => {
  it("moves it there without reordering its pin or opening the folder", () => {
    const { thread, folder, moved, dropped, reordered, clicks, click, press, move, release } =
      start();
    press();
    move(OVER_FOLDER);
    expect(thread.carried()).toEqual({ Title: "Alpha", Count: 1 });
    expect(folder.hasAttribute("data-thread-over")).toBe(true);
    release(OVER_FOLDER);
    click();
    expect(moved).toEqual([[{ Id: "a", Title: "Alpha" }]]);
    expect(folder.hasAttribute("data-thread-over")).toBe(false);
    expect(dropped).toEqual([]);
    expect(reordered).toEqual([]);
    expect(clicks).not.toHaveBeenCalled();
  });

  it("goes on reordering over a folder that refuses what it carries", () => {
    const { thread, folder, moved, reordered, press, move, release } = start([
      { Id: "a", Title: "Alpha" },
      { Id: "b", Title: "Beta" },
    ]);
    press();
    move(OVER_FOLDER);
    expect(thread.carried()).toBeNull();
    expect(folder.hasAttribute("data-thread-over")).toBe(false);
    release(OVER_FOLDER);
    expect(moved).toEqual([]);
    expect(reordered).toEqual([["b", "a"]]);
  });
});
