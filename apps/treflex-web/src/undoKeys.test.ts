import { describe, expect, it } from "vite-plus/test";

import { createUndoKeys } from "./undoKeys";

function setup() {
  const state = { offer: 1 as number | null, sidebar: true, covered: false, undone: 0 };
  const keys = createUndoKeys({
    offer: () => state.offer,
    sidebarShown: () => state.sidebar,
    covered: () => state.covered,
    // As the default binding does, with a text field focused.
    matches: (event, claimed) => event.key === "z" && event.ctrlKey && claimed,
    undo: () => {
      state.undone += 1;
      state.offer = null;
    },
  });
  /** Whether the text field was kept from handling the key. */
  const press = (key: string, options: { repeat?: boolean; ctrl?: boolean } = {}) => {
    let taken = false;
    keys.onKeyDown({
      key,
      code: key,
      repeat: options.repeat ?? false,
      ctrlKey: options.ctrl ?? false,
      preventDefault: () => {
        taken = true;
      },
      stopPropagation: () => {},
    } as unknown as KeyboardEvent);
    return taken;
  };
  return { keys, state, press };
}

describe("the undo shortcut in a text field", () => {
  it("undoes a new notice once, and keeps a held key's repeats from the field", () => {
    const { state, press } = setup();
    expect(press("Control", { ctrl: true })).toBe(false);
    expect(press("z", { ctrl: true })).toBe(true);
    expect(press("z", { ctrl: true, repeat: true })).toBe(true);
    expect(state.undone).toBe(1);
    expect(press("z", { ctrl: true })).toBe(false);
  });

  it("is the field's own undo after another key or an edit, until the next notice", () => {
    const { keys, state, press } = setup();
    press("a");
    expect(press("z", { ctrl: true })).toBe(false);
    state.offer = 2;
    expect(press("z", { ctrl: true })).toBe(true);
    state.offer = 3;
    keys.onInput();
    expect(press("z", { ctrl: true })).toBe(false);
    expect(state.undone).toBe(1);
  });

  it("is the field's own undo while the sidebar is away or a page is over the thread", () => {
    const { state, press } = setup();
    state.sidebar = false;
    expect(press("z", { ctrl: true })).toBe(false);
    state.offer = 2;
    state.sidebar = true;
    state.covered = true;
    expect(press("z", { ctrl: true })).toBe(false);
    expect(state.undone).toBe(0);
  });
});
