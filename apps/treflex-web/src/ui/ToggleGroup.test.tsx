import { render } from "@solidjs/web";
import { createSignal, flush, For } from "solid-js";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { Toggle, ToggleGroup } from "./ToggleGroup";

describe("ToggleGroup", () => {
  it("passes its tab stop on when the item holding it is removed", () => {
    const [items, setItems] = createSignal(["a", "b", "c"]);
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => (
        <ToggleGroup value={["b"]} onValueChange={() => {}}>
          <For each={items()}>{(item) => <Toggle value={item}>{item}</Toggle>}</For>
        </ToggleGroup>
      ),
      host,
    );
    onTestFinished(() => {
      dispose();
      host.remove();
    });
    flush();
    const stops = () =>
      [...host.querySelectorAll("button")]
        .filter((button) => button.tabIndex === 0)
        .map((button) => button.textContent);
    host.querySelectorAll("button")[2]!.focus();
    flush();
    expect(stops()).toEqual(["c"]);
    setItems(["a", "b"]);
    flush();
    expect(stops()).toEqual(["a"]);
  });
});
