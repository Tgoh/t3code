import type { ResolvedKeybindingsConfig } from "@t3tools/contracts";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
  parseKeybindingShortcut,
} from "@t3tools/shared/keybindings";
import { describe, expect, it } from "vite-plus/test";

import {
  commandLabel,
  conflictLabels,
  groupKeybindingRows,
  keybindingRows,
  matchingKeybindingRows,
} from "./keybindingRows";
import { formatShortcutKeyParts } from "./keybindings";

const rowsOf = (keybindings: ResolvedKeybindingsConfig) => keybindingRows(keybindings, "Win32");
const custom = (...rules: Parameters<typeof compileResolvedKeybindingsConfig>[0][number][]) =>
  rowsOf(compileResolvedKeybindingsConfig(rules));
const groupOf = (keybindings: ResolvedKeybindingsConfig, command: string) =>
  groupKeybindingRows(rowsOf(keybindings)).find((group) =>
    group.Rows.some((row) => row.Command === command),
  )?.Title;

describe("groupKeybindingRows", () => {
  it("groups Back and Forward under Navigation", () => {
    expect(groupOf(DEFAULT_RESOLVED_KEYBINDINGS, "navigation.back")).toBe("Navigation");
    expect(groupOf(DEFAULT_RESOLVED_KEYBINDINGS, "navigation.forward")).toBe("Navigation");
  });
});

describe("keybindingRows", () => {
  it("lists a command that has no shortcut, unassigned", () => {
    const row = rowsOf(DEFAULT_RESOLVED_KEYBINDINGS).find((held) => held.Binding === null);
    expect(row).toMatchObject({ Key: "", Source: "Default", Unassigned: true, DefaultKey: null });
  });

  it("finds the default a changed shortcut replaced", () => {
    const original = rowsOf(DEFAULT_RESOLVED_KEYBINDINGS).find(
      (held) => held.Command === "sidebar.toggle",
    )!;
    const row = custom({ key: "mod+alt+9", command: "sidebar.toggle" }).find(
      (held) => held.Command === "sidebar.toggle" && held.Key === "mod+alt+9",
    );
    expect(row).toMatchObject({
      Source: "Custom",
      Unassigned: false,
      DefaultKey: original.Key,
      DefaultWhen: original.When,
    });
  });

  it("shows a default turned off as unassigned", () => {
    const original = rowsOf(DEFAULT_RESOLVED_KEYBINDINGS).find(
      (held) => held.Command === "sidebar.toggle",
    )!;
    const row = custom({ key: original.Key, command: "sidebar.toggle", when: "false" }).find(
      (held) => held.Command === "sidebar.toggle" && held.When === "false",
    );
    expect(row).toMatchObject({ Source: "Custom", Unassigned: true, DefaultKey: original.Key });
  });
});

describe("conflictLabels", () => {
  const rows = custom(
    { key: "ctrl+alt+9", command: "sidebar.toggle", when: "terminalFocus" },
    { key: "mod+alt+8", command: "usage.open", when: "false" },
  );
  const against = (Key: string, When: string) =>
    conflictLabels(rows, { RowId: null, Key, When }, "Win32");

  it("treats mod as Ctrl off a Mac, and an empty condition as always", () => {
    expect(against("mod+alt+9", "")).toEqual(["Sidebar: Toggle"]);
    expect(against("mod+alt+9", "terminalFocus")).toEqual(["Sidebar: Toggle"]);
    expect(conflictLabels(rows, { RowId: null, Key: "mod+alt+9", When: "" }, "MacIntel")).toEqual(
      [],
    );
  });

  it("lets different conditions and turned-off shortcuts share a key", () => {
    expect(against("mod+alt+9", "previewOpen")).toEqual([]);
    expect(against("mod+alt+8", "")).toEqual([]);
  });

  it("doesn't warn a row about itself", () => {
    const row = rows.find((held) => held.Key === "ctrl+alt+9")!;
    expect(conflictLabels(rows, { RowId: row.Id, Key: row.Key, When: "" }, "Win32")).toEqual([]);
  });
});

describe("matchingKeybindingRows", () => {
  const rows = custom({ key: "mod+alt+9", command: "sidebar.toggle", when: "terminalFocus" });
  const finds = (query: string) =>
    matchingKeybindingRows(rows, query, "Win32").some((row) => row.Key === "mod+alt+9");

  it("finds keys in any order and spelling", () => {
    expect(finds("ctrl+alt+9")).toBe(true);
    expect(finds("9 option control")).toBe(true);
    expect(finds("ctrl+shift+9")).toBe(false);
  });

  it("finds a name, a condition and a source", () => {
    expect(finds("sidebar: tog")).toBe(true);
    expect(finds("terminalfocus")).toBe(true);
    expect(finds("custom")).toBe(true);
  });
});

describe("commandLabel", () => {
  it("uses stock's labels for the newer commands", () => {
    expect(commandLabel("navigation.back")).toBe("Navigation: Back");
    expect(commandLabel("composer.sendAndNextThread")).toBe("Composer: Send and Go to Next Thread");
    expect(commandLabel("thread.copyReference")).toBe("Copy Link: Right Panel or Thread");
    expect(commandLabel("thread.toggleRead")).toBe("Thread: Toggle Read/Unread");
    expect(commandLabel("thread.popout")).toBe("Thread: Pop Out into Window");
    expect(commandLabel("usage.open")).toBe("Usage: Toggle");
    expect(commandLabel("thread.pin")).toBe("Thread: Pin");
    expect(commandLabel("thread.jump.3")).toBe("Thread: Jump: 3");
    expect(commandLabel("script.run-tests.run")).toBe("Run Script: Run Tests");
  });
});

describe("keybinding pills", () => {
  const caps = (key: string, platform: string) =>
    formatShortcutKeyParts(parseKeybindingShortcut(key)!, platform);

  it("draws a plus key and names keys as stock's pills do", () => {
    expect(caps("mod++", "Win32")).toEqual(["Ctrl", "+"]);
    expect(caps("mod+escape", "Win32")).toEqual(["Ctrl", "Esc"]);
    expect(caps("alt+arrowup", "Win32")).toEqual(["Alt", "Up"]);
  });

  it("orders and names modifiers for the platform", () => {
    expect(caps("mod+shift+k", "MacIntel")).toEqual(["⇧", "⌘", "K"]);
    expect(caps("ctrl+alt+k", "MacIntel")).toEqual(["⌃", "⌥", "K"]);
    expect(caps("mod+shift+k", "Win32")).toEqual(["Ctrl", "Shift", "K"]);
    expect(caps("meta+k", "Win32")).toEqual(["Meta", "K"]);
  });

  it("keeps a row's shortcut for its pill", () => {
    const rules = compileResolvedKeybindingsConfig([{ key: "mod++", command: "sidebar.toggle" }]);
    const row = rowsOf(rules).find(
      (held) => held.Command === "sidebar.toggle" && held.Key === "mod++",
    );
    expect(formatShortcutKeyParts(row!.Binding!.shortcut, "Win32")).toEqual(["Ctrl", "+"]);
  });
});
