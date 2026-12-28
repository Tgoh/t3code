import { render } from "@solidjs/web";
import { AuthAdministrativeClientScopes } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireShellItem } from "./Infrastructure/wire";
import { openView } from "./Settings";
import { SettingsView } from "./SettingsView";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  WIRE_SETTINGS,
  wireProvider,
} from "./testing/server";

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.show ??= HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.open = false;
  };
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const CLAUDE = wireProvider("claudeAgent", [
  { slug: "claude-opus-5-6", name: "Claude Opus 5.6", isDefault: true },
  { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", isDefault: false },
]);
const HAIKU = { instanceId: "claudeAgent", model: "claude-haiku-5-5" };
const LINT = { id: "lint", name: "Lint", command: "vp lint", icon: "lint" };

async function opened(
  given: {
    project?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    commands?: IEffectStubs;
  } = {},
) {
  const patches: unknown[] = [];
  const commands: unknown[] = [];
  const stored: unknown[] = [];
  const server = await connect({
    commands: {
      storedClientSettings: () => ({}),
      storeClientSettings: (effect) => void stored.push(effect.Settings),
      environmentInfo: () => ({
        Authenticated: true,
        BootstrapMethods: ["one-time-token"],
        EnvironmentId: "env",
        Label: "Test",
        FileAttachmentLimit: null,
        UploadRoute: null,
        Hostname: "localhost",
        Session: { authenticated: true, permissions: [...AuthAdministrativeClientScopes] },
      }),
      updateServerSettings: (effect) => {
        patches.push(effect.Patch);
        return { ...WIRE_SETTINGS, projectScriptOverrides: {}, ...effect.Patch };
      },
      projectCommand: (effect) => void commands.push(effect.Command),
      ...given.commands,
    },
  });
  const sendSettings = async (settings: Record<string, unknown>) => {
    const snapshot = configSnapshot([CLAUDE], {
      ...WIRE_SETTINGS,
      providerInstances: {},
      projectSettingsOverrides: {},
      ...settings,
    } as never);
    await server.sendConfig({
      ...snapshot,
      config: {
        ...snapshot.config,
        environment: { capabilities: { projectSettingsOverrides: true } },
      },
    } as never);
    await finish();
  };
  const finish = async () => {
    flush();
    await settled();
    flush();
  };
  await server.sendShell({
    kind: "snapshot",
    snapshot: {
      snapshotSequence: 1,
      projects: [
        { id: "one", title: "One", workspaceRoot: "/one", scripts: [], ...given.project },
        { id: "two", title: "Two", workspaceRoot: "/two", scripts: [] },
      ],
      threads: [],
      archivedThreads: [],
    },
  } as unknown as IWireShellItem);
  await sendSettings(given.settings ?? {});
  await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "projects" });
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <SettingsView page="projects" />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  await finish();
  const press = async (element: HTMLElement | null | undefined) => {
    element!.click();
    await finish();
  };
  const withText = (text: string) =>
    [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=option]")].find(
      (entry) => entry.textContent.trim() === text,
    );
  const labelled = <E extends HTMLElement = HTMLElement>(start: string) =>
    document.querySelector<E>(`[aria-label^="${start}"]`);
  const input = async (field: HTMLInputElement | null, text: string) => {
    field!.value = text;
    field!.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await finish();
  };
  return {
    server,
    host,
    patches,
    commands,
    stored,
    sendSettings,
    press,
    withText,
    labelled,
    input,
    choose: (title: string) =>
      press(
        [...host.querySelectorAll("button")].find((entry) =>
          entry.querySelector(`span[dir=auto]`)?.textContent.includes(title),
        ),
      ),
  };
}

describe("a picked project's settings", () => {
  it("saves the project's own model beside its other settings, and resets only that", async () => {
    const held = { one: { defaultThreadEnvMode: "worktree" } };
    const page = await opened({ settings: { projectSettingsOverrides: held } });
    expect(page.host.textContent).toContain("Your projects");
    await page.choose("One");
    expect(page.labelled("Reset project model")).toBeNull();
    await page.press(page.labelled("Model: "));
    await page.press(
      [...document.querySelectorAll<HTMLElement>("[role=option]")].find((option) =>
        option.textContent.includes("Haiku 5.5"),
      ),
    );
    const own = { one: { ...held.one, defaultModelSelection: HAIKU } };
    expect(page.patches).toEqual([{ projectSettingsOverrides: own }]);
    await page.sendSettings({ projectSettingsOverrides: own });
    expect(page.labelled("Model: ")!.textContent).toContain("Haiku 5.5");
    await page.press(page.labelled("Reset project model"));
    expect(page.patches.at(-1)).toEqual({ projectSettingsOverrides: held });
  });

  it("imports a script from t3.json into the project's own list, keeping the inherited ones", async () => {
    const inherited = { ...LINT, runOnWorktreeCreate: false };
    const page = await opened({
      settings: { defaultProjectScripts: [inherited] },
      commands: {
        readProjectFile: () => ({
          Kind: "text",
          Contents: JSON.stringify({ scripts: [{ name: "Test", command: "vp test" }] }),
          ByteLength: 1,
          Truncated: false,
        }),
      },
    });
    await page.choose("One");
    await page.press(page.withText("Import scripts"));
    await page.press(document.querySelector<HTMLElement>("[role=menuitem]"));
    expect(page.patches).toMatchObject([
      {
        projectSettingsOverrides: {
          one: { defaultProjectScripts: [{ id: "lint" }, { name: "Test", command: "vp test" }] },
        },
      },
    ]);
  });

  it.each([
    [undefined, "New worktree"],
    ["local", "Current checkout"],
  ])("starts threads where t3.json says, with %s set for every project", async (set, shown) => {
    const page = await opened({
      settings: { defaultThreadEnvMode: set },
      commands: {
        readProjectFile: () => ({
          Kind: "text",
          Contents: '{ "defaultThreadEnvMode": "worktree" }',
          ByteLength: 1,
          Truncated: false,
        }),
      },
    });
    await page.choose("One");
    expect(page.labelled("Workspace")!.textContent).toContain(shown);
  });

  it("says when the project's t3.json doesn't parse", async () => {
    const page = await opened({
      commands: {
        readProjectFile: () => ({
          Kind: "text",
          Contents: "{",
          ByteLength: 1,
          Truncated: false,
        }),
      },
    });
    await page.choose("One");
    expect(page.host.textContent).toContain("t3.json is invalid");
  });
});

describe("the project icon", () => {
  it("saves a monogram in capitals, and refuses one that's too long", async () => {
    const page = await opened();
    await page.choose("One");
    await page.press(page.labelled("Choose a project icon"));
    expect(document.activeElement).toBe(page.withText("Icons"));
    await page.press(page.withText("Monogram"));
    const letters = document.querySelector<HTMLInputElement>("#project-monogram");
    await page.input(letters, "abc");
    expect((page.withText("Save icon") as HTMLButtonElement).disabled).toBe(true);
    await page.input(letters, "ab");
    await page.press(page.labelled("Teal"));
    await page.press(page.withText("Save icon"));
    expect(page.commands).toEqual([
      {
        Kind: "icon",
        FaviconPath: null,
        ProjectIcon: { kind: "monogram", text: "AB", color: "teal" },
      },
    ]);
  });

  it("goes back to the emoji picked from the grid once the pasted one is cleared", async () => {
    const page = await opened();
    await page.choose("One");
    await page.press(page.labelled("Choose a project icon"));
    await page.press(page.withText("Emoji"));
    await page.press(document.querySelector<HTMLElement>("[aria-label=Rocket]"));
    const custom = page.labelled<HTMLInputElement>("Custom emoji");
    await page.input(custom, "nope");
    expect((page.withText("Save icon") as HTMLButtonElement).disabled).toBe(true);
    await page.input(custom, "");
    await page.press(page.withText("Save icon"));
    expect(page.commands).toMatchObject([{ ProjectIcon: { kind: "emoji", emoji: "🚀" } }]);
  });

  it("saves an image file from the project in place of the icon", async () => {
    const searches: unknown[] = [];
    const page = await opened({
      project: { projectIcon: { kind: "emoji", emoji: "🔥" } },
      commands: {
        searchEntries: (effect) => {
          searches.push([effect.Cwd, effect.ImagesOnly]);
          return { Entries: [{ path: "art/logo.png", kind: "file" }], Truncated: false };
        },
      },
    });
    await page.choose("One");
    await page.press(page.labelled("Choose a project icon file"));
    expect(searches).toEqual([["/one", true]]);
    await page.press(document.querySelector<HTMLElement>("[role=option]"));
    expect(page.commands).toEqual([
      { Kind: "icon", FaviconPath: "art/logo.png", ProjectIcon: null },
    ]);
  });

  it("resets to automatic, and reports a refused save", async () => {
    const page = await opened({
      project: { faviconPath: "logo.png" },
      commands: {
        projectCommand: () => {
          throw serverFailure("The disk is full.");
        },
      },
    });
    await page.choose("Two");
    expect(page.labelled("Reset project icon")).toBeNull();
    await page.press(page.labelled("Project scope"));
    await page.press(
      [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((entry) =>
        entry.textContent.includes("One"),
      ),
    );
    await page.press(page.labelled("Reset project icon"));
    expect(page.server.takeToasts()).toMatchObject([
      { Title: "Failed to update project icon", Description: "The disk is full." },
    ]);
  });
});
