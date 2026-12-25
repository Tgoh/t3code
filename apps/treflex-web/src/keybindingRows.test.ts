import type { ResolvedKeybindingsConfig } from "@t3tools/contracts";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
  parseKeybindingShortcut,
} from "@t3tools/shared/keybindings";
import { describe, expect, it } from "vite-plus/test";

import { commandLabel, keybindingGroups } from "./keybindingRows";
import { formatShortcutKeyParts } from "./keybindings";

const groupOf = (keybindings: ResolvedKeybindingsConfig, command: string) =>
  keybindingGroups(keybindings).find((group) => group.Rows.some((row) => row.Command === command))
    ?.Title;

describe("keybindingGroups", () => {
  it("groups Back and Forward under Navigation", () => {
    expect(groupOf(DEFAULT_RESOLVED_KEYBINDINGS, "navigation.back")).toBe("Navigation");
    expect(groupOf(DEFAULT_RESOLVED_KEYBINDINGS, "navigation.forward")).toBe("Navigation");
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
    const row = keybindingGroups(rules)
      .flatMap((group) => group.Rows)
      .find((held) => held.Command === "sidebar.toggle" && held.Key === "mod++");
    expect(formatShortcutKeyParts(row!.Shortcut, "Win32")).toEqual(["Ctrl", "+"]);
  });
});
