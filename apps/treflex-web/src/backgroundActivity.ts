import {
  type BackgroundActivityOverrides,
  type BackgroundActivityProfile,
  BackgroundActivitySettings,
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
} from "@t3tools/contracts";
import {
  getBackgroundActivityBaseProfile,
  getBackgroundActivityPresetSettings,
  normalizeServerBackgroundActivitySettings,
  type ResolvedBackgroundActivitySettings,
  resolveServerBackgroundActivitySettings,
} from "@t3tools/shared/backgroundActivitySettings";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import type { IWireServerSettings, IWireSettingsPatch } from "./Infrastructure/settings";
import { wireCodec } from "./Infrastructure/wire";

export type IActivityChoice = BackgroundActivityProfile | "advanced";
export type IActivityInterval =
  | "automaticGitFetchInterval"
  | "providerHealthRefreshInterval"
  | "hostPowerMonitorActiveInterval"
  | "hostPowerMonitorIdleInterval";
export type IActivityPause =
  | "pauseWhenHostLocked"
  | "pauseWhenHostLowPower"
  | "pauseWhenClientLowPower"
  | "pauseWhenOnBattery";

export interface IBackgroundActivity {
  Choice: IActivityChoice;
  /** The preset the choice is, or builds on. */
  Profile: BackgroundActivityProfile;
  Seconds: Record<IActivityInterval, number>;
  Pauses: Record<IActivityPause, boolean>;
  IsDefault: boolean;
}

const { fields } = ServerSettings;
const decodeHeld = Schema.decodeUnknownSync(
  wireCodec(
    Schema.Struct({
      backgroundActivity: fields.backgroundActivity,
      backgroundActivityProfile: fields.backgroundActivityProfile,
      automaticGitFetchInterval: fields.automaticGitFetchInterval,
      providerHealthRefreshInterval: fields.providerHealthRefreshInterval,
    }),
  ),
);
const heldOf = (settings: IWireServerSettings) => decodeHeld(settings) as unknown as ServerSettings;

const encodeActivity = Schema.encodeSync(wireCodec(BackgroundActivitySettings));
const patchOf = (backgroundActivity: BackgroundActivitySettings) =>
  ({ backgroundActivity: encodeActivity(backgroundActivity) }) as unknown as IWireSettingsPatch;

const seconds = (duration: Duration.Duration) => Math.round(Duration.toMillis(duration) / 1_000);

// Follows resolveBackgroundActivityProfileOption and durationToSeconds in
// apps/web/src/components/settings/SettingsPanels.logic.ts.
export function backgroundActivity(settings: IWireServerSettings): IBackgroundActivity {
  const held = heldOf(settings);
  const resolved = resolveServerBackgroundActivitySettings(held);
  const { profile } = normalizeServerBackgroundActivitySettings(held);
  return {
    Choice: profile === "custom" ? "advanced" : profile,
    Profile: resolved.profile,
    Seconds: {
      automaticGitFetchInterval: seconds(resolved.automaticGitFetchInterval),
      providerHealthRefreshInterval: seconds(resolved.providerHealthRefreshInterval),
      hostPowerMonitorActiveInterval: seconds(resolved.hostPowerMonitorActiveInterval),
      hostPowerMonitorIdleInterval: seconds(resolved.hostPowerMonitorIdleInterval),
    },
    Pauses: {
      pauseWhenHostLocked: resolved.pauseWhenHostLocked,
      pauseWhenHostLowPower: resolved.pauseWhenHostLowPower,
      pauseWhenClientLowPower: resolved.pauseWhenClientLowPower,
      pauseWhenOnBattery: resolved.pauseWhenOnBattery,
    },
    IsDefault:
      JSON.stringify(encodeActivity(held.backgroundActivity)) ===
      JSON.stringify(encodeActivity(DEFAULT_SERVER_SETTINGS.backgroundActivity)),
  };
}

export const resetActivity = (): IWireSettingsPatch =>
  patchOf(DEFAULT_SERVER_SETTINGS.backgroundActivity);

export const chooseActivity = (profile: BackgroundActivityProfile): IWireSettingsPatch =>
  patchOf({ schemaVersion: 1, profile, overrides: {} });

// Follows backgroundActivitySharedPolicySettings in SettingsPanels.logic.ts.
/** Builds on another preset, keeping what was set by hand. */
export function rebaseActivity(
  settings: IWireServerSettings,
  profile: BackgroundActivityProfile,
): IWireSettingsPatch {
  const held = normalizeServerBackgroundActivitySettings(heldOf(settings));
  return patchOf({
    schemaVersion: 1,
    profile: "custom",
    baseProfile: profile,
    overrides: held.profile === "custom" ? held.overrides : {},
  });
}

// Follows backgroundActivityOverrideSettings in SettingsPanels.logic.ts.
function overrideActivity(
  settings: IWireServerSettings,
  overrides: BackgroundActivityOverrides,
): IWireSettingsPatch {
  const held = heldOf(settings);
  const { profile: _profile, ...resolved }: ResolvedBackgroundActivitySettings =
    resolveServerBackgroundActivitySettings(held);
  return patchOf({
    schemaVersion: 1,
    profile: "custom",
    baseProfile: getBackgroundActivityBaseProfile(held.backgroundActivity),
    overrides: { ...resolved, ...overrides },
  });
}

export const setActivityInterval = (
  settings: IWireServerSettings,
  interval: IActivityInterval,
  value: number,
) => overrideActivity(settings, { [interval]: Duration.seconds(value) });

/** What an interval goes back to: the value of the preset the activity is, or builds on. */
export const presetInterval = (
  settings: IWireServerSettings,
  interval: "automaticGitFetchInterval" | "providerHealthRefreshInterval",
): number =>
  seconds(getBackgroundActivityPresetSettings(backgroundActivity(settings).Profile)[interval]);

/** Drops an interval set by hand, and keeps everything else as it is now. */
export function resetActivityInterval(
  settings: IWireServerSettings,
  interval: IActivityInterval,
): IWireSettingsPatch {
  const held = heldOf(settings);
  const {
    profile: _profile,
    [interval]: _interval,
    ...overrides
  }: ResolvedBackgroundActivitySettings = resolveServerBackgroundActivitySettings(held);
  return patchOf({
    schemaVersion: 1,
    profile: "custom",
    baseProfile: getBackgroundActivityBaseProfile(held.backgroundActivity),
    overrides,
  });
}

export const setActivityPause = (
  settings: IWireServerSettings,
  pause: IActivityPause,
  value: boolean,
) => overrideActivity(settings, { [pause]: value });
