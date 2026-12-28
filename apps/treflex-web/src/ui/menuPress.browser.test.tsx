import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "../index.css";
import { MenuItem, MenuPopup, MenuSub, MenuSubPopup, MenuSubTrigger } from "./Menu";
import { installMenuPress } from "./menuPress";
import { Presence } from "./Presence";

function show() {
  const host = document.createElement("div");
  host.style.padding = "40px";
  document.body.append(host);
  const picked = vi.fn();
  const Example = () => {
    const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
    return (
      <>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded="false"
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          Open
        </button>
        <Presence when={anchor()} keyed>
          {(trigger) => (
            <MenuPopup anchor={trigger()} onClose={() => setAnchor(null)}>
              <MenuItem onClick={() => picked("one")}>One</MenuItem>
              <MenuItem disabled onClick={() => picked("off")}>
                Off
              </MenuItem>
              <MenuSub>
                <MenuSubTrigger>More</MenuSubTrigger>
                <MenuSubPopup>
                  <MenuItem onClick={() => picked("deep")}>Deep</MenuItem>
                </MenuSubPopup>
              </MenuSub>
            </MenuPopup>
          )}
        </Presence>
      </>
    );
  };
  const uninstall = installMenuPress();
  const dispose = render(() => <Example />, host);
  onTestFinished(() => {
    dispose();
    uninstall();
    host.remove();
  });
  return { trigger: host.querySelector("button")!, picked };
}

const popup = () => document.querySelector<HTMLElement>('[data-slot="menu-popup"]:not([inert] *)');
const row = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
    item.textContent.startsWith(text),
  )!;

function mouse(type: "down" | "up", target: Element, at: number) {
  const box = target.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    pointerType: "mouse",
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
  };
  target.dispatchEvent(new PointerEvent(`pointer${type}`, init));
  const event = new MouseEvent(`mouse${type}`, init);
  Object.defineProperty(event, "timeStamp", { value: at });
  target.dispatchEvent(event);
}

const PRESSED_AT = 1_000;
const HELD_UNTIL = 1_300;

async function press(trigger: Element) {
  mouse("down", trigger, PRESSED_AT);
  await expect.poll(popup).not.toBeNull();
}

async function closeByPress(trigger: Element) {
  mouse("down", trigger, PRESSED_AT);
  mouse("up", trigger, HELD_UNTIL);
  await expect.poll(popup).toBeNull();
}

it("opens on the press, stays open through a click, and closes on the next one", async () => {
  const { trigger } = show();
  await userEvent.click(trigger);
  await expect.poll(popup).not.toBeNull();
  await expect.poll(() => popup()!.contains(document.activeElement)).toBe(true);
  expect(document.querySelector("[data-highlighted]")).toBeNull();
  await userEvent.click(trigger);
  await expect.poll(popup).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("picks the item a held press is released over, and closes", async () => {
  const { trigger, picked } = show();
  await press(trigger);
  mouse("up", row("One"), HELD_UNTIL);
  expect(picked.mock.calls).toEqual([["one"]]);
  await expect.poll(popup).toBeNull();
});

it("picks nothing from a quick release, a disabled item or a submenu's row", async () => {
  const { trigger, picked } = show();
  await press(trigger);
  mouse("up", row("One"), PRESSED_AT + 100);
  expect(popup()).not.toBeNull();
  await closeByPress(trigger);
  await press(trigger);
  mouse("up", row("Off"), HELD_UNTIL);
  expect(popup()).not.toBeNull();
  await closeByPress(trigger);
  await press(trigger);
  mouse("up", row("More"), HELD_UNTIL);
  expect(popup()).not.toBeNull();
  expect(picked).not.toHaveBeenCalled();
});

it("closes when a held press is released away from the menu", async () => {
  const { trigger, picked } = show();
  await press(trigger);
  document.documentElement.dispatchEvent(
    new MouseEvent("mouseup", { bubbles: true, clientX: 600, clientY: 500 }),
  );
  await expect.poll(popup).toBeNull();
  expect(picked).not.toHaveBeenCalled();
});
