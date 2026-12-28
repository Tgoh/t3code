import {
  AuthAdministrativeClientScopes,
  AuthSettingsWriteScope,
  type KeybindingRule,
  type ProjectScript,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { panelShortcuts } from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IKeybindingChange } from "./Infrastructure/settings";
import type { IWireShellItem } from "./Infrastructure/wire";
import { EMPTY_SCRIPT, type IScriptInput } from "./projectScripts";
import { defaultScripts, deleteScript, saveScript } from "./ScriptEdits";
import { runPanelShortcut } from "./shortcuts";
import { readFileScripts } from "./ThreadDetails";
import {
  configSnapshot,
  connect,
  copy,
  ENV,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";

const script = (id: string, more: Partial<ProjectScript> = {}): ProjectScript => ({
  id,
  name: id,
  command: `run ${id}`,
  icon: "play",
  runOnWorktreeCreate: false,
  ...more,
});
const input = (Name: string, more: Partial<IScriptInput> = {}): IScriptInput => ({
  ...EMPTY_SCRIPT,
  Name,
  Command: `run ${Name}`,
  ...more,
});

type IOverrides = Record<
  string,
  { defaultProjectScripts?: ProjectScript[]; [key: string]: unknown }
>;

/** A server that keeps settings and shortcuts. With `lags`, it replies before it streams them. */
async function withScripts({
  scripts = [script("dev")],
  others = [],
  overrides = {},
  defaults = [],
  rules = [],
  perProject = true,
  scopes = [...AuthAdministrativeClientScopes],
  lags = false,
  readFile = () => ({ Kind: "error", Message: "not found" }),
}: {
  readFile?: () => unknown;
  scripts?: ProjectScript[];
  others?: ProjectScript[];
  overrides?: IOverrides;
  defaults?: ProjectScript[];
  rules?: KeybindingRule[];
  perProject?: boolean;
  scopes?: string[];
  lags?: boolean;
} = {}) {
  const held = {
    Settings: {
      ...copy(WIRE_SETTINGS),
      favorites: [],
      projectSettingsOverrides: overrides,
      defaultProjectScripts: defaults,
    },
    Rules: rules,
    Patches: [] as Record<string, unknown>[],
    Changes: [] as IKeybindingChange[],
    Ran: [] as string[],
    RefuseKeys: false,
    RefuseSettings: false,
  };
  const stream = () =>
    server.sendConfig({
      version: 1,
      type: "settingsUpdated",
      payload: { settings: copy(held.Settings) },
    });
  const server = await connect({
    commands: {
      environmentInfo: () => ({
        Authenticated: true,
        BootstrapMethods: ["one-time-token"],
        EnvironmentId: ENV,
        Label: "Test",
        FileAttachmentLimit: null,
        UploadRoute: null,
        Hostname: "localhost",
        Session: { authenticated: true, permissions: scopes },
      }),
      updateServerSettings: async ({ Patch }: { Patch: Record<string, unknown> }) => {
        if (held.RefuseSettings) throw serverFailure("disk full");
        held.Patches.push(copy(Patch));
        const defaults = Patch["defaultProjectScripts"] as ProjectScript[] | undefined;
        if (defaults !== undefined)
          held.Settings = { ...held.Settings, defaultProjectScripts: copy(defaults) };
        const next = (Patch["projectSettingsOverrides"] ??
          Object.fromEntries(
            Object.entries((Patch["projectScriptOverrides"] ?? {}) as Record<string, unknown>).map(
              ([id, list]) => [id, { defaultProjectScripts: list }],
            ),
          )) as IOverrides;
        held.Settings = {
          ...held.Settings,
          projectSettingsOverrides: { ...held.Settings.projectSettingsOverrides, ...copy(next) },
        };
        if (!lags) await stream();
        return copy(held.Settings);
      },
      changeKeybinding: ({ Change }: { Change: IKeybindingChange }) => {
        if (held.RefuseKeys) throw serverFailure("keybindings.json is read-only");
        held.Changes.push(copy(Change));
      },
      readProjectFile: readFile,
      runScript: ({ Command }: { Command: string }) => void held.Ran.push(Command),
    },
  });
  const snapshot = configSnapshot([replayProvider()], held.Settings);
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      keybindings: compileResolvedKeybindingsConfig(held.Rules),
      environment: { capabilities: { projectSettingsOverrides: perProject } },
    },
  });
  await server.open();
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [
        { id: "p-1", title: "One", workspaceRoot: "/root", scripts },
        { id: "p-2", title: "Two", workspaceRoot: "/two", scripts: others },
      ],
      threads: [],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  const projection = emptyProjection();
  await server.sendThread(
    snapshotOf({ ...projection, thread: { ...projection.thread, projectId: "p-1" } } as never, 1),
  );
  await settled();
  const edits = () => server.environment().Local.ScriptEdits.$Id;
  return {
    server,
    held,
    stream,
    save: (scriptId: string | null, value: IScriptInput, created = false) =>
      server.runtime.dispatch(saveScript, edits(), "p-1", scriptId, value, created),
    remove: (scriptId: string) => server.runtime.dispatch(deleteScript, edits(), "p-1", scriptId),
    saveDefault: (scriptId: string | null, value: IScriptInput) =>
      server.runtime.dispatch(saveScript, edits(), null, scriptId, value),
    removeDefault: (scriptId: string) =>
      server.runtime.dispatch(deleteScript, edits(), null, scriptId),
    defaults: () =>
      server.runtime.select(defaultScripts, server.environment()).map(({ id, name }) => [id, name]),
    shortcuts: () => server.runtime.select(panelShortcuts, server.environment()),
    scripts: () =>
      server.runtime
        .select(panelShortcuts, server.environment())!
        .Scripts.map(({ id, name }) => [id, name]),
  };
}

describe("project scripts", () => {
  it("adds, edits and deletes a script in the project's settings, keeping its other overrides", async () => {
    const at = await withScripts({ overrides: { "p-1": { autoSettle: true } } });
    expect(await at.save(null, input("Dev"))).toEqual({ ScriptId: "dev-2", Error: null });
    expect(at.scripts()).toEqual([
      ["dev", "dev"],
      ["dev-2", "Dev"],
    ]);
    expect(at.held.Patches[0]).toMatchObject({
      projectSettingsOverrides: { "p-1": { autoSettle: true } },
    });
    await at.save("dev-2", input("Serve"));
    expect(at.scripts()).toEqual([
      ["dev", "dev"],
      ["dev-2", "Serve"],
    ]);
    await at.remove("dev");
    expect(at.scripts()).toEqual([["dev-2", "Serve"]]);
    expect(at.server.takeToasts()).toMatchObject([
      { Kind: "success", Title: 'Deleted action "dev"' },
    ]);
    expect(await at.save("dev", input("Again"))).toEqual({
      ScriptId: null,
      Error: "Script not found.",
    });
  });

  it("writes the older setting to a server without per-project overrides", async () => {
    const at = await withScripts({ perProject: false });
    await at.save(null, input("Test"));
    expect(at.held.Patches).toMatchObject([
      { projectScriptOverrides: { "p-1": [{ id: "dev" }, { id: "test" }] } },
    ]);
  });

  it("two scripts saved at once are both kept, even before the server streams the first", async () => {
    const at = await withScripts({ lags: true });
    await Promise.all([at.save(null, input("One")), at.save(null, input("Two"))]);
    await at.stream();
    expect(at.scripts().map(([id]) => id)).toEqual(["dev", "one", "two"]);
  });

  it("a change streamed after a save wins over that save's reply", async () => {
    const at = await withScripts({ lags: true });
    await at.save(null, input("One"));
    at.held.Settings = {
      ...at.held.Settings,
      projectSettingsOverrides: { "p-1": { defaultProjectScripts: [script("theirs")] } },
    };
    await at.stream();
    await at.save(null, input("Two"));
    await at.stream();
    expect(at.scripts().map(([id]) => id)).toEqual(["theirs", "two"]);
  });

  it("the script saved to run on worktree creation or settling takes that from the one that did", async () => {
    const at = await withScripts({
      scripts: [script("setup", { runOnWorktreeCreate: true, runOnSettle: true })],
    });
    await at.save(null, input("Next", { RunOnWorktreeCreate: true, RunOnSettle: true }));
    expect(
      at.held.Settings.projectSettingsOverrides["p-1"]?.defaultProjectScripts?.map((held) => [
        held.runOnWorktreeCreate,
        held.runOnSettle,
      ]),
    ).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it("replaces a changed shortcut, removes the spares, and drops it with the script", async () => {
    const command = "script.dev.run" as const;
    const at = await withScripts({
      rules: [
        { key: "mod+1", command },
        { key: "mod+2", command },
      ],
    });
    await at.save("dev", input("dev", { Keybinding: "mod+3" }));
    expect(at.held.Changes.splice(0)).toEqual([
      { Kind: "remove", Rule: { key: "mod+1", command } },
      { Kind: "upsert", Rule: { key: "mod+3", command }, Replace: { key: "mod+2", command } },
    ]);
    const { Keybinding: _kept, ...untouched } = input("dev");
    await at.save("dev", untouched);
    expect(at.held.Changes).toEqual([]);
    await at.remove("dev");
    expect(at.held.Changes.map(({ Kind, Rule }) => [Kind, Rule.key])).toEqual([
      ["remove", "mod+1"],
      ["remove", "mod+2"],
    ]);
  });

  it("keeps a deleted script's shortcut while another project has a script with its id", async () => {
    const at = await withScripts({
      others: [script("dev")],
      rules: [{ key: "mod+1", command: "script.dev.run" }],
    });
    await at.remove("dev");
    expect(at.scripts()).toEqual([]);
    expect(at.held.Changes).toEqual([]);
  });

  it("a shortcut the server refuses leaves the new script saved, and a retry changes that one", async () => {
    const at = await withScripts();
    at.held.RefuseKeys = true;
    const value = input("Test", { Keybinding: "mod+9" });
    expect(await at.save(null, value)).toEqual({
      ScriptId: "test",
      Error: "keybindings.json is read-only",
    });
    at.held.RefuseKeys = false;
    expect(await at.save("test", value, true)).toEqual({ ScriptId: "test", Error: null });
    expect(at.scripts().map(([id]) => id)).toEqual(["dev", "test"]);
    expect(at.held.Changes).toHaveLength(1);
  });

  it("says why a save or a delete failed, and changes nothing", async () => {
    const at = await withScripts();
    expect(await at.save(null, input("Test", { Keybinding: "x".repeat(200) }))).toEqual({
      ScriptId: null,
      Error: "Invalid keybinding.",
    });
    at.held.RefuseSettings = true;
    expect(await at.save(null, input("Test"))).toEqual({ ScriptId: null, Error: "disk full" });
    await at.remove("dev");
    expect(at.server.takeToasts()).toMatchObject([
      { Kind: "error", Title: "Could not delete action", Description: "disk full" },
    ]);
    expect(at.scripts()).toEqual([["dev", "dev"]]);
  });

  it("without the scope to write settings, a save can't change the shortcut", async () => {
    const at = await withScripts({
      scopes: AuthAdministrativeClientScopes.filter((scope) => scope !== AuthSettingsWriteScope),
    });
    expect(await at.save("dev", input("dev", { Keybinding: "mod+1" }))).toEqual({
      ScriptId: "dev",
      Error: "This connection cannot change keyboard shortcuts.",
    });
    expect(at.held.Patches).toEqual([]);
  });

  it("a default action reaches the projects without their own, under an id no project uses", async () => {
    const at = await withScripts({ scripts: [], others: [script("lint")] });
    expect(await at.saveDefault(null, input("Lint"))).toEqual({ ScriptId: "lint-2", Error: null });
    expect(at.held.Patches).toMatchObject([{ defaultProjectScripts: [{ id: "lint-2" }] }]);
    expect(at.defaults()).toEqual([["lint-2", "Lint"]]);
    expect(at.scripts()).toEqual([["lint-2", "Lint"]]);
    await at.saveDefault("lint-2", input("Check"));
    expect(at.defaults()).toEqual([["lint-2", "Check"]]);
    await at.removeDefault("lint-2");
    expect(at.defaults()).toEqual([]);
    expect(await at.saveDefault("lint-2", input("Again"))).toEqual({
      ScriptId: null,
      Error: "Script not found.",
    });
  });

  it("a deleted default action's shortcut goes too, unless a project kept its own copy", async () => {
    const rules: KeybindingRule[] = [{ key: "mod+1", command: "script.dev.run" }];
    const alone = await withScripts({ scripts: [], defaults: [script("dev")], rules });
    await alone.removeDefault("dev");
    expect(alone.held.Changes.map(({ Kind, Rule }) => [Kind, Rule.key])).toEqual([
      ["remove", "mod+1"],
    ]);
    const copied = await withScripts({
      scripts: [],
      defaults: [script("dev")],
      overrides: { "p-2": { defaultProjectScripts: [script("dev")] } },
      rules,
    });
    await copied.removeDefault("dev");
    expect(copied.defaults()).toEqual([]);
    expect(copied.held.Changes).toEqual([]);
  });

  it("reads the checkout's t3.json scripts when the thread opens and again on request, keeping them through a failure", async () => {
    let read: () => unknown = () => ({
      Kind: "text",
      Contents: JSON.stringify({ scripts: [{ name: "Docs", command: "vp docs" }] }),
      ByteLength: 60,
      Truncated: false,
    });
    const at = await withScripts({ readFile: () => read() });
    const details = () => at.server.session(THREAD_ID).Details!;
    const names = () => details().FileScripts?.map((held) => held.name);
    expect(names()).toEqual(["Docs"]);
    read = () => {
      throw serverFailure("offline");
    };
    await at.server.runtime.dispatch(readFileScripts, details().$Id);
    expect(names()).toEqual(["Docs"]);
    read = () => ({ Kind: "error", Message: "not found" });
    await at.server.runtime.dispatch(readFileScripts, details().$Id);
    expect(names()).toEqual([]);
  });

  it("a script's shortcut runs it and makes it the project's last run, and another project's does nothing", async () => {
    const at = await withScripts({ others: [script("lint")] });
    const press = (command: "script.dev.run" | "script.lint.run") =>
      runPanelShortcut(command, at.shortcuts(), (action, target, ...args) =>
        at.server.runtime.dispatch(action, target as never, ...args),
      );
    expect(press("script.lint.run")).toBe(false);
    expect(press("script.dev.run")).toBe(true);
    await settled();
    expect(at.held.Ran).toEqual(["run dev"]);
    expect(at.server.device.Preferences.LastScripts).toEqual({ "p-1": "dev" });
    expect(at.server.session(THREAD_ID).Terminal.Open).toBe(true);
  });
});
