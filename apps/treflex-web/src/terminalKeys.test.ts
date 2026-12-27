import { describe, expect, it } from "vite-plus/test";

import { terminalKeyData } from "./terminalKeys";

describe("terminalKeyData", () => {
  const press = (
    key: string,
    held: "altKey" | "ctrlKey" | "metaKey",
    extra: { shiftKey?: boolean } = {},
  ) => ({
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    [held]: true,
    ...extra,
  });
  const linux = { Platform: "Linux x86_64", WindowsHost: false, AlternateScreen: false };
  const mac = { ...linux, Platform: "MacIntel" };
  const sent = (terminal: typeof linux) =>
    [
      press("ArrowLeft", "altKey"),
      press("ArrowRight", "metaKey"),
      press("Backspace", "metaKey"),
      press("k", "metaKey"),
      press("l", "ctrlKey"),
    ].map((event) => terminalKeyData(event, terminal));

  it("moves by word with Alt everywhere, and by line, deletes and clears with Cmd on a Mac only", () => {
    expect(sent(mac)).toEqual(["\u001bb", "\u0005", "\u0015", "\u000c", "\u000c"]);
    expect(sent(linux)).toEqual(["\u001bb", null, null, null, "\u000c"]);
  });

  it("only clears on a Windows host, whose shells don't edit the line with those", () => {
    expect(sent({ ...mac, WindowsHost: true })).toEqual([null, null, null, "\u000c", "\u000c"]);
  });

  it("leaves arrows to a full-screen program, and Shift to the emulator", () => {
    const left = press("ArrowLeft", "altKey");
    expect(terminalKeyData(left, { ...linux, AlternateScreen: true })).toBeNull();
    expect(terminalKeyData({ ...left, shiftKey: true }, linux)).toBeNull();
  });
});
