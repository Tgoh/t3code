import { describe, expect, it } from "vite-plus/test";

import {
  backgroundActivity,
  chooseActivity,
  rebaseActivity,
  resetActivity,
  setActivityInterval,
  setActivityPause,
} from "./backgroundActivity";
import type { IWireServerSettings, IWireSettingsPatch } from "./Infrastructure/settings";
import { WIRE_SETTINGS } from "./testing/server";

const DEFAULTS = WIRE_SETTINGS as unknown as IWireServerSettings;
const saved = (settings: IWireServerSettings, patch: IWireSettingsPatch) =>
  ({ ...settings, ...patch }) as unknown as IWireServerSettings;

describe("background activity", () => {
  it("reads a preset, and Advanced once an interval differs from it", () => {
    expect(backgroundActivity(DEFAULTS)).toMatchObject({ Choice: "balanced", IsDefault: true });
    const saver = saved(DEFAULTS, chooseActivity("battery-saver"));
    expect(backgroundActivity(saver)).toMatchObject({
      Choice: "battery-saver",
      IsDefault: false,
      Pauses: { pauseWhenOnBattery: true },
    });
    const custom = saved(saver, setActivityInterval(saver, "automaticGitFetchInterval", 45));
    expect(backgroundActivity(custom)).toMatchObject({
      Choice: "advanced",
      Profile: "battery-saver",
      Seconds: { automaticGitFetchInterval: 45, providerHealthRefreshInterval: 900 },
    });
    const back = saved(custom, setActivityInterval(custom, "automaticGitFetchInterval", 0));
    expect(backgroundActivity(back).Choice).toBe("battery-saver");
    expect(backgroundActivity(saved(custom, resetActivity())).IsDefault).toBe(true);
  });

  it("keeps what was set by hand when the shared policy changes", () => {
    const custom = saved(DEFAULTS, setActivityPause(DEFAULTS, "pauseWhenHostLocked", false));
    const rebased = saved(custom, rebaseActivity(custom, "performance"));
    expect(backgroundActivity(rebased)).toMatchObject({
      Choice: "advanced",
      Profile: "performance",
      Seconds: { automaticGitFetchInterval: 15 },
      Pauses: { pauseWhenHostLocked: false, pauseWhenHostLowPower: false },
    });
  });
});
