import { type JSX, render } from "@solidjs/web";
import { createSignal, flush, For } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";

import "../index.css";
import {
  Combobox,
  ComboboxItem,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxList,
} from "./Combobox";
import { Dialog, DialogPanel, DialogPopup } from "./Dialog";
import { Presence } from "./Presence";
import { ScrollArea } from "./ScrollArea";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

function mount(view: () => JSX.Element, style = "width:200px;height:200px") {
  const host = document.createElement("div");
  host.style.cssText = style;
  document.body.append(host);
  disposers.push(render(view, host));
  flush();
  return host;
}

const one = <T extends HTMLElement = HTMLElement>(slot: string, more = "") =>
  document.querySelector<T>(`[data-slot=${slot}]${more}`)!;
const viewport = () => one("scroll-area-viewport");
const bar = (orientation: "vertical" | "horizontal") =>
  one("scroll-area-scrollbar", `[data-orientation=${orientation}]`);
const thumbOf = (track: HTMLElement) => track.firstElementChild as HTMLElement;

type IMouse = "mousePressed" | "mouseMoved" | "mouseReleased";
/** A real mouse event at a point in the page, whatever is under it. */
async function mouse(type: IMouse, x: number, y: number, held = type !== "mouseReleased") {
  const frame = window.frameElement?.getBoundingClientRect();
  const scale = frame === undefined ? 1 : frame.width / window.innerWidth;
  await (cdp() as unknown as { send: (name: string, input: object) => Promise<void> }).send(
    "Input.dispatchMouseEvent",
    {
      type,
      x: (frame?.left ?? 0) + x * scale,
      y: (frame?.top ?? 0) + y * scale,
      button: held || type === "mouseReleased" ? "left" : "none",
      buttons: held ? 1 : 0,
      clickCount: type === "mouseMoved" ? 0 : 1,
    },
  );
}
const middle = (element: HTMLElement) => {
  const rect = element.getBoundingClientRect();
  return [rect.left + rect.width / 2, rect.top + rect.height / 2] as const;
};

describe("overlay scrollbars", () => {
  it("shows a bar only for an axis that overflows, and follows the content's size", async () => {
    const [size, setSize] = createSignal({ width: 100, height: 100 });
    mount(() => (
      <ScrollArea overlayScrollbars>
        <div style={{ width: `${size().width}px`, height: `${size().height}px` }} />
      </ScrollArea>
    ));
    await vi.waitFor(() => expect(viewport().tabIndex).toBe(-1));
    expect(bar("vertical")).toBeNull();

    setSize({ width: 100, height: 800 });
    await vi.waitFor(() => expect(thumbOf(bar("vertical")).offsetHeight).toBe(48));
    expect(bar("horizontal")).toBeNull();
    expect(viewport().clientWidth).toBe(200);

    setSize({ width: 400, height: 800 });
    await vi.waitFor(() => expect(thumbOf(bar("horizontal")).offsetWidth).toBe(93));
    expect(bar("vertical").offsetHeight).toBe(186);

    setSize({ width: 100, height: 100 });
    await vi.waitFor(() => expect(bar("vertical")).toBeNull());
  });

  it("jumps to a press on the track, then drags, and stops at the release", async () => {
    mount(() => (
      <ScrollArea overlayScrollbars>
        <div style={{ height: "1000px" }} />
      </ScrollArea>
    ));
    await vi.waitFor(() => expect(bar("vertical")).not.toBeNull());
    await vi.waitFor(() => expect(thumbOf(bar("vertical")).style.height).not.toBe(""));
    const [x, y] = middle(bar("vertical"));
    await mouse("mousePressed", x, y);
    expect(viewport().scrollTop).toBeCloseTo(400, -1);
    const room = bar("vertical").offsetHeight - thumbOf(bar("vertical")).offsetHeight;
    await mouse("mouseMoved", x - 60, y + room / 4);
    await vi.waitFor(() => expect(viewport().scrollTop).toBeCloseTo(600, -1));
    await mouse("mouseReleased", x - 60, y + room / 4);
    const left = viewport().scrollTop;
    await mouse("mouseMoved", x, y, false);
    expect(viewport().scrollTop).toBe(left);
  });

  it("drags and jumps the right way in a right-to-left scroller", async () => {
    mount(
      () => (
        <ScrollArea overlayScrollbars>
          <div style={{ width: "1000px", height: "20px" }} />
        </ScrollArea>
      ),
      "width:200px;height:200px;direction:rtl",
    );
    await vi.waitFor(() => expect(bar("horizontal")).not.toBeNull());
    await vi.waitFor(() => expect(thumbOf(bar("horizontal")).style.width).not.toBe(""));
    const track = bar("horizontal").getBoundingClientRect();
    expect(thumbOf(bar("horizontal")).getBoundingClientRect().right).toBeCloseTo(track.right, 0);
    await mouse("mousePressed", track.left + 1, track.top + 3);
    await vi.waitFor(() => expect(viewport().scrollLeft).toBe(-800));
    await mouse("mouseMoved", track.right, track.top + 3);
    await vi.waitFor(() => expect(viewport().scrollLeft).toBe(0));
    await mouse("mouseReleased", track.right, track.top + 3);
  });

  it("shows while the reader scrolls, hides after, and stays hidden for a script's scroll", async () => {
    // A pointer left over the scroller by an earlier test would make its scrolls the reader's.
    await mouse("mouseMoved", 300, 400, false);
    mount(() => (
      <ScrollArea overlayScrollbars>
        <div style={{ height: "1000px" }} />
      </ScrollArea>
    ));
    await vi.waitFor(() => expect(bar("vertical")).not.toBeNull());
    const scrolled = () =>
      new Promise((resolve) => viewport().addEventListener("scroll", resolve, { once: true }));
    let done = scrolled();
    viewport().scrollTop = 50;
    await done;
    expect(bar("vertical").hasAttribute("data-scrolling")).toBe(false);

    done = scrolled();
    viewport().dispatchEvent(new WheelEvent("wheel"));
    viewport().scrollTop = 100;
    await done;
    expect(bar("vertical").hasAttribute("data-scrolling")).toBe(true);
    await vi.waitFor(() => expect(bar("vertical").hasAttribute("data-scrolling")).toBe(false));
  });

  it("scrolls for the wheel over the track, and lets it through at the end", async () => {
    mount(() => (
      <ScrollArea overlayScrollbars>
        <div style={{ height: "1000px" }} />
      </ScrollArea>
    ));
    await vi.waitFor(() => expect(bar("vertical")).not.toBeNull());
    const wheel = (deltaY: number) => {
      const event = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true });
      bar("vertical").dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheel(5000)).toBe(true);
    expect(viewport().scrollTop).toBe(800);
    expect(wheel(10)).toBe(false);
  });
});

describe("in the shared parts", () => {
  it("keeps a dialog open, and its focus, through a press and a drag released outside it", async () => {
    const onClose = vi.fn();
    mount(() => (
      <Presence when={true}>
        {() => (
          <Dialog onClose={onClose}>
            <DialogPopup>
              <DialogPanel>
                <input data-testid="field" />
                <div style={{ height: "3000px" }} />
              </DialogPanel>
            </DialogPopup>
          </Dialog>
        )}
      </Presence>
    ));
    await vi.waitFor(() => expect(thumbOf(bar("vertical")).style.height).not.toBe(""));
    const field = document.querySelector<HTMLInputElement>("[data-testid=field]")!;
    field.focus();
    const [x, y] = middle(thumbOf(bar("vertical")));
    await mouse("mousePressed", x, y);
    await mouse("mouseMoved", 2, y + 40);
    await vi.waitFor(() => expect(viewport().scrollTop).toBeGreaterThan(0));
    await mouse("mouseReleased", 2, y + 40);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  it("keeps a combobox open through a drag over its rows, and its arrow keys scroll the row in", async () => {
    const onClose = vi.fn();
    const chosen = vi.fn();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    mount(() => (
      <Combobox value={null}>
        <Presence when={true}>
          {() => (
            <ComboboxPopup anchor={anchor} onClose={onClose} class="h-60 w-60">
              <ComboboxSearchInput aria-label="Search" />
              <ComboboxList>
                <For each={Array.from({ length: 60 }, (_, index) => `row ${index}`)}>
                  {(row) => (
                    <ComboboxItem value={row} onClick={() => chosen(row)}>
                      {row}
                    </ComboboxItem>
                  )}
                </For>
              </ComboboxList>
            </ComboboxPopup>
          )}
        </Presence>
      </Combobox>
    ));
    await vi.waitFor(() => expect(thumbOf(bar("vertical")).style.height).not.toBe(""));
    const input = document.querySelector("input")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
    const [x, y] = middle(thumbOf(bar("vertical")));
    await mouse("mousePressed", x, y);
    await mouse("mouseMoved", x - 80, y + 30);
    await vi.waitFor(() => expect(viewport().scrollTop).toBeGreaterThan(0));
    await mouse("mouseReleased", x - 80, y + 30);
    expect(onClose).not.toHaveBeenCalled();
    expect(chosen).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);

    viewport().scrollTop = 0;
    await mouse("mouseMoved", 1, 1, false);
    await userEvent.keyboard("{ArrowUp}");
    const last = document.querySelector<HTMLElement>("[data-highlighted]")!;
    expect(last.textContent).toBe("row 59");
    const [row, view] = [last.getBoundingClientRect(), viewport().getBoundingClientRect()];
    expect(row.bottom).toBeLessThanOrEqual(view.bottom + 1);
  });
});
