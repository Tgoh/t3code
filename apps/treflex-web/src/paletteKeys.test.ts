import { describe, expect, it } from "vite-plus/test";

import { paletteKey } from "./paletteKeys";

const press = (key: string, extra: Partial<KeyboardEvent> = {}) =>
  ({
    key,
    repeat: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...extra,
  }) as KeyboardEvent;

describe("paletteKey", () => {
  const root = { InSubmenu: false, Query: "" };
  const submenu = { InSubmenu: true, Query: "" };

  it("steps Escape back out of a submenu, and leaves it to close the root", () => {
    expect(paletteKey(press("Escape"), submenu)).toBe("back");
    expect(paletteKey(press("Escape"), { ...submenu, Query: "abc" })).toBe("back");
    expect(paletteKey(press("Escape"), root)).toBeNull();
  });

  it("ignores a held Escape, so only a fresh press steps back or closes", () => {
    expect(paletteKey(press("Escape", { repeat: true }), submenu)).toBe("ignore");
    expect(paletteKey(press("Escape", { repeat: true }), root)).toBe("ignore");
  });

  it("steps back on a plain Backspace in an empty submenu query only", () => {
    expect(paletteKey(press("Backspace"), submenu)).toBe("back");
    expect(paletteKey(press("Backspace"), { ...submenu, Query: "a" })).toBeNull();
    expect(paletteKey(press("Backspace"), root)).toBeNull();
    expect(paletteKey(press("Backspace", { repeat: true }), submenu)).toBeNull();
    for (const modifier of ["ctrlKey", "shiftKey", "altKey", "metaKey"] as const)
      expect(paletteKey(press("Backspace", { [modifier]: true }), submenu)).toBeNull();
  });
});
