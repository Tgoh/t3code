import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import { AuthAdministrativeClientScopes, AuthProvidersManageScope } from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import { SecretsSettings } from "./SecretsSettings";
import { openView } from "./Settings";
import { SettingsView } from "./SettingsView";
import { SourceControlSettings } from "./SourceControlSettings";
import {
  configSnapshot,
  connect,
  type IEffectStubs,
  replayProvider,
  WIRE_SETTINGS,
} from "./testing/server";

const REFERENCE = "op://Vault/GitHub/token";
const WORK = {
  kind: "one_password",
  label: "Work",
  config: { account: "made-up.1password.com" },
};
const reading = (provider: string) => ({
  secretProviders: { work: WORK },
  sourceControlHosts: {
    github: { tokens: { "github.com": { provider, reference: REFERENCE } } },
  },
});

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
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function opened(
  given: {
    page?: "secrets" | "source-control";
    view?: () => JSX.Element;
    permissions?: readonly string[];
    settings?: Record<string, unknown>;
    config?: Record<string, unknown>;
    commands?: IEffectStubs;
  } = {},
) {
  const patches: unknown[] = [];
  const page = given.page ?? "secrets";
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
      scanSourceControl: () => ({
        VersionControl: [],
        Hosts: [
          {
            Kind: "github",
            Label: "GitHub",
            Executable: "gh",
            Available: false,
            Version: null,
            InstallHint: "Install gh.",
            Auth: { Status: "unknown", Account: null, Detail: null, Logins: [] },
            AppSignIn: false,
          },
        ],
      }),
      listTrackers: () => ({ trackers: [], bindings: {} }),
      updateServerSettings: (effect) => {
        patches.push(effect.Patch);
        return {};
      },
      saveSecretSettings: (effect) => {
        patches.push(effect.Patch);
        return null;
      },
      ...given.commands,
    },
  });
  const snapshot = configSnapshot([replayProvider()], { ...WIRE_SETTINGS, ...given.settings });
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      environment: {
        serverVersion: "1.2.3",
        platform: { os: "windows" },
        capabilities: { secretSourceCheck: true },
      },
      featureFlags: { secretProviders: true },
      secretProviderSettings: true,
      secretReferences: true,
      ...given.config,
    },
  } as unknown as typeof snapshot);
  await server.runtime.dispatch(openView, server.envId(), { Kind: "settings", Page: page });
  await settled();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          {given.view?.() ??
            (page === "secrets" ? (
              <SecretsSettings />
            ) : (
              <SourceControlSettings state={server.environment().Local.SourceControlPage!} />
            ))}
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
  const labelled = <E extends HTMLElement = HTMLElement>(label: string) =>
    document.querySelector<E>(`[aria-label="${label}"]`);
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((entry) => entry.textContent.trim() === text);
  const press = async (element: HTMLElement | null | undefined) => {
    element!.click();
    flush();
    await settled();
    flush();
  };
  const type = (input: HTMLInputElement | null | undefined, text: string) => {
    input!.focus();
    flush();
    input!.value = text;
    input!.dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
  };
  const commit = async (input: HTMLInputElement | null | undefined, text: string) => {
    type(input, text);
    input!.blur();
    flush();
    await settled();
    flush();
  };
  return { server, host, patches, labelled, button, press, type, commit };
}

const field = (label: string) => {
  const found = [...document.querySelectorAll("label")].find(
    (entry) => entry.textContent === label,
  )!;
  return document.getElementById(found.htmlFor) as HTMLInputElement;
};

describe("the Secrets page", () => {
  it("adds a provider once its fields are right, and hides its account", async () => {
    const app = await opened();
    expect(app.host.textContent).toContain("No secret providers configured.");
    await app.press(app.button("Add provider"));
    const submit = () => document.querySelector<HTMLButtonElement>("dialog button[type=submit]")!;
    await app.press(submit());
    expect(
      [...document.querySelectorAll("[role=alert]")].map((entry) => entry.textContent),
    ).toEqual(["Enter a name.", "Enter the 1Password account."]);
    app.type(field("Name"), "Work");
    app.type(field("Account"), "made-up.1password.com");
    await app.press(submit());
    expect(app.patches).toEqual([{ secretProviders: { work: WORK } }]);
  });

  it("names what reads from a provider before removing it", async () => {
    const app = await opened({ settings: reading("work") });
    expect(app.host.textContent).not.toContain("made-up.1password.com");
    await app.press(app.labelled("Remove Work"));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("These read from Work and will be unset.");
    expect(dialog.textContent).toContain("GitHub · github.com");
    expect(app.patches).toEqual([]);
    await app.press(app.button("Remove provider"));
    expect(app.patches).toEqual([{ secretProviders: { work: null } }]);
  });

  it("only shows providers to a session that can't manage them", async () => {
    const app = await opened({
      settings: reading("work"),
      permissions: AuthAdministrativeClientScopes.filter(
        (scope) => scope !== AuthProvidersManageScope,
      ),
    });
    expect(app.host.textContent).toContain("Work");
    expect(app.button("Add provider")).toBeUndefined();
    expect(app.labelled("Remove Work")).toBeNull();
  });

  it("asks for an update where the server can't manage them", async () => {
    const app = await opened({ config: { secretProviderSettings: false } });
    expect(app.host.textContent).toContain("to manage its secret providers.");
    expect(app.button("Add provider")).toBeUndefined();
  });

  it("is in the nav only where the server has secret providers", async () => {
    const entries = async (secretProviders: boolean) => {
      const { host } = await opened({
        config: { featureFlags: { secretProviders } },
        view: () => <SettingsView page="secrets" />,
      });
      return [...host.querySelectorAll("nav button")].map((entry) => entry.textContent.trim());
    };
    expect(await entries(true)).toContain("Secrets");
    expect(await entries(false)).not.toContain("Secrets");
  });
});

describe("a source control token read from a secret provider", () => {
  const NAME = "GitHub token";
  const unfolded = async (given: Parameters<typeof opened>[0] = {}) => {
    const app = await opened({ page: "source-control", ...given });
    await app.press(app.labelled("Toggle GitHub details"));
    const reference = () => app.labelled<HTMLInputElement>(`${NAME} reference`);
    return { ...app, reference };
  };

  it("is set by picking the provider and naming the secret", async () => {
    const app = await unfolded({ settings: { secretProviders: { work: WORK } } });
    await app.press(app.labelled(`${NAME} source`));
    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
      (entry) => entry.textContent.trim() === "Work",
    );
    await app.press(option);
    expect(app.button("Save")!.disabled).toBe(true);
    await app.commit(app.reference(), "not a reference");
    expect(document.querySelector("[role=alert]")).not.toBeNull();
    expect(app.button("Save")!.disabled).toBe(true);
    await app.commit(app.reference(), REFERENCE);
    expect(document.querySelector("[role=alert]")).toBeNull();
    await app.press(app.button("Save"));
    expect(app.patches).toEqual([
      {
        sourceControlHosts: {
          github: { tokens: { "github.com": { provider: "work", reference: REFERENCE } } },
        },
      },
    ]);
  });

  it("can be checked, and says why it didn't resolve", async () => {
    let answer: () => string | null = () => "No item called GitHub.";
    const asked: unknown[] = [];
    const app = await unfolded({
      settings: reading("work"),
      commands: {
        checkSecret: (effect) => {
          asked.push(effect.Source);
          return answer();
        },
      },
    });
    expect(app.reference()!.value).toBe(REFERENCE);
    const check = () => document.querySelector<HTMLElement>(`[aria-label^="Check ${NAME}"]`);
    await app.press(check());
    expect(check()!.getAttribute("aria-label")).toBe(
      `Check ${NAME} failed: No item called GitHub.`,
    );
    answer = () => {
      throw serverFailure("Socket closed.");
    };
    await app.press(check());
    expect(check()!.getAttribute("aria-label")).toContain("Could not reach the server");
    answer = () => null;
    await app.press(check());
    expect(check()!.getAttribute("aria-label")).toBe(`Check ${NAME} resolved`);
    expect(asked[0]).toEqual({ provider: "work", reference: REFERENCE });
  });

  it("keeps a reference to a provider that's gone, and offers no source without providers", async () => {
    const gone = await unfolded({ settings: { ...reading("gone"), secretProviders: {} } });
    expect(gone.reference()!.value).toBe(REFERENCE);
    expect(gone.labelled(`${NAME} source`)!.title).toBe("gone");
    gone.host.remove();
    const plain = await unfolded();
    expect(plain.labelled(`${NAME} source`)).toBeNull();
    expect(plain.labelled(NAME)).not.toBeNull();
  });
});
