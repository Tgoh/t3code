// Follows apps/web/src/lib/telemetryFleet.logic.ts, for a client with one server and no analytics.
import {
  AuthSettingsWriteScope,
  isTelemetryTierBelow,
  sessionGrantsScope,
  type TelemetryTier,
} from "@t3tools/contracts";
import { action, attempt, open, type OpenGenerator } from "treflex";

import type { IEnvironment } from "./Environment";
import type { IEnvironmentSession } from "./Infrastructure/environmentInfo";
import { ServerError } from "./Infrastructure/serverError";
import { type IWireServerConfig, setTelemetryTierEffect } from "./Infrastructure/settings";
import { toast, toastFailure } from "./Infrastructure/toasts";

export const TIERS: readonly TelemetryTier[] = ["off", "minimal", "full"];

export const TIER_LABELS: Record<TelemetryTier, string> = {
  off: "Off",
  minimal: "Minimal",
  full: "Full",
};

export const TIER_DESCRIPTIONS: Record<TelemetryTier, string> = {
  off: "Sends no usage data, error reports or diagnostics.",
  minimal: "Sends basic usage data, such as the providers and models you use.",
  full: "Also sends error reports, performance data and custom model names.",
};

export const OFF_CONFIRMATION =
  "T3 Code is open source. Telemetry tells us how many people use it and which providers and models they use.";

export interface ITelemetry {
  /** Null while the server's level is unknown, or from before the three levels. */
  Tier: TelemetryTier | null;
  /** Why the level can't be changed, or what it's waiting for. */
  Note: string | null;
  Editable: boolean;
  Paused: boolean;
}

export function telemetryOf(
  config: IWireServerConfig | null,
  session: IEnvironmentSession,
): ITelemetry {
  if (config === null) return { Tier: null, Note: null, Editable: false, Paused: false };
  const status = config.observability?.telemetry;
  if (status === undefined || config.environment?.capabilities.telemetryTiers !== true)
    return { Tier: null, Note: "Older version", Editable: false, Paused: false };
  const locked = status.lockedBy !== undefined;
  const writable = sessionGrantsScope(session, AuthSettingsWriteScope);
  const paused = status.paused === true;
  let note = paused ? "Paused until its login shell answers" : null;
  if (locked) note = status.lockDetail === undefined ? "Locked" : `Locked by ${status.lockDetail}`;
  else if (!writable) note = "Read-only";
  return {
    Tier: locked ? status.effectiveTier : status.configuredTier,
    Note: note,
    Editable: !locked && writable,
    Paused: paused,
  };
}

/** Turning it off asks, and so does sending anything from a server that's off. */
export const asksFirst = (from: TelemetryTier, to: TelemetryTier): boolean =>
  to === "off" || from === "off";

/** A paused server's login shell can still opt it out, so nothing raises it to Full. */
export const offersTier = (telemetry: ITelemetry, tier: TelemetryTier): boolean =>
  !(tier === "full" && telemetry.Paused && telemetry.Tier !== "full");

/** The config stream delivers the new level. */
export const setTelemetryTier = action(function* setTelemetryTier(
  draft: IEnvironment,
  tier: TelemetryTier,
): OpenGenerator {
  const config = draft.Replica.Config;
  if (config === null) return;
  const from = config.settings.telemetryTier;
  const [failure, status] = yield* attempt(
    open(
      setTelemetryTierEffect({
        EnvironmentId: draft.EnvironmentId,
        Tier: tier,
        Raise: isTelemetryTierBelow(from, tier),
      }),
    ),
    ServerError,
  );
  if (failure) yield* toastFailure("Telemetry not changed", failure);
  else if (status.configuredTier !== tier)
    yield* toast({
      Kind: "error",
      Title: "Telemetry not changed",
      Description: `The server kept ${TIER_LABELS[status.configuredTier]}.`,
    });
});
