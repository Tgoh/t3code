import type { ManagedPolicySummary } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  acpSelectionError,
  canAddProviders,
  draftInstanceId,
  firstDriver,
  hasRegistryAgent,
  instanceIdError,
  landingStep,
  newIdentity,
  newInstance,
  offeredDrivers,
  registryAgentConfig,
  takenInstanceIds,
} from "./addProvider";
import type { IRegistryAgent } from "./Infrastructure/acpRegistry";
import type { IWireServerSettings } from "./Infrastructure/settings";

const allowing = (...drivers: string[]) =>
  ({
    organization: "Acme",
    limits: { providers: { allowedDrivers: drivers } },
  }) as unknown as ManagedPolicySummary;

const settingsWith = (providerInstances: Record<string, unknown>) =>
  ({ providerInstances }) as unknown as IWireServerSettings;

const AGENT = {
  id: "made-up-agent",
  name: "Made-up",
  version: "1.0.0",
  distribution: "npx",
} as unknown as IRegistryAgent;

describe("the drivers offered", () => {
  it("lists every driver but ACP, which is offered on its own", () => {
    const offer = offeredDrivers(undefined);
    const kinds = [...offer.Featured, ...offer.More].map((driver) => driver.driverKind);
    expect(kinds).toEqual(expect.arrayContaining(["codex", "claudeAgent", "kiro"]));
    expect(kinds).not.toContain("acpRegistry");
    expect(offer.Acp).toBe(true);
    expect(firstDriver(offer)).toBe("codex");
  });

  it("leaves out what the policy doesn't allow, and starts on what's left", () => {
    const claude = offeredDrivers(allowing("claudeAgent"));
    expect([...claude.Featured, ...claude.More].map((driver) => driver.driverKind)).toEqual([
      "claudeAgent",
    ]);
    expect(claude.Acp).toBe(false);
    expect(firstDriver(claude)).toBe("claudeAgent");
    expect(firstDriver(offeredDrivers(allowing("acpRegistry")))).toBe("acpRegistry");
    expect(canAddProviders(allowing())).toBe(false);
    expect(canAddProviders(undefined)).toBe(true);
  });
});

describe("a new instance's ID", () => {
  const taken = takenInstanceIds(settingsWith({ claudeAgent_work: { driver: "claudeAgent" } }));

  it("follows the label until it's typed, and steps past the ones in use", () => {
    const identity = newIdentity("claudeAgent");
    expect(draftInstanceId("claudeAgent", identity, taken)).toBe("claudeAgent_2");
    expect(draftInstanceId("claudeAgent", { ...identity, Label: "Home" }, taken)).toBe(
      "claudeAgent_home",
    );
    expect(draftInstanceId("claudeAgent", { ...identity, Label: "Work" }, taken)).not.toBe(
      "claudeAgent_work",
    );
    expect(
      draftInstanceId("claudeAgent", { ...identity, Label: "Home", InstanceId: "mine" }, taken),
    ).toBe("mine");
  });

  it("is refused when empty, too long, badly formed or taken", () => {
    expect(instanceIdError("", taken)).toContain("required");
    expect(instanceIdError("a".repeat(65), taken)).toContain("64");
    expect(instanceIdError("2nd", taken)).toContain("start with a letter");
    expect(instanceIdError("codex", taken)).toBe("An instance named 'codex' already exists.");
    expect(instanceIdError("a".repeat(64), taken)).toBeNull();
  });
});

describe("moving between the steps", () => {
  const clear = { Selection: null, InstanceId: null };

  it("stops at the first step on the way that isn't done, and never stops a move back", () => {
    expect(landingStep(0, 2, clear)).toEqual({ Step: 2, Blocked: false });
    expect(landingStep(0, 2, { ...clear, InstanceId: "Taken" })).toEqual({
      Step: 1,
      Blocked: true,
    });
    expect(landingStep(0, 1, { Selection: "None", InstanceId: "Taken" })).toEqual({
      Step: 0,
      Blocked: true,
    });
    expect(landingStep(1, 0, { Selection: "None", InstanceId: "Taken" })).toEqual({
      Step: 0,
      Blocked: false,
    });
  });

  it("needs an ACP agent to be chosen in the way its source calls for", () => {
    expect(acpSelectionError("codex", "search", null, {})).toBeNull();
    expect(acpSelectionError("acpRegistry", "search", null, {})).not.toBeNull();
    expect(acpSelectionError("acpRegistry", "search", AGENT, {})).toBeNull();
    expect(acpSelectionError("acpRegistry", "manual", AGENT, { agentId: " " })).not.toBeNull();
    expect(acpSelectionError("acpRegistry", "local", null, { commandPath: "" })).toBe(
      "Executable is required.",
    );
    expect(acpSelectionError("acpRegistry", "local", null, { commandPath: "agent" })).toBeNull();
  });
});

describe("the instance that's saved", () => {
  it("leaves out what wasn't filled in", () => {
    const identity = { ...newIdentity("claudeAgent"), Label: "  " };
    expect(newInstance("claudeAgent", identity, {}, [])).toEqual({
      driver: "claudeAgent",
      enabled: true,
    });
  });

  it("points a new Codex at an existing install", () => {
    expect(newInstance("codex", newIdentity("codex"), { homePath: "~/.codex-2" }, [])).toEqual({
      driver: "codex",
      enabled: true,
      displayName: "Codex",
      config: { homePath: "~/.codex-2", setupMode: "existing" },
    });
  });

  it("keeps only an official icon, and knows an agent that's already added", () => {
    expect(registryAgentConfig({ ...AGENT, icon: "https://example.com/icon.svg" })).toEqual({
      agentId: "made-up-agent",
      distribution: "auto",
    });
    const held = (config: object) => settingsWith({ one: { driver: "acpRegistry", config } });
    expect(hasRegistryAgent(held({ agentId: "made-up-agent" }), "made-up-agent")).toBe(true);
    expect(
      hasRegistryAgent(held({ agentId: "made-up-agent", source: "local" }), "made-up-agent"),
    ).toBe(false);
  });
});
