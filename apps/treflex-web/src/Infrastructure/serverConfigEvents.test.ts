import type { ServerConfig, ServerConfigStreamEvent } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  heldServerConfig,
  holdServerConfigEvent,
  SERVER_CONFIG_OPT_INS,
} from "./serverConfigEvents";

const config = {
  environment: { environmentId: "env" },
  settings: { a: 1 },
  providers: [{ instanceId: "codex" }],
  keybindings: [],
  issues: [],
} as unknown as ServerConfig;

const hold = (event: Record<string, unknown>) =>
  holdServerConfigEvent("env", { version: 1, ...event } as unknown as ServerConfigStreamEvent);

describe("server config opt-ins", () => {
  it("ask for stock's compact config, keeping the keybindings this client shows", () => {
    expect(SERVER_CONFIG_OPT_INS).toEqual({
      keybindingsOverridesOnly: true,
      sparseSettings: true,
      usageLimitSources: true,
      hostPressure: true,
      environmentThemes: true,
      providerStatusDeltas: true,
      modelCapabilityProfiles: true,
    });
  });

  it("hold the config the stream last delivered, so a reconnect can name it", () => {
    expect(heldServerConfig("env")).toBeUndefined();
    hold({ type: "settingsUpdated", payload: { settings: { a: 2 } } });
    expect(heldServerConfig("env")).toBeUndefined();
    hold({ type: "snapshot", config });
    hold({ type: "settingsUpdated", payload: { settings: { a: 2 } } });
    hold({ type: "providerStatuses", payload: { providers: [{ instanceId: "claudeAgent" }] } });
    hold({ type: "keybindingsUpdated", payload: { keybindings: [{ key: "k" }], issues: [] } });
    hold({ type: "usageLimitSourcesUpdated", payload: { sources: [] } });
    expect(heldServerConfig("env")).toEqual({
      ...config,
      settings: { a: 2 },
      providers: [{ instanceId: "claudeAgent" }],
      keybindings: [{ key: "k" }],
    });
    expect(heldServerConfig("other")).toBeUndefined();
  });
});
