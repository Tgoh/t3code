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

type IStoredInstance = Record<string, unknown> & {
  environment?: Array<{ name: string; value: string; sensitive: boolean }>;
};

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
        if (mutation.operation !== "upsert") throw new Error("expected an upsert");
        const instance = copy(mutation.instance) as unknown as IStoredInstance;
        sent.push(instance);
        instances[mutation.instanceId] = instance;
        patches.push(effect.Patch);
        return null;
      },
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
