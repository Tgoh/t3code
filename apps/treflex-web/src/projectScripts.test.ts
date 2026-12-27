import type { ProjectScript } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  commandScriptId,
  importableScripts,
  nextScriptId,
  primaryScript,
  reusableShell,
  scriptCommand,
} from "./projectScripts";
import { recordedShortcut } from "./recordedShortcut";

const script = (id: string, more: Partial<ProjectScript> = {}): ProjectScript => ({
  id,
  name: id,
  command: `run ${id}`,
  icon: "play",
  runOnWorktreeCreate: false,
  ...more,
});

describe("project script rules", () => {
  it("makes ids a shortcut command can hold, and unused ones", () => {
    expect(nextScriptId("Run Tests", [])).toBe("run-tests");
    expect(nextScriptId("Run Tests", ["run-tests", "run-tests-2"])).toBe("run-tests-3");
    expect(nextScriptId("!!!", [])).toBe("script");
    const long = nextScriptId("install javascript dependencies", []);
    const second = nextScriptId("install javascript dependencies", [long]);
    expect(second).not.toBe(long);
    for (const id of [long, second]) expect(commandScriptId(scriptCommand(id)!)).toBe(id);
    expect(scriptCommand("install-javascript-dependencies")).toBeNull();
  });

  it("offers the last script run, else the first that isn't automatic", () => {
    const setup = script("setup", { runOnWorktreeCreate: true });
    const cleanup = script("cleanup", { runOnSettle: true });
    const dev = script("dev");
    expect(primaryScript([cleanup, setup, dev], null)?.id).toBe("dev");
    expect(primaryScript([cleanup, setup, dev], "cleanup")?.id).toBe("cleanup");
    expect(primaryScript([cleanup, setup], "gone")?.id).toBe("setup");
    expect(primaryScript([cleanup], null)).toBeNull();
  });

  it("offers a t3.json script until the project has its command or its name", () => {
    const files = [
      { name: "Dev", command: "vp dev" },
      { name: "Renamed", command: "run lint" },
      { name: "Test", command: "vp test" },
    ];
    expect(
      importableScripts(files, [script("dev"), script("lint")]).map((held) => held.name),
    ).toEqual(["Test"]);
  });

  it.each([
    ["the active shell", ["term-1", "term-2"], "term-2", [], "term-2"],
    ["another when the active one is busy", ["term-1", "term-2"], "term-1", ["term-1"], "term-2"],
    ["none when all are busy", ["term-1"], "term-1", ["term-1"], null],
    ["none of a setup or settle script's", ["setup-a", "settle-b"], "setup-a", [], null],
  ])("reuses %s", (_name, ids, active, busy, expected) => {
    expect(reusableShell(ids, active, busy)).toBe(expected);
  });

  it("records a pressed chord as a keybinding rule writes it", () => {
    const press = (key: string, code: string, held: object = {}) => ({
      key,
      code,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...held,
    });
    const chord = { ctrlKey: true, shiftKey: true };
    expect(recordedShortcut(press("K", "KeyK", chord), "Win32")).toBe("mod+shift+k");
    expect(recordedShortcut(press("k", "KeyK", { metaKey: true }), "MacIntel")).toBe("mod+k");
    expect(recordedShortcut(press("@", "Digit2", chord), "Win32")).toBe("mod+shift+2");
    expect(recordedShortcut(press("Insert", "Insert", { ctrlKey: true }), "Win32")).toBe(
      "mod+insert",
    );
    expect(
      recordedShortcut(press("Control", "ControlLeft", { ctrlKey: true }), "Win32"),
    ).toBeNull();
  });
});
