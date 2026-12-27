import { createRoot } from "solid-js";
import { expect, it, vi } from "vite-plus/test";

import { createFileFocus } from "./fileFocus";

it("focuses the picked file once it's shown, unless the person moved on first", () => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  const { focus, dispose } = createRoot((stop) => ({ focus: createFileFocus(), dispose: stop }));
  const focused: string[] = [];
  const show = (path: string) => focus.offer(path, () => focused.push(path));
  const frame = () => vi.advanceTimersToNextFrame();

  const leaveFirst = show("a.ts");
  focus.request("b.ts");
  frame();
  expect(focused).toEqual([]);
  leaveFirst();
  show("b.ts");
  expect(focused).toEqual([]);
  frame();
  expect(focused).toEqual(["b.ts"]);

  focus.request("b.ts");
  frame();
  expect(focused).toEqual(["b.ts", "b.ts"]);

  focus.request("c.ts");
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  show("c.ts");
  frame();
  expect(focused).toEqual(["b.ts", "b.ts"]);

  focus.request("c.ts");
  dispose();
  frame();
  expect(focused).toEqual(["b.ts", "b.ts"]);
  vi.useRealTimers();
});
