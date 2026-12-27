import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { RetentionControl } from "./RetentionControl";

function mount(initial: number | null, min = 1) {
  const saves: (number | null)[] = [];
  const answer = { taken: true };
  const [value, setValue] = createSignal(initial);
  const host = document.body.appendChild(document.createElement("div"));
  const outside = document.body.appendChild(document.createElement("button"));
  const dispose = render(
    () => (
      <RetentionControl
        label="Delete inactive worktrees"
        min={min}
        value={value()}
        onSave={async (next) => {
          saves.push(next);
          if (answer.taken) setValue(next);
          return answer.taken;
        }}
      />
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
    outside.remove();
  });
  flush();
  const field = () => host.querySelector("input");
  const toggle = () => host.querySelector<HTMLElement>("[role=switch]")!;
  const press = (key: string) => {
    field()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    flush();
  };
  return {
    saves,
    answer,
    age: () => field()?.value ?? null,
    on: () => toggle().getAttribute("aria-checked") === "true",
    flip: () => {
      toggle().click();
      flush();
    },
    type: (text: string) => {
      const input = field()!;
      input.focus();
      input.value = text;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      flush();
    },
    step: (direction: "Increase" | "Decrease") => {
      host.querySelector<HTMLElement>(`[aria-label^="${direction}"]`)!.click();
      flush();
    },
    press,
    leave: () => {
      outside.focus();
      flush();
    },
    answered: async () => {
      await Promise.resolve();
      await Promise.resolve();
      flush();
    },
  };
}

describe("a cleanup rule's age", () => {
  it("saves nothing when switched on, and switches back off when left untouched", () => {
    const control = mount(null);
    control.flip();
    expect([control.on(), control.age(), control.saves]).toEqual([true, "8", []]);
    control.leave();
    expect([control.on(), control.saves]).toEqual([false, []]);
  });

  it("saves the offered age of a new rule on Enter", async () => {
    const control = mount(null);
    control.flip();
    control.press("Enter");
    await control.answered();
    expect([control.on(), control.age(), control.saves]).toEqual([true, "8", [8]]);
  });

  it("holds a new rule's stepped age until focus leaves, so no step past it is saved", async () => {
    const control = mount(null);
    control.flip();
    control.step("Increase");
    control.step("Increase");
    expect([control.age(), control.saves]).toEqual(["10", []]);
    control.leave();
    await control.answered();
    expect([control.on(), control.saves]).toEqual([true, [10]]);
  });

  it("saves a typed age on leaving, within its bounds, and drops one it can't read", async () => {
    const control = mount(30);
    control.type("0");
    control.leave();
    await control.answered();
    expect([control.age(), control.saves]).toEqual(["1", [1]]);
    control.type("soon");
    control.leave();
    expect([control.age(), control.saves]).toEqual(["1", [1]]);
  });

  it("puts the saved age back on Escape", () => {
    const control = mount(30);
    control.type("3");
    control.press("Escape");
    control.leave();
    expect([control.age(), control.saves]).toEqual(["30", []]);
  });

  it("saves only the switch-off when an edited rule is switched off", async () => {
    const control = mount(30);
    control.type("3");
    control.flip();
    control.leave();
    await control.answered();
    expect([control.on(), control.saves]).toEqual([false, [null]]);
  });

  it("goes back to what's saved when the server refuses", async () => {
    const control = mount(30);
    control.answer.taken = false;
    control.type("3");
    control.press("Enter");
    await control.answered();
    expect([control.age(), control.saves]).toEqual(["30", [3]]);
    control.flip();
    expect(control.on()).toBe(false);
    await control.answered();
    expect([control.on(), control.age()]).toEqual([true, "30"]);
  });
});
