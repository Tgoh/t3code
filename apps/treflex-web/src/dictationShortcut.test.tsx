import type { VoiceShortcutMode } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { holdDictation } from "./dictationShortcut";

let now = 0;
beforeEach(() => {
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  window.dispatchEvent(new Event("blur"));
  vi.restoreAllMocks();
});

const key = (type: string, name: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent(type, { key: name, code: `Key${name.toUpperCase()}`, ...init });

function press(mode: VoiceShortcutMode) {
  const release = vi.fn<() => void>();
  holdDictation(key("keydown", "d", { ctrlKey: true }), mode, release);
  return release;
}

const after = (milliseconds: number, event: Event) => {
  now += milliseconds;
  window.dispatchEvent(event);
};

describe("letting go of the dictation shortcut", () => {
  it("ends the recording in Hold always, in Auto after a hold, and in Toggle never", () => {
    for (const [mode, held, ends] of [
      ["hold", 50, 1],
      ["auto", 299, 0],
      ["auto", 300, 1],
      ["toggle", 5_000, 0],
    ] as const) {
      const release = press(mode);
      after(held, key("keyup", "d"));
      expect(release, `${mode} held ${held} ms`).toHaveBeenCalledTimes(ends);
    }
  });

  it("counts a modifier's keyup or the window losing focus, once, and no other key's", () => {
    const release = press("hold");
    after(400, key("keyup", "x"));
    expect(release).not.toHaveBeenCalled();
    after(0, new KeyboardEvent("keyup", { key: "Control", code: "ControlLeft" }));
    after(0, key("keyup", "d"));
    expect(release).toHaveBeenCalledOnce();

    const blurred = press("hold");
    after(400, new Event("blur"));
    expect(blurred).toHaveBeenCalledOnce();
  });

  it("does nothing once Escape has cancelled", () => {
    const release = press("hold");
    after(400, new KeyboardEvent("keydown", { key: "Escape" }));
    after(0, key("keyup", "d"));
    expect(release).not.toHaveBeenCalled();
  });
});
