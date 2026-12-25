import { describe, expect, it } from "vite-plus/test";

import { keybindingsWarnings } from "./keybindingsWarning";

const issues = (messages: readonly string[]) =>
  messages.map((message, index) => ({ kind: "keybindings.invalid-entry", message, index }));

describe("invalid keybindings warning", () => {
  it("warns once when a save and the file watcher report the same issue", () => {
    let now = 0;
    const warn = keybindingsWarnings(() => now);

    expect(warn(issues(["unknown command"]))).toBe("unknown command");
    now = 100;
    expect(warn(issues(["unknown command"]))).toBeNull();

    now = 200;
    expect(warn(issues(["bad shortcut"]))).toBe("bad shortcut");

    now = 5_000;
    expect(warn(issues(["bad shortcut"]))).toBe("bad shortcut");
    now = 5_100;
    expect(warn(issues([]))).toBeNull();
    now = 5_200;
    expect(warn(issues(["bad shortcut"]))).toBe("bad shortcut");
  });

  it("warns about a file already invalid at connect once per distinct problem", () => {
    let now = 0;
    const warn = keybindingsWarnings(() => now);
    expect(warn(issues(["unknown command"]), "snapshot")).toBe("unknown command");
    now = 10_000;
    expect(warn(issues(["unknown command"]), "snapshot")).toBeNull();
    expect(warn(issues(["bad shortcut"]), "snapshot")).toBe("bad shortcut");
    expect(warn(issues([]), "snapshot")).toBeNull();
    now = 20_000;
    expect(warn(issues(["bad shortcut"]), "snapshot")).toBe("bad shortcut");
  });

  it("doesn't warn again at reconnect about what a reload already reported", () => {
    let now = 0;
    const warn = keybindingsWarnings(() => now);
    expect(warn(issues(["unknown command"]))).toBe("unknown command");
    now = 10_000;
    expect(warn(issues(["unknown command"]), "snapshot")).toBeNull();
  });

  it("ignores issues that aren't the keybindings'", () => {
    const warn = keybindingsWarnings(() => 0);
    expect(warn([{ kind: "settings.malformed-config", message: "bad settings" }])).toBeNull();
  });
});
