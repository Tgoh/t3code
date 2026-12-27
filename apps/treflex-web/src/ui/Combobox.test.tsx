import { render } from "@solidjs/web";
import { flush, For } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import {
  Combobox,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
} from "./Combobox";

const scrolled: (string | null)[] = [];
Element.prototype.scrollIntoView = function (this: Element) {
  scrolled.push(this.textContent);
};

afterEach(() => vi.unstubAllGlobals());

async function open(touch: boolean, keepsKeyboardDown: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: touch && query === "(pointer: coarse)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  scrolled.length = 0;
  const chosen: string[] = [];
  const host = document.createElement("div");
  const trigger = document.createElement("button");
  document.body.append(host, trigger);
  const dispose = render(
    () => (
      <Combobox value="b">
        <ComboboxPopup anchor={trigger} keepsKeyboardDown={keepsKeyboardDown} onClose={() => {}}>
          <ComboboxSearchInput placeholder="Search" />
          <ComboboxList>
            <For each={["a", "b", "c"]}>
              {(name) => (
                <ComboboxItem value={name} onClick={() => chosen.push(name)}>
                  {name}
                </ComboboxItem>
              )}
            </For>
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
    trigger.remove();
  });
  flush();
  await vi.waitFor(() =>
    expect(document.activeElement?.closest('[data-slot="combobox-popup"]')).not.toBeNull(),
  );
  const press = (key: string) => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
    flush();
  };
  return { chosen, press, focused: () => (document.activeElement as HTMLElement).dataset.slot };
}

describe("ComboboxPopup", () => {
  it.each([
    { touch: true, keepsKeyboardDown: true, slot: "combobox-popup" },
    { touch: true, keepsKeyboardDown: false, slot: "combobox-input" },
    { touch: false, keepsKeyboardDown: true, slot: "combobox-input" },
  ])(
    "opens at the selected row, with the keys working, focused on $slot (touch: $touch, keyboard kept down: $keepsKeyboardDown)",
    async ({ touch, keepsKeyboardDown, slot }) => {
      const { chosen, press, focused } = await open(touch, keepsKeyboardDown);
      expect(focused()).toBe(slot);
      expect(scrolled).toEqual(["b"]);
      press("ArrowDown");
      press("Enter");
      press("ArrowUp");
      press("ArrowUp");
      press("Enter");
      expect(chosen).toEqual(["c", "a"]);
    },
  );
});
