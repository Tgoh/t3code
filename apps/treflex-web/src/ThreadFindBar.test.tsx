import { afterEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import { FOCUS_OPEN_COMPOSER_EVENT } from "./composerFocus";
import { focusAfterFind } from "./ThreadFindBar";
import { ON_SCREEN_KEYBOARD_QUERY } from "./viewport";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["the open thread", false, false],
  ["the open thread", false, true],
  ["a side chat", true, false],
  ["a side chat", true, true],
])("closing find in %s focuses its message box, except on touch", (_, side, touch) => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: touch && query === ON_SCREEN_KEYBOARD_QUERY,
  }));
  const main = document.createElement("main");
  main.innerHTML = `<div ${side ? "data-side-pane" : ""}><div class="composer-lane">
    <div data-composer-editor tabindex="0"></div></div></div>`;
  document.body.append(main);
  const asked = vi.fn();
  window.addEventListener(FOCUS_OPEN_COMPOSER_EVENT, asked);
  onTestFinished(() => {
    window.removeEventListener(FOCUS_OPEN_COMPOSER_EVENT, asked);
    main.remove();
  });
  focusAfterFind(main.querySelector(".composer-lane")!);
  expect(asked).toHaveBeenCalledTimes(side || touch ? 0 : 1);
  expect(document.activeElement?.matches("[data-composer-editor]")).toBe(side && !touch);
});
