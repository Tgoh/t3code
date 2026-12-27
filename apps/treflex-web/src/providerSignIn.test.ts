import type { ProviderAuthState, ProviderInstallState } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { installReady, runtimeView, setupKind, signInOutcome, signInPage } from "./providerSignIn";

const install = (given: Partial<ProviderInstallState>) =>
  ({
    operationId: "new",
    phase: "idle",
    downloadedBytes: 0,
    totalBytes: null,
    version: null,
    installedVersion: null,
    message: null,
    ...given,
  }) as ProviderInstallState;

const auth = (given: Partial<Record<keyof ProviderAuthState, unknown>>) =>
  ({
    phase: "waiting",
    flowId: "new",
    authorizationUrl: "https://example.com/a",
    message: null,
    ...given,
  }) as ProviderAuthState;

type IRuntimeInput = Parameters<typeof runtimeView>[0];
const provider = (given: Record<string, unknown>) =>
  ({
    driver: "claudeAgent",
    installed: false,
    status: "error",
    auth: { status: "unauthenticated" },
    setup: { canInstall: true, canAuthenticate: true },
    ...given,
  }) as unknown as IRuntimeInput["Provider"] & NonNullable<Parameters<typeof setupKind>[0]>;

describe("waiting on the server", () => {
  it("ignores the install and the sign-in before this one", () => {
    const done = { phase: "succeeded", installedVersion: "1.0.0" } as const;
    expect(installReady(install({ ...done, operationId: "old" as never }), "new")).toBeUndefined();
    expect(installReady(install({ phase: "downloading" }), "new")).toBeUndefined();
    expect(installReady(install(done), "new")).toBe(true);
    expect(installReady(install({ ...done, phase: "cancelled" }), "new")).toBe(false);
    expect(signInOutcome(auth({ phase: "succeeded", flowId: "old" }), "new")).toBeUndefined();
    expect(signInOutcome(auth({ phase: "cancelled" }), "new")).toBe("cancelled");
  });

  it("opens the sign-in page only once this sign-in has one", () => {
    expect(signInPage(auth({ flowId: "old" }), "new")).toBeUndefined();
    expect(signInPage(auth({ phase: "starting" }), "new")).toBeUndefined();
    expect(signInPage(auth({}), "new")).toBe("https://example.com/a");
    expect(signInPage(auth({ phase: "failed" }), "new")).toBeNull();
  });
});

describe("the runtime row", () => {
  const view = (given: Partial<IRuntimeInput>) =>
    runtimeView({
      Name: "Claude",
      Provider: provider({}),
      Install: install({}),
      CustomBinary: false,
      Enabled: true,
      ManagedRuntime: false,
      ...given,
    });

  it("offers an install only where one would do something", () => {
    expect(view({}).Install).toBe("Install Claude");
    expect(view({ Install: install({ phase: "failed" }) }).Install).toBe("Retry installation");
    expect(view({ Install: install({ phase: "downloading" }) }).Install).toBeNull();
    expect(view({ CustomBinary: true }).Install).toBeNull();
    expect(view({ Provider: provider({ installed: true }) }).Install).toBeNull();
    const old = { version: "2.0.0", installedVersion: "1.0.0" };
    expect(
      view({
        Provider: provider({ driver: "antigravity" }),
        Install: install(old),
        ManagedRuntime: true,
      }).Install,
    ).toBe("Update Claude");
  });
});

describe("what a provider's setup involves", () => {
  it("follows the driver, its mode and what the server can do", () => {
    const bare = provider({ setup: undefined });
    expect(setupKind(undefined, "antigravity", {})).toBe("install");
    expect(setupKind(provider({}), "codex", { setupMode: "managed" })).toBe("chatgpt");
    expect(setupKind(provider({}), "codex", { setupMode: "existing" })).toBe("install");
    expect(setupKind(provider({ setup: { canAuthenticate: true } }), "grok", {})).toBe("account");
    expect(setupKind(provider({ setup: { canAuthenticate: false } }), "cursor", {})).toBe(
      "cursorKey",
    );
    expect(setupKind(bare, "claudeAgent", {})).toBeNull();
  });
});
