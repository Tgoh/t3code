import { render } from "@solidjs/web";
import {
  AuthAdministrativeClientScopes,
  type ProviderAuthState,
  type ProviderInstallState,
} from "@t3tools/contracts";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Environment from "./Environment";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireServerConfig } from "./Infrastructure/settings";
import ProviderSetupDialog from "./ProviderSetupDialog";
import {
  configSnapshot,
  connect,
  ENV,
  type IEffectStubs,
  WIRE_SETTINGS,
  wireProvider,
} from "./testing/server";

const CODE = "made-up-code-123";
const PAGE = "https://example.com/made-up-sign-in";

beforeEach(() => {
  Element.prototype.getAnimations = () => [];
  HTMLDialogElement.prototype.showModal = function showModal() {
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

const IDLE = {
  phase: "idle",
  flowId: null,
  authorizationUrl: null,
  expiresAt: null,
  message: null,
} as unknown as ProviderAuthState;

const WAITING = {
  ...IDLE,
  phase: "waiting",
  flowId: "flow-1",
  interaction: {
    type: "browser",
    id: "flow-1",
    url: PAGE,
    requiresConsent: false,
    acceptsCallback: true,
    callbackKind: "code",
  },
} as unknown as ProviderAuthState;

const MISSING = {
  phase: "idle",
  operationId: null,
  downloadedBytes: 0,
  totalBytes: null,
  version: null,
  installedVersion: null,
  canRemove: false,
  message: null,
} as unknown as ProviderInstallState;

/** The setup dialog over one provider, with the sign-in and install the server reports. */
async function opened(given: {
  driver: "claudeAgent" | "codex";
  config?: Record<string, unknown>;
  provider?: Record<string, unknown>;
  auth?: ProviderAuthState;
  install?: ProviderInstallState;
  commands?: IEffectStubs;
}) {
  const records: string[] = [];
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
        Session: { authenticated: true, permissions: [...AuthAdministrativeClientScopes] },
      }),
      ...given.commands,
    },
    resources: {
      exposes: {
        "Setup/SignIn": { State: given.auth ?? IDLE, Error: null },
        "Setup/Install": { State: given.install ?? MISSING, Error: null },
      },
    },
  });
  server.runtime.on("record", (record) => records.push(JSON.stringify(record)));
  await server.sendConfig(
    configSnapshot(
      [
        wireProvider(given.driver, [], {
          installed: false,
          status: "error",
          auth: { status: "unauthenticated" },
          setup: { canAuthenticate: true, canInstall: true },
          ...given.provider,
        }),
      ],
      {
        ...WIRE_SETTINGS,
        providerInstances: { [given.driver]: { driver: given.driver, config: given.config ?? {} } },
      },
    ),
  );
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ProviderSetupDialog
            config={server.environment().Replica.Config as IWireServerConfig}
            instanceId={given.driver}
            onSettings={() => {}}
            onClose={() => {}}
          />
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  const rest = async () => {
    flush();
    await settled();
    flush();
  };
  await rest();
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((held) => held.textContent.trim() === text);
  return {
    server,
    records,
    button,
    text: () => document.body.textContent,
    press: async (text: string) => {
      button(text)!.click();
      await rest();
    },
    paste: async (text: string) => {
      const input = document.querySelector<HTMLInputElement>("input[type=password]")!;
      input.value = text;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      flush();
      input.form!.requestSubmit();
      await rest();
      return input;
    },
  };
}

describe("setting up a provider", () => {
  it("installs it, and shows why when the server can't", async () => {
    const app = await opened({
      driver: "claudeAgent",
      commands: {
        startProviderInstall: () => {
          throw serverFailure("No disk space.");
        },
      },
    });
    await app.press("Install Claude");
    expect(app.text()).toContain("No disk space.");
  });

  it("keeps a pasted code and the sign-in link out of the app's state and the action log", async () => {
    const sent: string[] = [];
    let refusal: string | null = "That code expired.";
    const app = await opened({
      driver: "claudeAgent",
      provider: { installed: true },
      auth: WAITING,
      commands: {
        completeSignIn: (effect) => {
          sent.push(`${effect.FlowId} ${effect.Callback}`);
          return refusal;
        },
      },
    });
    const input = await app.paste(` ${CODE} `);
    expect(app.text()).toContain("That code expired.");
    expect(input.value).toContain(CODE);
    refusal = null;
    await app.paste(CODE);
    expect(input.value).toBe("");
    expect(sent).toEqual([`flow-1 ${CODE}`, `flow-1 ${CODE}`]);
    expect(app.records.length).toBeGreaterThan(0);
    for (const secret of [CODE, PAGE]) {
      expect(app.records.join("\n")).not.toContain(secret);
      expect(JSON.stringify(app.server.runtime.state)).not.toContain(secret);
    }
  });
});

describe("connecting a ChatGPT account", () => {
  const connecting = async (installs: boolean) => {
    const calls: string[] = [];
    const app = await opened({
      driver: "codex",
      config: { setupMode: "managed" },
      commands: {
        providerRuntime: () => ({ Installed: false, Outdated: false }),
        startProviderInstall: () => {
          calls.push("install");
          return { OperationId: "op-1", Ready: null };
        },
        awaitProviderInstall: (effect) => {
          calls.push(`installed ${effect.OperationId}`);
          return installs;
        },
        startProviderSignIn: () => {
          calls.push("sign in");
          return "flow-1";
        },
        openSignInPage: () => void calls.push("open page"),
        awaitSignIn: () => {
          calls.push("signed in");
          return "succeeded";
        },
        checkProvider: () => void calls.push("check"),
      },
    });
    await app.press("Continue with ChatGPT");
    return calls;
  };

  it("installs Codex first, signs in, then has the server look again", async () => {
    expect(await connecting(true)).toEqual([
      "install",
      "installed op-1",
      "sign in",
      "open page",
      "signed in",
      "check",
    ]);
  });

  it("stops at an install that was cancelled", async () => {
    expect(await connecting(false)).toEqual(["install", "installed op-1"]);
  });
});
