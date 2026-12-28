import { render } from "@solidjs/web";
import { flush, Show } from "solid-js";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { type IStashDrawer, StashDrawer, useStashDrawer } from "./ComposerStash";
import { createOverlayStack, OverlayContext } from "./overlays";
import { featureTree } from "./testing/featureTree";

Element.prototype.scrollIntoView = () => {};
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

function show(ids: string[]) {
  const entries = ids.map((Id) => ({
    Id,
    CreatedAt: "2026-01-01T00:00:00.000Z",
    Text: `text ${Id}`,
    EnvironmentId: "env-1",
    Files: [],
    Oversized: [],
    Unreadable: [],
  }));
  const { runtime, Features } = featureTree({
    Environment: { Local: { $Id: "Tree/Local", Stash: entries } },
  });
  runtime.provideExternal("Minute", { read: () => Date.parse("2026-01-01T01:00:00.000Z") });
  const restore = vi.fn();
  const remove = vi.fn();
  const overlays = createOverlayStack();
  let drawer!: IStashDrawer;
  const Box = () => {
    drawer = useStashDrawer({ restore, remove });
    return (
      <Show when={drawer.open()}>
        <StashDrawer drawer={drawer} />
      </Show>
    );
  };
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <Features>
        <OverlayContext value={overlays}>
          <Box />
        </OverlayContext>
      </Features>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const taken = drawer.onKey(new KeyboardEvent("keydown", { key, ...init }));
    flush();
    return taken;
  };
  drawer.toggle();
  flush();
  return { host, overlays, drawer: () => drawer, press, restore, remove };
}

it("restores the entry the arrows reach, and swallows the held Enter that did it", () => {
  const { press, restore, drawer } = show(["a", "b", "c"]);
  press("ArrowDown");
  press("ArrowUp");
  press("ArrowUp");
  expect(press("Enter")).toBe(true);
  expect(restore.mock.calls).toEqual([["c"]]);
  expect(drawer().open()).toBe(false);
  expect(press("Enter", { repeat: true })).toBe(true);
  expect(press("Enter")).toBe(false);
  expect(restore).toHaveBeenCalledTimes(1);
});

it("deletes with Ctrl+Backspace, closing after the last entry", () => {
  const { press, remove, drawer } = show(["a"]);
  expect(press("Backspace")).toBe(false);
  expect(press("Backspace", { ctrlKey: true })).toBe(true);
  expect(remove.mock.calls).toEqual([["a"]]);
  expect(drawer().open()).toBe(false);
});

it("never lets Enter through to the box while it has nothing to restore", () => {
  const { press, restore, host } = show([]);
  expect(host.textContent).toContain("Nothing stashed yet.");
  expect(press("Enter")).toBe(true);
  expect(restore).not.toHaveBeenCalled();
});

it("closes on Escape or a press outside, and not on a press inside", () => {
  const { host, overlays, drawer } = show(["a"]);
  overlays.press(host.querySelector("li")!);
  flush();
  expect(drawer().open()).toBe(true);
  overlays.press(document.body);
  flush();
  expect(drawer().open()).toBe(false);
  drawer().toggle();
  flush();
  expect(overlays.escape()).toBe(true);
  flush();
  expect(drawer().open()).toBe(false);
});
