import { describe, expect, it } from "vite-plus/test";

import type { IWireServerConfig } from "./Infrastructure/settings";
import { draftModel } from "./newThreadDefaults";

describe("new thread defaults", () => {
  const grok = {
    instanceId: "grok",
    driver: "grok",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "unknown" },
    models: [{ slug: "grok-4", name: "Grok 4", isCustom: false, isDefault: true }],
  };
  const config = (snapshot: object, instance: object = { driver: "grok", enabled: true }) =>
    ({
      providers: [snapshot],
      settings: {
        providerInstances: { grok: instance },
        projectSettingsOverrides: {},
        fallbackModelSelection: null,
      },
    }) as unknown as IWireServerConfig;
  const draft = (held: IWireServerConfig) =>
    draftModel({ Config: held, ProjectId: "project", Project: undefined, Now: 0 });

  it("starts on a legacy Grok an older server still runs, unless it's switched off", () => {
    expect(draft(config(grok))).toEqual({ instanceId: "grok", model: "grok-4" });
    expect(draft(config({ ...grok, auth: { status: "unauthenticated" } }))).toBeNull();
    expect(draft(config(grok, { driver: "grok", enabled: false }))).toBeNull();
  });
});
