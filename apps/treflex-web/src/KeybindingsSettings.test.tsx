import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  AuthSettingsWriteScope,
  type KeybindingRule,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import { openView } from "./Settings";
import { SettingsView } from "./SettingsView";
import { configSnapshot, connect, type IEffectStubs, replayProvider } from "./testing/server";

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const TOGGLE = "Sidebar: Toggle";

async function opened(
  given: {
    rules?: KeybindingRule[];
    permissions?: readonly string[];
    commands?: IEffectStubs;
  } = {},
) {
  const changes: unknown[] = [];
  const server = await connect({
    commands: {
      storedClientSettings: () => ({}),
      environmentInfo: () => ({
        Authenticated: true,
        BootstrapMethods: ["one-time-token"],
        EnvironmentId: "env",
        Label: "Test",
        FileAttachmentLimit: null,
        UploadRoute: null,
        Hostname: "localhost",
        Session: {
          authenticated: true,
          permissions: [...(given.permissions ?? AuthAdministrativeClientScopes)],
        },
      }),
      changeKeybinding: (effect) => {
        changes.push(effect.Change);
      },
      ...given.commands,
    },
  });
  const snapshot = configSnapshot([replayProvider()]);
  const keybindings = compileResolvedKeybindingsConfig(given.rules ?? []);
  await server.sendConfig({
    ...snapshot,
    config: { ...snapshot.config, keybindings },
  } as unknown as typeof snapshot);
  await server.runtime.dispatch(openView, server.envId(), {
    Kind: "settings",
    Page: "keybindings",
  });
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <SettingsView page="keybindings" />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const labelled = <E extends HTMLElement = HTMLElement>(start: string) =>
    document.querySelector<E>(`[aria-label^="${start}"]`);
  const withText = (text: string) =>
    [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=option]")].find(
      (entry) => entry.textContent.trim() === text,
    );
  const finish = async () => {
    flush();
    await settled();
    flush();
  };
  const press = async (element: HTMLElement | null | undefined) => {
    element!.click();
    await finish();
  };
  const key = async (init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    document.activeElement!.dispatchEvent(event);
    await finish();
    return event;
  };
  const input = async (field: HTMLInputElement, text: string) => {
    field.value = text;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await finish();
  };
  return { server, host, changes, labelled, withText, press, key, input };
}

const chord = { key: "9", code: "Digit9", ctrlKey: true, altKey: true };
const pill = `Edit shortcut for ${TOGGLE}`;

describe("the Keybindings page", () => {
  it("records a chord over a row's shortcut and saves it in its place", async () => {
    const app = await opened();
    await app.press(app.labelled(pill));
    expect(document.activeElement).toBe(app.labelled(`Keybinding for ${TOGGLE}`));
    expect((await app.key(chord)).defaultPrevented).toBe(true);
    await app.press(app.withText("Save"));
    expect(app.changes).toEqual([
      {
        Kind: "upsert",
        Rule: { command: "sidebar.toggle", key: "mod+alt+9" },
        Replace: { command: "sidebar.toggle", key: "mod+b" },
      },
    ]);
  });

  it("puts the shortcut back on Escape, with focus on it", async () => {
    const app = await opened();
    await app.press(app.labelled(pill));
    await app.key(chord);
    expect(app.withText("Save")).toBeDefined();
    await app.key({ key: "Escape" });
    expect(app.withText("Save")).toBeUndefined();
    expect(document.activeElement).toBe(app.labelled(pill));
    expect(app.changes).toEqual([]);
  });

  it("warns when the recorded chord belongs to another command", async () => {
    const app = await opened({ rules: [{ key: "mod+alt+9", command: "usage.open" }] });
    expect(app.labelled("Conflicts with Usage: Toggle")).toBeNull();
    await app.press(app.labelled(pill));
    await app.key(chord);
    expect(app.labelled("Conflicts with Usage: Toggle")).not.toBeNull();
  });

  it("unassigns a default, and resets a changed one to it", async () => {
    const app = await opened({ rules: [{ key: "mod+alt+9", command: "usage.open" }] });
    await app.press(app.labelled(`Actions for ${TOGGLE}`));
    await app.press(app.withText("Unassign"));
    await app.press(app.labelled("Actions for Usage: Toggle"));
    await app.press(app.withText("Reset to default"));
    expect(app.changes).toEqual([
      {
        Kind: "upsert",
        Rule: { command: "sidebar.toggle", key: "mod+b", when: "false" },
        Replace: { command: "sidebar.toggle", key: "mod+b" },
      },
      {
        Kind: "upsert",
        Rule: expect.objectContaining({ command: "usage.open" }),
        Replace: { command: "usage.open", key: "mod+alt+9" },
      },
    ]);
  });

  it("removes a shortcut that isn't a default, with its condition, and offers no Remove on one that is", async () => {
    const rule: KeybindingRule = {
      key: "mod+alt+9",
      command: "script.build.run",
      when: "!terminalFocus",
    };
    const app = await opened({ rules: [rule] });
    await app.press(app.labelled(`Actions for ${TOGGLE}`));
    expect(app.withText("Remove")).toBeUndefined();
    await app.key({ key: "Escape" });
    const row = [...app.host.querySelectorAll<HTMLElement>("[data-tip]")].find(
      (entry) => entry.dataset["tip"] === rule.command,
    );
    await app.press(
      row!.closest(".group\\/row")!.querySelector<HTMLElement>('[aria-label^="Actions for "]'),
    );
    await app.press(app.withText("Remove"));
    expect(app.changes).toEqual([{ Kind: "remove", Rule: rule }]);
  });

  it("adds a shortcut for a picked command, and keeps the row when the server refuses", async () => {
    let refuse = true;
    const sent: unknown[] = [];
    const app = await opened({
      commands: {
        changeKeybinding: (effect) => {
          sent.push(effect.Change);
          if (refuse) throw serverFailure("The file is read-only.");
        },
      },
    });
    await app.press(app.withText("Add keybinding"));
    await app.press(
      [...document.querySelectorAll<HTMLElement>("[role=option]")].find((entry) =>
        entry.textContent.startsWith(TOGGLE),
      ),
    );
    app.labelled(`Keybinding for ${TOGGLE}`)!.focus();
    await app.key(chord);
    await app.press(app.withText("Save"));
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Unable to save keybinding", Description: "The file is read-only." },
    ]);
    expect(app.host.textContent).toContain("New keybinding");
    refuse = false;
    await app.press(app.withText("Save"));
    expect(sent.at(-1)).toEqual({
      Kind: "upsert",
      Rule: { command: "sidebar.toggle", key: "mod+alt+9" },
      Replace: null,
    });
    expect(app.host.textContent).not.toContain("New keybinding");
  });

  it("edits a condition as text, and won't save one that doesn't parse", async () => {
    const app = await opened();
    await app.press(app.labelled(`Edit when clause for ${TOGGLE}`));
    const field = app.labelled<HTMLInputElement>("When expression")!;
    await app.input(field, "terminalFocus &&");
    expect(document.querySelector("[role=alert]")).not.toBeNull();
    await app.input(field, "!terminalFocus");
    await app.press(app.withText("Save"));
    expect(app.changes).toEqual([
      {
        Kind: "upsert",
        Rule: { command: "sidebar.toggle", key: "mod+b", when: "!terminalFocus" },
        Replace: { command: "sidebar.toggle", key: "mod+b" },
      },
    ]);
  });

  it("only shows shortcuts to a session that can't change settings", async () => {
    const app = await opened({
      permissions: AuthAdministrativeClientScopes.filter(
        (scope) => scope !== AuthSettingsWriteScope,
      ),
    });
    expect(app.host.textContent).toContain("can view keybindings but cannot change them");
    expect(app.withText("Add keybinding")).toHaveProperty("disabled", true);
    expect(app.labelled(pill)!.closest("[inert]")).not.toBeNull();
  });
});
