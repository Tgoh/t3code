import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireSettingsPatch } from "./Infrastructure/settings";
import ProvidersSettings from "./ProvidersSettings";
import { openView } from "./Settings";
import {
  configSnapshot,
  connect,
  copy,
  ENV,
  type IEffectStubs,
  WIRE_SETTINGS,
  wireProvider,
} from "./testing/server";

const KEY = "made-up-key-123";

const REGISTRY_AGENT = {
  id: "made-up-agent",
  name: "Made-up Agent",
  description: "Writes code",
  version: "1.0.0",
  distribution: "binary",
};

type IStoredInstance = Record<string, unknown> & {
  environment?: Array<{ name: string; value: string; sensitive: boolean }>;
};

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.show = function show() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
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

/** The page over a server that keeps what's saved, and sends it back when `echo` is called. */
async function opened(
  given: {
    permissions?: readonly string[];
    instances?: Record<string, IStoredInstance>;
    config?: Record<string, unknown>;
    /** Read again by each `echo`. */
    settings?: Record<string, unknown>;
    commands?: IEffectStubs;
  } = {},
) {
  const instances: Record<string, IStoredInstance> = copy(
    given.instances ?? { claudeAgent: { driver: "claudeAgent" } },
  );
  const sent: IStoredInstance[] = [];
  const patches: IWireSettingsPatch[] = [];
  const records: string[] = [];
  const server = await connect({
    commands: {
      storedClientSettings: () => ({}),
      environmentInfo: () => ({
        Authenticated: true,
        BootstrapMethods: ["one-time-token"],
        EnvironmentId: ENV,
        Label: "Test",
        FileAttachmentLimit: null,
        UploadRoute: null,
        Hostname: "localhost",
        Session: {
          authenticated: true,
          permissions: [...(given.permissions ?? AuthAdministrativeClientScopes)],
        },
      }),
      updateServerSettings: (effect) => {
        patches.push(effect.Patch);
        return {};
      },
      saveProviderInstance: (effect) => {
        const { Mutation: mutation } = effect;
        if (mutation.operation === "remove") {
          delete instances[mutation.instanceId];
          return null;
        }
        const instance = copy(mutation.instance) as unknown as IStoredInstance;
        sent.push(instance);
        instances[mutation.instanceId] = instance;
        patches.push(effect.Patch);
        return null;
      },
      searchAcpRegistry: () => [REGISTRY_AGENT],
      ...given.commands,
    },
  });
  server.runtime.on("record", (record) => records.push(JSON.stringify(record)));
  const echo = async () => {
    const snapshot = configSnapshot(
      [
        wireProvider(
          "claudeAgent",
          [
            { slug: "opus", name: "Opus" },
            { slug: "sonnet", name: "Sonnet" },
          ],
          { version: "2.1.0" },
        ),
      ],
      {
        ...WIRE_SETTINGS,
        favorites: [],
        ...given.settings,
        providerInstances: Object.fromEntries(
          Object.entries(instances).map(([id, instance]) => [
            id,
            {
              ...instance,
              ...(instance.environment && {
                environment: instance.environment.map((variable) =>
                  variable.sensitive ? { ...variable, value: "", valueRedacted: true } : variable,
                ),
              }),
            },
          ]),
        ),
      },
    );
    await server.sendConfig({
      ...snapshot,
      config: {
        ...snapshot.config,
        environment: {
          serverVersion: "1.2.3",
          platform: { os: "windows" },
          capabilities: {},
        },
        ...given.config,
      },
    });
    await settled();
    flush();
  };
  await echo();
  await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: "providers" });
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ProvidersSettings />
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
  const rest = async () => {
    flush();
    // An edit joins the queue of saves first, so its action starts a turn after the event.
    await Promise.resolve();
    await settled();
    flush();
  };
  const labelled = <E extends HTMLElement = HTMLInputElement>(label: string) =>
    document.querySelector<E>(`[aria-label="${label}"]`)!;
  const field = (label: string) =>
    document.getElementById(
      [...document.querySelectorAll("label")].find((entry) => entry.textContent === label)!.htmlFor,
    ) as HTMLInputElement;
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((entry) => entry.textContent.trim() === text)!;
  const press = async (element: HTMLElement) => {
    element.click();
    await rest();
  };
  const commit = async (input: HTMLInputElement, text: string) => {
    input.focus();
    flush();
    input.value = text;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    input.blur();
    await rest();
  };
  const slugs = () =>
    [...host.querySelectorAll<HTMLElement>("[data-model-slug]")].map(
      (row) => row.dataset.modelSlug,
    );
  return {
    server,
    host,
    sent,
    patches,
    records,
    instances,
    echo,
    labelled,
    field,
    button,
    press,
    commit,
    slugs,
  };
}

describe("the Providers page", () => {
  it("renames a provider and changes its runtime, building each save on the last", async () => {
    const app = await opened();
    await app.press(app.labelled("Select Claude"));
    await app.commit(app.field("Display name"), "Work");
    await app.commit(app.field("Binary path"), "/opt/claude");
    expect(app.sent).toEqual([
      { driver: "claudeAgent", displayName: "Work" },
      { driver: "claudeAgent", displayName: "Work", config: { binaryPath: "/opt/claude" } },
    ]);
    await app.echo();
    expect(app.host.textContent).toContain("Work");
    app.instances.claudeAgent = { driver: "claudeAgent", displayName: "Elsewhere" };
    await app.echo();
    await app.press(app.labelled("Enable Elsewhere"));
    expect(app.sent.at(-1)).toEqual({
      driver: "claudeAgent",
      displayName: "Elsewhere",
      enabled: false,
    });
  });

  it("saves a secret variable without it reaching the action log or the app's state", async () => {
    const app = await opened();
    await app.press(app.labelled("Select Claude"));
    await app.press(app.button("Add variable"));
    await app.commit(app.labelled("Environment variable value 1"), KEY);
    expect(app.sent).toEqual([]);
    await app.commit(app.labelled("Environment variable name 1"), "MY_KEY");
    expect(app.sent).toEqual([
      {
        driver: "claudeAgent",
        environment: [{ name: "MY_KEY", value: KEY, sensitive: true, valueRedacted: false }],
      },
    ]);
    await app.echo();
    expect(app.records.length).toBeGreaterThan(0);
    expect(app.records.join("\n")).not.toContain(KEY);
    expect(JSON.stringify(app.server.runtime.state)).not.toContain(KEY);
    expect(app.host.innerHTML).not.toContain(KEY);
    expect(app.labelled("Environment variable name 1").disabled).toBe(true);
    expect(app.labelled("Environment variable value 1").placeholder).toContain("Stored secret");
  });

  it("keeps what was typed when the server refuses it, and says why", async () => {
    const app = await opened({ commands: { saveProviderInstance: () => "Not today." } });
    await app.press(app.labelled("Select Claude"));
    await app.press(app.button("Add variable"));
    await app.commit(app.labelled("Environment variable name 1"), "MY_KEY");
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Could not update provider instance", Description: "Not today." },
    ]);
    expect(app.labelled("Environment variable name 1").value).toBe("MY_KEY");
  });

  it("adds, edits and removes a custom model", async () => {
    const app = await opened();
    await app.press(app.labelled("Select Claude"));
    await app.press(app.button("Add custom model"));
    const box = () => app.labelled("Model ID");
    const enter = async (text: string) => {
      box().value = text;
      box().dispatchEvent(new InputEvent("input", { bubbles: true }));
      flush();
      await app.press(app.button("Add"));
    };
    await enter("opus");
    expect(app.host.querySelector("[role=alert]")?.textContent).toBe(
      "That model is already built in.",
    );
    await enter("my-model");
    expect(app.sent.at(-1)?.config).toEqual({ customModels: ["my-model"] });
    expect(box()).toBeNull();
    await app.echo();
    expect(app.slugs()).toEqual(["opus", "sonnet", "my-model"]);

    await app.press(app.labelled("Edit my-model"));
    const names = [...document.querySelectorAll("label")].filter(
      (label) => label.textContent.trim() === "Display name",
    );
    const name = document.getElementById(names.at(-1)!.htmlFor) as HTMLInputElement;
    name.value = "Mine";
    name.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    await app.press(app.button("Save"));
    expect(app.sent.at(-1)?.config).toMatchObject({
      customModels: [{ slug: "my-model", name: "Mine" }],
    });
    await app.echo();
    expect(app.button("Save")).toBeUndefined();
    await app.press(app.labelled("Remove my-model"));
    expect(app.sent.at(-1)?.config).toEqual({ customModels: [] });
  });

  it("stars a model and leaves a hidden one's row where it was", async () => {
    const app = await opened();
    await app.press(app.labelled("Select Claude"));
    await app.press(app.labelled("Show Opus in the model picker"));
    expect(app.patches.at(-1)).toEqual({
      setModelsHidden: [{ provider: "claudeAgent", model: "opus", hidden: true }],
    });
    await app.press(app.labelled("Add Sonnet to favorites"));
    expect(app.patches.at(-1)).toEqual({
      setModelFavorites: [{ provider: "claudeAgent", model: "sonnet", favorite: true }],
    });
    expect(app.slugs()).toEqual(["opus", "sonnet"]);
  });

  it("checks every provider again once at a time, and says when it can't", async () => {
    let checks = 0;
    let finish = () => {};
    let fail = (_reason: unknown) => {};
    const app = await opened({
      commands: {
        checkProviders: () => {
          checks += 1;
          return new Promise<void>((resolve, reject) => {
            finish = resolve;
            fail = reject;
          });
        },
      },
    });
    const refresh = () =>
      document.querySelector<HTMLButtonElement>("[data-tip='Refresh provider status']")!;
    refresh().click();
    await Promise.resolve();
    flush();
    expect(refresh().textContent).toContain("Refreshing providers");
    expect(refresh().disabled).toBe(true);
    finish();
    await settled();
    flush();
    expect(checks).toBe(1);
    expect(refresh().textContent).toContain("Checked");
    expect(app.server.takeToasts()).toEqual([]);

    refresh().click();
    await Promise.resolve();
    fail(serverFailure("Try later."));
    await settled();
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Could not refresh providers", Description: "Try later." },
    ]);
  });

  it("only shows the settings to a session that can't change them", async () => {
    const app = await opened({
      permissions: AuthAdministrativeClientScopes.filter(
        (scope) => scope !== AuthProvidersManageScope && scope !== AuthSettingsWriteScope,
      ),
    });
    expect(app.host.textContent).toContain("Limited permissions");
    expect(app.labelled("Enable Claude").hasAttribute("disabled")).toBe(true);
    await app.press(app.labelled("Select Claude"));
    expect(app.field("Display name").closest("[inert]")).not.toBeNull();
    expect(app.button("Add custom model")).toBeUndefined();
    expect(app.labelled("Add Opus to favorites").hasAttribute("disabled")).toBe(true);
  });

  it("holds back what the organization's policy pins", async () => {
    const app = await opened({
      config: {
        managedPolicy: {
          organization: "Acme",
          limits: {
            providers: {
              allowedDrivers: ["claudeAgent"],
              lockedInstanceFields: { claudeAgent: ["config.binaryPath"] },
            },
          },
        },
      },
      instances: {
        claudeAgent: { driver: "claudeAgent" },
        codex: { driver: "codex", enabled: false },
      },
    });
    expect(app.labelled("Enable Codex").hasAttribute("disabled")).toBe(true);
    await app.press(app.labelled("Select Claude"));
    expect(app.host.textContent).toContain("Managed by Acme.");
    expect(app.field("Binary path").closest("[inert]")).not.toBeNull();
  });
});

describe("adding and removing provider instances", () => {
  async function adding(given: Parameters<typeof opened>[0] = {}) {
    await import("./AddProviderDialog");
    const app = await opened(given);
    await app.press(app.button("Add provider"));
    await vi.waitFor(() => {
      flush();
      expect(app.button("Show more")).toBeDefined();
    });
    await app.press(app.button("Show more"));
    const dialog = () => document.querySelector("dialog");
    const type = (input: HTMLInputElement, text: string) => {
      input.value = text;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      flush();
    };
    const alert = () => dialog()?.querySelector("[role=alert]")?.textContent;
    return { ...app, dialog, type, alert };
  }

  it("adds an instance once its ID is free, and opens it in the editor", async () => {
    const app = await adding();
    await app.press(app.button("Claude"));
    await app.press(app.button("Next"));
    app.type(app.field("Instance ID"), "claudeAgent");
    await app.press(app.button("Next"));
    expect(app.alert()).toBe("An instance named 'claudeAgent' already exists.");
    app.type(app.field("Label"), "Second Claude");
    app.type(app.field("Instance ID"), "claude_second");
    await app.press(app.labelled("Add accent color for Second Claude"));
    // On the body, it would open behind the modal dialog.
    expect(app.button("Add color").closest("dialog")).not.toBeNull();
    await app.press(app.button("Add color"));
    await app.press(app.button("Next"));
    await app.press(app.button("Add instance"));
    expect(app.sent).toEqual([
      {
        driver: "claudeAgent",
        enabled: true,
        displayName: "Second Claude",
        accentColor: "#2563eb",
      },
    ]);
    expect(Object.keys(app.instances)).toEqual(["claudeAgent", "claude_second"]);
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Provider instance added" }]);
    await app.echo();
    expect(app.labelled("Select Second Claude").getAttribute("aria-pressed")).toBe("true");
  });

  it("adds a local command with a secret that reaches neither the log nor the state", async () => {
    const app = await adding();
    await app.press(app.button("Local ACP command"));
    await app.press(app.button("Next"));
    expect(app.alert()).toBe("Executable is required.");
    await app.commit(app.field("Executable"), "my-agent");
    const variables = [...document.querySelectorAll("dialog button")].find(
      (entry) => entry.textContent.trim() === "Add variable",
    ) as HTMLElement;
    await app.press(variables);
    await app.commit(app.labelled("Environment variable name 1"), "MY_KEY");
    await app.commit(app.labelled("Environment variable value 1"), KEY);
    await app.press(app.button("Next"));
    await app.press(app.button("Add instance"));
    expect(app.sent).toMatchObject([
      {
        driver: "acpRegistry",
        config: { source: "local", commandPath: "my-agent" },
        environment: [{ name: "MY_KEY", value: KEY, sensitive: true }],
      },
    ]);
    await app.echo();
    expect(app.records.length).toBeGreaterThan(0);
    expect(app.records.join("\n")).not.toContain(KEY);
    expect(JSON.stringify(app.server.runtime.state)).not.toContain(KEY);
  });

  it("stays open with the reason when the server refuses, and adds on a second try", async () => {
    let refusal: string | null = "Not today.";
    const app = await adding({ commands: { saveProviderInstance: () => refusal } });
    await app.press(app.button("Configure manually"));
    await app.press(app.button("Next"));
    await app.press(app.button("Add instance"));
    expect(app.alert()).toContain("Not today.");
    expect(app.server.takeToasts()).toEqual([]);
    refusal = null;
    await app.press(app.button("Add instance"));
    expect(app.server.takeToasts()).toMatchObject([{ Title: "Provider instance added" }]);
  });

  it("has the server prepare a registry agent before it's named and added", async () => {
    const prepared: string[] = [];
    let failure: string | null = "The download failed.";
    const app = await adding({
      commands: {
        prepareAcpAgent: (effect) => {
          prepared.push(effect.AgentId);
          if (failure !== null) return Promise.reject(serverFailure(failure));
          return { agentId: effect.AgentId, version: "1.2.0", distribution: "binary" };
        },
      },
    });
    await app.press(app.labelled("Add Made-up Agent"));
    expect(app.dialog()?.textContent).toContain("The download failed.");
    failure = null;
    await app.press(app.labelled("Add Made-up Agent"));
    expect(prepared).toEqual(["made-up-agent", "made-up-agent"]);
    expect(app.dialog()?.textContent).toContain("v1.2.0");
    expect(app.field("Label").value).toBe("Made-up Agent");
    await app.press(app.button("Continue to sign-in"));
    expect(app.dialog()?.textContent).toContain("Discovering sign-in methods…");
    await app.press(app.button("Skip for now"));
    expect(app.dialog()).toBeNull();
    expect(app.sent).toEqual([
      {
        driver: "acpRegistry",
        enabled: true,
        displayName: "Made-up Agent",
        config: { agentId: "made-up-agent", distribution: "auto" },
      },
    ]);
  });

  it("removes an instance only once confirmed, then its agent's files", async () => {
    const uninstalled: string[] = [];
    const app = await opened({
      instances: {
        claudeAgent: { driver: "claudeAgent", displayName: "Work" },
        made_up: {
          driver: "acpRegistry",
          displayName: "Made-up",
          config: { agentId: "made-up-agent" },
        },
      },
      commands: {
        uninstallAcpAgent: (effect) => {
          uninstalled.push(effect.AgentId);
          return Promise.reject(serverFailure("In use."));
        },
      },
    });
    await app.press(app.labelled("Select Made-up"));
    await app.press(app.labelled("Delete instance made_up"));
    expect(document.querySelector("dialog")?.textContent).toContain(
      "Remove the Made-up provider instance?",
    );
    expect(Object.keys(app.instances)).toEqual(["claudeAgent", "made_up"]);
    await app.press(app.button("Remove provider"));
    expect(Object.keys(app.instances)).toEqual(["claudeAgent"]);
    expect(uninstalled).toEqual(["made-up-agent"]);
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Provider deleted, but managed files remain", Description: "In use." },
    ]);

    await app.press(app.labelled("Select Work"));
    await app.press(app.labelled("Reset Work to defaults"));
    await app.press(app.button("Reset provider"));
    expect(app.instances).toEqual({});
    expect(uninstalled).toHaveLength(1);
    await app.echo();
    expect(app.labelled("Reset Claude to defaults")).toBeNull();
  });

  it("moves focus to the selected provider when a delete or reset takes its button away", async () => {
    const app = await opened({
      instances: {
        claudeAgent: { driver: "claudeAgent", displayName: "Work" },
        claude_second: { driver: "claudeAgent", displayName: "Second" },
      },
    });
    const remove = async (button: string, confirm: string) => {
      app.labelled(button).focus();
      await app.press(app.labelled(button));
      await app.press(app.button(confirm));
      expect(document.activeElement).toBe(app.labelled(button));
      await app.echo();
      expect(app.labelled(button)).toBeNull();
      return document.activeElement;
    };
    await app.press(app.labelled("Select Second"));
    const next = await remove("Delete instance claude_second", "Remove provider");
    expect(next?.getAttribute("aria-label")).toMatch(/^Select /);
    expect(next?.getAttribute("aria-pressed")).toBe("true");
    await app.press(app.labelled("Select Work"));
    expect(await remove("Reset Work to defaults", "Reset provider")).toBe(
      app.labelled("Select Claude"),
    );
  });

  it("offers no adding to a session that can't manage providers, or where no driver is allowed", async () => {
    const reader = await opened({
      permissions: AuthAdministrativeClientScopes.filter(
        (scope) => scope !== AuthProvidersManageScope,
      ),
    });
    expect(reader.button("Add provider")).toBeUndefined();
    reader.host.remove();
    const managed = await opened({
      config: {
        managedPolicy: { organization: "Acme", limits: { providers: { allowedDrivers: [] } } },
      },
    });
    expect(managed.button("Add provider")).toBeUndefined();
    expect(managed.button("Add hub")).toBeDefined();
    expect(managed.host.textContent).not.toContain("Text generators");
  });
});

const alertText = () => document.querySelector("dialog [role=alert]")?.textContent ?? null;

const typed = (input: HTMLInputElement, text: string) => {
  input.value = text;
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  flush();
};

type IOpenedPage = Awaited<ReturnType<typeof opened>>;

function expectNoKey(app: IOpenedPage) {
  expect(app.records.length).toBeGreaterThan(0);
  expect(app.records.join("\n")).not.toContain(KEY);
  expect(JSON.stringify(app.server.runtime.state)).not.toContain(KEY);
}

describe("usage providers", () => {
  it("adds a hub whose key stays out of the log, after a refusal, and removes it once confirmed", async () => {
    await import("./AddUsageSourceDialog");
    let refusal: string | null = "Not today.";
    const saved: unknown[] = [];
    const settings: Record<string, unknown> = {};
    const app = await opened({
      settings,
      commands: {
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          return refusal;
        },
      },
    });
    await app.press(app.button("Add hub"));
    const add = () =>
      [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(
        (entry) => entry.textContent.trim() === "Add hub",
      )!;
    typed(app.field("Hub URL"), "https://hub.example:8318");
    expect(add().disabled).toBe(true);
    typed(app.field("Management key"), KEY);
    await app.press(add());
    expect(alertText()).toBe("Not today.");
    refusal = null;
    await app.press(add());
    expect(document.querySelector("dialog")).toBeNull();
    const source = {
      kind: "cliproxy",
      url: "https://hub.example:8318",
      managementKey: KEY,
      enabled: true,
    };
    expect(saved.at(-1)).toEqual({ usageLimitSources: { "cliproxy-hub.example-8318": source } });
    expectNoKey(app);

    settings.usageLimitSources = { hub: { ...source, managementKey: "", label: "Work hub" } };
    await app.echo();
    await app.press(app.labelled("Remove Work hub"));
    expect(app.patches).toEqual([]);
    await app.press(
      [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(
        (entry) => entry.textContent.trim() === "Remove",
      )!,
    );
    expect(app.patches).toEqual([{ usageLimitSources: { hub: null } }]);
  });
});

describe("text generators", () => {
  const MODELS = [{ id: "gpt-tiny", name: "GPT Tiny" }];
  const GENERATOR = {
    kind: "openaiCompatible",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "stored-marker",
    enabled: true,
  };

  it("checks a new generator before saving it, then points a task at it and tests it", async () => {
    await import("./TextGeneratorWizard");
    let unreachable: string | null = "The key was refused.";
    const saved: unknown[] = [];
    const settings: Record<string, unknown> = {};
    const app = await opened({
      settings,
      commands: {
        checkGenerator: () =>
          unreachable === null ? { Data: MODELS, Error: null } : { Data: null, Error: unreachable },
        testGenerator: () => Promise.reject(serverFailure("No credit left.")),
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          return null;
        },
      },
    });
    await app.press(app.button("Add generator"));
    expect(app.button("Connect").disabled).toBe(true);
    typed(app.field("API key"), KEY);
    await app.press(app.button("Connect"));
    expect(alertText()).toBe("The key was refused.");
    expect(saved).toEqual([]);
    unreachable = null;
    await app.press(app.button("Connect"));
    expect(saved).toEqual([{ textGenerators: { openai: { ...GENERATOR, apiKey: KEY } } }]);
    expectNoKey(app);

    settings.textGenerators = { openai: GENERATOR };
    settings.textGenerationModelSelection = { instanceId: "openai", model: "gpt-tiny" };
    await app.echo();
    expect(document.querySelector("dialog")?.textContent).toContain(
      "OpenAI is connected and lists 1 model.",
    );
    await app.press(app.labelled("Test the model for Thread titles and other generated text"));
    expect(alertText()).toBe("No credit left.");
  });

  it("edits one without its key, and won't bring back one that was removed", async () => {
    await import("./TextGeneratorWizard");
    const saved: unknown[] = [];
    const settings: Record<string, unknown> = { textGenerators: { openai: GENERATOR } };
    const app = await opened({
      settings,
      config: {
        environment: {
          serverVersion: "1.2.3",
          platform: { os: "windows" },
          capabilities: { textGeneratorUpdates: true },
        },
      },
      commands: {
        checkGenerator: () => ({ Data: MODELS, Error: null }),
        saveSecretSettings: (effect) => {
          saved.push(effect.Patch);
          return null;
        },
      },
    });
    await app.press(app.labelled("Enable OpenAI"));
    expect(saved.at(-1)).toEqual({
      textGenerators: { openai: { update: { ...GENERATOR, enabled: false } } },
    });
    const pick = async (name: string) => {
      await app.press(app.labelled("More actions for OpenAI"));
      await app.press(
        [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
          (entry) => entry.textContent.trim() === name,
        )!,
      );
    };
    await pick("Remove");
    expect(app.patches).toEqual([]);
    await app.press(
      [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(
        (entry) => entry.textContent.trim() === "Remove",
      )!,
    );
    expect(app.patches).toEqual([{ textGenerators: { openai: null } }]);
    await pick("Edit");
    typed(app.field("Name (optional)"), "Mine");
    await app.press(app.button("Save and continue"));
    expect(saved.at(-1)).toEqual({
      textGenerators: { openai: { update: { ...GENERATOR, label: "Mine" } } },
    });
    await app.press(app.button("Back"));
    settings.textGenerators = {};
    await app.echo();
    expect(alertText()).toBe("This text generator no longer exists.");
    expect(app.button("Save and continue").disabled).toBe(true);
  });
});

describe("an ACP agent", () => {
  const session = (id: string) => ({
    sessionId: id,
    cwd: "/repo",
    additionalDirectories: [],
    title: `Session ${id}`,
    updatedAt: null,
    importedThreadId: null,
  });

  async function agent(commands: IEffectStubs, extra?: Parameters<typeof wireProvider>[2]) {
    await import("./AcpAgentSection");
    const app = await opened({
      instances: { made_up: { driver: "acpRegistry", displayName: "Made-up" } },
      config: {
        providers: [
          wireProvider("made_up", [], {
            driver: "acpRegistry",
            nativeSessions: { canList: true, canLoad: true, canResume: false, canDelete: true },
            configurableProviders: true,
            ...extra,
          }),
        ],
      },
      commands,
    });
    await app.server.sendShell({
      kind: "snapshot",
      snapshot: {
        snapshotSequence: 1,
        projects: [{ id: "project-1", title: "One", workspaceRoot: "/repo" }],
        threads: [],
      },
    } as never);
    await app.press(app.labelled("Select Made-up"));
    return app;
  }

  it("lists its sessions by page, imports one until its history is copied, and deletes another", async () => {
    const deleted: string[] = [];
    let failure: string | null = "The history couldn't be read.";
    const app = await agent({
      acpSessions: (effect) =>
        effect.Cursor === null
          ? { Sessions: [session("a")], NextCursor: "next" }
          : { Sessions: [session("b")], NextCursor: null },
      importAcpSession: () => ({ ThreadId: "thread-9", Imported: true, Error: failure }),
      deleteAcpSession: (effect) => void deleted.push(effect.SessionId),
    });
    await app.press(app.button("List sessions"));
    await app.press(app.button("Load more"));
    const row = (id: string) =>
      [...app.host.querySelectorAll("li")].find((entry) =>
        entry.textContent.includes(`Session ${id}`),
      )!;
    const [take, remove] = row("a").querySelectorAll("button");
    await app.press(take!);
    expect(take!.textContent).toBe("Import");
    expect(remove!.disabled).toBe(true);
    failure = null;
    await app.press(take!);
    expect(take!.textContent).toBe("Imported");
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "Could not import ACP session", Description: "The history couldn't be read." },
      { Title: "ACP session imported" },
    ]);

    await app.press(row("b").querySelectorAll("button")[1]!);
    expect(deleted).toEqual([]);
    await app.press(
      [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(
        (entry) => entry.textContent === "Delete",
      )!,
    );
    expect(deleted).toEqual(["b"]);
    expect(row("b")).toBeUndefined();
  });

  it("logs out, and forgets the sessions it had listed", async () => {
    const out: string[] = [];
    const app = await agent(
      {
        acpSessions: () => ({ Sessions: [session("a")], NextCursor: null }),
        logOutAcpAgent: (effect) => void out.push(effect.InstanceId),
      },
      { auth: { status: "authenticated", canLogout: true } },
    );
    await app.press(app.button("List sessions"));
    expect(app.host.textContent).toContain("Session a");
    await app.press(app.button("Log out"));
    expect(out).toEqual(["made_up"]);
    expect(app.host.textContent).not.toContain("Session a");
  });

  it("saves write-only headers, and never quotes or keeps them", async () => {
    const sent: unknown[] = [];
    const app = await agent({
      acpProviders: () => [
        { providerId: "main", supported: ["openai"], required: false, current: null },
      ],
      configureAcpProvider: (effect) => {
        sent.push(effect.Routing);
        return null;
      },
    });
    await app.press(app.button("List providers"));
    const headers = () => app.labelled("main write-only headers JSON");
    typed(app.labelled("main base URL"), "https://api.example.com");
    typed(headers(), `{"Authorization": ${KEY}}`);
    await app.press(app.button("Save"));
    expect(app.host.querySelector("[role=alert]")?.textContent).toBe("Headers must be valid JSON.");
    expect(sent).toEqual([]);
    typed(headers(), JSON.stringify({ Authorization: KEY }));
    await app.press(app.button("Save"));
    expect(sent).toEqual([
      { ApiType: "openai", BaseUrl: "https://api.example.com", Headers: { Authorization: KEY } },
    ]);
    expect(headers().value).toBe("");
    expect(app.host.textContent).toContain("Configured");
    expect(app.button("Disable")).toBeDefined();
    expectNoKey(app);

    const publish = async (extra: Parameters<typeof wireProvider>[2]) => {
      await app.server.sendConfig({
        version: 1,
        type: "providerStatuses",
        payload: { providers: [wireProvider("made_up", [], { driver: "acpRegistry", ...extra })] },
      });
      await settled();
      flush();
    };
    const able = {
      nativeSessions: { canList: true, canLoad: true, canResume: false },
      configurableProviders: true,
    };
    await publish({ checkedAt: "2026-11-18T00:00:00.000Z" });
    expect(app.button("Disable").disabled).toBe(true);
    await publish(able);
    expect(app.button("Disable").disabled).toBe(false);
    await publish({ ...able, configurableProviders: false });
    expect(app.button("Disable")).toBeUndefined();
  });
});
