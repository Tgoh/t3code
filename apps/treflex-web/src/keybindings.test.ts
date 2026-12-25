import type { KeybindingCommand, KeybindingRule } from "@t3tools/contracts";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
} from "@t3tools/shared/keybindings";
import { trackKeyboardLayout } from "@t3tools/shared/keyboardLayout";
import { describe, expect, it } from "vite-plus/test";

import {
  adjacentThread,
  newThreadProject,
  pinShortcutAction,
  resolveShortcutCommand,
  shortcutContextForCommand,
  shortcutLabel,
  withShortcut,
} from "./keybindings";

const WINDOWS = "Win32";
const MAC = "MacIntel";
const idle = { terminalFocus: false, editableFocus: false };

const key = (
  key: string,
  modifiers: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> = {},
) =>
  ({
    key,
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  }) as KeyboardEvent;

describe("resolveShortcutCommand", () => {
  it("dispatches the default palette, sidebar, new thread and thread traversal shortcuts", () => {
    const resolve = (event: KeyboardEvent, platform = WINDOWS) =>
      resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS, idle, platform);
    expect(resolve(key("k", { ctrlKey: true }))).toBe("commandPalette.toggle");
    expect(resolve(key("k", { metaKey: true }), MAC)).toBe("commandPalette.toggle");
    expect(resolve(key("b", { ctrlKey: true }))).toBe("sidebar.toggle");
    expect(resolve(key("o", { ctrlKey: true, shiftKey: true }))).toBe("chat.new");
    expect(resolve(key("n", { ctrlKey: true, shiftKey: true }))).toBe("chat.newLocal");
    expect(resolve(key("]", { ctrlKey: true, shiftKey: true }))).toBe("thread.next");
    expect(resolve(key("[", { ctrlKey: true, shiftKey: true }))).toBe("thread.previous");
    expect(resolve(key("k"))).toBeNull();
  });

  it("renames on Ctrl+Alt+R from the page or the composer, leaving fields and the terminal", () => {
    const resolve = (context: Record<string, boolean>) =>
      resolveShortcutCommand(
        key("r", { ctrlKey: true, altKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        { ...idle, ...context },
        WINDOWS,
      );
    expect(resolve({})).toBe("thread.rename");
    expect(resolve({ editableFocus: true, composerFocus: true })).toBe("thread.rename");
    expect(resolve({ editableFocus: true })).toBeNull();
    expect(resolve({ terminalFocus: true })).toBeNull();
    expect(
      resolveShortcutCommand(
        key("r", { ctrlKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        idle,
        WINDOWS,
      ),
    ).toBeNull();
    expect(shortcutLabel(DEFAULT_RESOLVED_KEYBINDINGS, "thread.rename", WINDOWS)).toBe(
      "Ctrl+Alt+R",
    );
  });

  it("honours when clauses, such as the terminal keeping its own keys", () => {
    expect(
      resolveShortcutCommand(
        key("k", { ctrlKey: true }),
        DEFAULT_RESOLVED_KEYBINDINGS,
        { terminalFocus: true, editableFocus: false },
        WINDOWS,
      ),
    ).toBeNull();
    const rules = compileResolvedKeybindingsConfig([
      { key: "mod+j", command: "sidebar.toggle", when: "isMac" },
      { key: "mod+l", command: "sidebar.toggle", when: "constructor" },
    ]);
    const resolve = (event: KeyboardEvent, platform: string) =>
      resolveShortcutCommand(event, rules, idle, platform);
    expect(resolve(key("j", { metaKey: true }), MAC)).toBe("sidebar.toggle");
    expect(resolve(key("j", { ctrlKey: true }), WINDOWS)).toBeNull();
    expect(resolve(key("l", { ctrlKey: true }), WINDOWS)).toBeNull();
    expect(shortcutLabel(rules, "sidebar.toggle", MAC)).toBe("⌘J");
  });

  it("matches an exact dotted-I rule before the plain I fallback", () => {
    const rules = compileResolvedKeybindingsConfig([
      { key: "mod+i\u0307", command: "sidebar.toggle" },
      { key: "mod+i", command: "commandPalette.toggle" },
    ]);
    // Turkish Q types İ on the key at code Quote.
    const dotted = { ...key("İ", { ctrlKey: true }), code: "Quote" } as KeyboardEvent;
    expect(resolveShortcutCommand(dotted, rules, idle, WINDOWS)).toBe("sidebar.toggle");
    const fallback = compileResolvedKeybindingsConfig([
      { key: "mod+i", command: "commandPalette.toggle" },
    ]);
    expect(resolveShortcutCommand(dotted, fallback, idle, WINDOWS)).toBe("commandPalette.toggle");
  });

  it("reads the tracked keyboard layout for Option chords on a Mac", async () => {
    const rules = compileResolvedKeybindingsConfig([
      { key: "mod+alt+a", command: "sidebar.toggle" },
    ]);
    // French AZERTY: the A key sits at code KeyQ, and Option+A types "æ".
    const event = { ...key("æ", { metaKey: true, altKey: true }), code: "KeyQ" } as KeyboardEvent;
    expect(resolveShortcutCommand(event, rules, idle, MAC)).toBeNull();
    const stop = trackKeyboardLayout(
      { getLayoutMap: async () => new Map([["KeyQ", "a"]]) },
      undefined,
    );
    await Promise.resolve();
    expect(resolveShortcutCommand(event, rules, idle, MAC)).toBe("sidebar.toggle");
    stop();
  });

  it.each([
    ["Win32", "{", "BracketRight", "thread.previous"],
    ["Linux x86_64", "}", "Backslash", "thread.next"],
    ["MacIntel", "[", "BracketRight", "thread.previous"],
  ] as const)(
    "ranks the typed bracket over its US position: %s Mod+Shift+%s at %s",
    (platform, typed, code, command) => {
      const mac = platform === "MacIntel";
      const event = {
        ...key(typed, { metaKey: mac, ctrlKey: !mac, shiftKey: true }),
        code,
      } as KeyboardEvent;
      expect(resolveShortcutCommand(event, DEFAULT_RESOLVED_KEYBINDINGS, idle, platform)).toBe(
        command,
      );
    },
  );

  it("lets a user's rule override a default on the same keys", () => {
    const rules: KeybindingRule[] = [
      { key: "mod+k", command: "commandPalette.toggle" },
      { key: "mod+k", command: "sidebar.toggle" },
    ];
    const custom = compileResolvedKeybindingsConfig(rules);
    expect(resolveShortcutCommand(key("k", { ctrlKey: true }), custom, idle, WINDOWS)).toBe(
      "sidebar.toggle",
    );
  });
});

describe("shortcutLabel", () => {
  it("formats per platform, and drops a shortcut a later rule took for another command", () => {
    expect(shortcutLabel(DEFAULT_RESOLVED_KEYBINDINGS, "commandPalette.toggle", WINDOWS)).toBe(
      "Ctrl+K",
    );
    expect(shortcutLabel(DEFAULT_RESOLVED_KEYBINDINGS, "commandPalette.toggle", MAC)).toBe("⌘K");
    expect(shortcutLabel(DEFAULT_RESOLVED_KEYBINDINGS, "chat.newLocal", WINDOWS)).toBe(
      "Ctrl+Shift+N",
    );
    const custom = compileResolvedKeybindingsConfig([
      { key: "mod+k", command: "commandPalette.toggle" },
      { key: "mod+k", command: "sidebar.toggle" },
    ]);
    expect(shortcutLabel(custom, "commandPalette.toggle", WINDOWS)).toBeNull();
    expect(withShortcut("Toggle sidebar", shortcutLabel(custom, "sidebar.toggle", WINDOWS))).toBe(
      "Toggle sidebar (Ctrl+K)",
    );
    expect(withShortcut("New thread", null)).toBe("New thread");
  });
});

describe("shortcutContextForCommand", () => {
  it("labels a context-only binding in the context its own rule requires", () => {
    const label = (command: KeybindingCommand, platform: string) =>
      shortcutLabel(
        DEFAULT_RESOLVED_KEYBINDINGS,
        command,
        platform,
        shortcutContextForCommand(DEFAULT_RESOLVED_KEYBINDINGS, command, platform),
      );
    expect(shortcutLabel(DEFAULT_RESOLVED_KEYBINDINGS, "terminal.split", "Linux")).toBeNull();
    expect(label("terminal.split", "Linux")).toBe("Ctrl+D");
    expect(label("diff.toggle", "Linux")).toBe("Ctrl+D");
    expect(label("terminal.previous", "Linux")).toBe("Ctrl+Alt+[");
    expect(label("terminal.previous", MAC)).toBe("\u21e7\u2318[");
    // Platform identifiers keep their real values: web never gets the desktop-only jumps.
    expect(label("thread.jump.1", "Linux")).toBeNull();
  });
});

describe("newThreadProject", () => {
  it("starts in the sidebar's one filtered project, even with other projects open", () => {
    expect(newThreadProject(["b"], ["a", "b", "c"], "a")).toBe("b");
  });

  it("opens the picker across several projects, else starts in the current or only one", () => {
    expect(newThreadProject([], ["a", "b"], "a")).toBeNull();
    expect(newThreadProject(["a", "b"], ["a", "b", "c"], "a")).toBeNull();
    expect(newThreadProject([], ["a"], null)).toBe("a");
    expect(newThreadProject([], [], null)).toBeNull();
  });
});

describe("pinShortcutAction", () => {
  it("pins an unpinned thread and unpins a pinned one, asking first when the setting says so", () => {
    expect(pinShortcutAction({ pinnedAt: null }, true)).toBe("pin");
    expect(pinShortcutAction({ pinnedAt: "2026-12-01T00:00:00.000Z" }, false)).toBe("unpin");
    expect(pinShortcutAction({ pinnedAt: "2026-12-01T00:00:00.000Z" }, true)).toBe("confirm-unpin");
  });

  it("does nothing without an open thread", () => {
    expect(pinShortcutAction(undefined, false)).toBeNull();
  });
});

describe("adjacentThread", () => {
  const order = ["a", "b", "c"];

  it("steps through the sidebar's order and wraps at the ends", () => {
    expect(adjacentThread(order, "b", "next")).toBe("c");
    expect(adjacentThread(order, "b", "previous")).toBe("a");
    expect(adjacentThread(order, "c", "next")).toBe("a");
    expect(adjacentThread(order, "a", "previous")).toBe("c");
    expect(adjacentThread(["a"], "a", "next")).toBeNull();
  });

  it("starts from an end with nothing selected or a thread not listed", () => {
    expect(adjacentThread(order, null, "next")).toBe("a");
    expect(adjacentThread(order, null, "previous")).toBe("c");
    expect(adjacentThread(order, "z", "next")).toBe("a");
    expect(adjacentThread(order, "z", "previous")).toBe("c");
    expect(adjacentThread([], null, "next")).toBeNull();
  });
});
