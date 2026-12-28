// Follows apps/web/src/components/settings/TelemetrySettings.tsx.
import type { TelemetryTier } from "@t3tools/contracts";
import { createSignal, For } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { PRIVACY_POLICY_URL } from "./AboutSettings";
import Environment from "./Environment";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import {
  asksFirst,
  OFF_CONFIRMATION,
  offersTier,
  setTelemetryTier,
  telemetryOf,
  TIER_DESCRIPTIONS,
  TIER_LABELS,
  TIERS,
} from "./Telemetry";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

export function TelemetrySettings() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const saving = useInFlight(setTelemetryTier, environment);
  const telemetry = () =>
    telemetryOf(environmentState().Replica.Config, environmentState().Session);
  const [confirming, setConfirming] = createSignal<TelemetryTier | null>(null);
  const save = (tier: TelemetryTier) => void dispatch(setTelemetryTier, environment, tier);
  const choose = (value: string) => {
    const from = telemetry().Tier;
    const tier = TIERS.find((candidate) => candidate === value);
    if (from === null || tier === undefined || tier === from) return;
    if (asksFirst(from, tier)) setConfirming(tier);
    else save(tier);
  };
  const label = () => {
    const { Tier } = telemetry();
    return Tier === null ? "Unavailable" : TIER_LABELS[Tier];
  };
  const about = () => {
    const { Tier, Note } = telemetry();
    if (Tier === null) return Note === null ? "Loading…" : `${Note}.`;
    return Note === null ? TIER_DESCRIPTIONS[Tier] : `${TIER_DESCRIPTIONS[Tier]} ${Note}.`;
  };
  return (
    <SettingsSection title="Privacy & telemetry">
      <SettingsRowFrame
        settingId="telemetry"
        title="Telemetry"
        description={
          <>
            {about()} This is what your server sends. This client sends no analytics of its own.{" "}
            <a
              class="underline underline-offset-2 hover:text-foreground"
              href={PRIVACY_POLICY_URL}
              target="_blank"
              rel="noreferrer noopener"
            >
              Learn more
            </a>
          </>
        }
        control={
          <Select
            value={telemetry().Tier ?? ""}
            disabled={!telemetry().Editable || saving()}
            onValueChange={choose}
          >
            <SelectTrigger size="sm" class="w-full min-w-0 sm:w-40" aria-label="Telemetry level">
              <SelectValue>{label()}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <For each={TIERS}>
                {(tier) => (
                  <SelectItem value={tier} disabled={!offersTier(telemetry(), tier)}>
                    {TIER_LABELS[tier]}
                  </SelectItem>
                )}
              </For>
            </SelectPopup>
          </Select>
        }
      />
      <Presence when={confirming()}>
        {(tier) => (
          <ConfirmDialog
            question={
              tier() === "off" ? "Turn telemetry off?" : `Use ${TIER_LABELS[tier()]} telemetry?`
            }
            consequence={tier() === "off" ? OFF_CONFIRMATION : TIER_DESCRIPTIONS[tier()]}
            action={tier() === "off" ? "Turn off" : `Use ${TIER_LABELS[tier()]}`}
            variant="default"
            onConfirm={() => save(tier())}
            onClose={() => setConfirming(null)}
          />
        )}
      </Presence>
    </SettingsSection>
  );
}
