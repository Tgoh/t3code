// Follows apps/web/src/components/settings/BackgroundActivitySettings.tsx.
import type { BackgroundActivityProfile } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import {
  backgroundActivity,
  chooseActivity,
  type IActivityChoice,
  type IActivityInterval,
  type IActivityPause,
  type IBackgroundActivity,
  rebaseActivity,
  resetActivity,
  setActivityInterval,
  setActivityPause,
} from "./backgroundActivity";
import Environment from "./Environment";
import { Info, Settings } from "./icons";
import type { IWireServerSettings, IWireSettingsPatch } from "./Infrastructure/settings";
import { saveServerSettings } from "./Settings";
import { BACKGROUND_ACTIVITY_ID } from "./settingsPages";
import { ResetButton, SettingsRowFrame } from "./SettingsView";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { NumberFieldGroup, NumberFieldInput, NumberFieldStep } from "./ui/NumberField";
import { Presence } from "./ui/Presence";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Switch } from "./ui/Switch";

const PROFILES: Record<BackgroundActivityProfile, string> = {
  balanced: "Balanced",
  performance: "Performance",
  "battery-saver": "Battery saver",
};
const CHOICES: Record<IActivityChoice, string> = { ...PROFILES, advanced: "Advanced" };

const DESCRIPTIONS: Record<BackgroundActivityProfile, string> = {
  balanced: "Pauses probes for idle clients, locked hosts, or low power mode.",
  performance: "Allows scoped background probes while any subscribed client remains connected.",
  "battery-saver": "Also pauses background probes when the host or client is on battery.",
};

const isProfile = (value: string): value is BackgroundActivityProfile => value in PROFILES;

interface IIntervalInput {
  /** The field's name, in a label that starts with it and in one that doesn't. */
  Label: string;
  Inner: string;
  Min: number;
  Step: number;
}

interface IIntervalRow extends IIntervalInput {
  Interval: IActivityInterval;
  Title: string;
  Description: string;
}

const INTERVALS: IIntervalRow[] = [
  {
    Interval: "automaticGitFetchInterval",
    Title: "Git fetch interval",
    Description: "Refresh remote branch status in the background.",
    Label: "Git fetch interval",
    Inner: "Git fetch interval",
    Min: 0,
    Step: 5,
  },
  {
    Interval: "providerHealthRefreshInterval",
    Title: "Provider health interval",
    Description:
      "Refresh provider availability, versions, and auth state. Model catalog updates follow Provider update checks.",
    Label: "Provider health interval",
    Inner: "provider health interval",
    Min: 0,
    Step: 30,
  },
  {
    Interval: "hostPowerMonitorActiveInterval",
    Title: "Host power monitor",
    Description: "Poll host power state while clients are active.",
    Label: "Active host power interval",
    Inner: "active host power interval",
    Min: 5,
    Step: 5,
  },
  {
    Interval: "hostPowerMonitorIdleInterval",
    Title: "Idle host monitor",
    Description: "Poll host power state when no foreground client is active.",
    Label: "Idle host power interval",
    Inner: "idle host power interval",
    Min: 5,
    Step: 30,
  },
];

const PAUSES: Array<{ Pause: IActivityPause; Label: string }> = [
  { Pause: "pauseWhenHostLocked", Label: "Pause when host is locked" },
  { Pause: "pauseWhenHostLowPower", Label: "Pause on host low power" },
  { Pause: "pauseWhenClientLowPower", Label: "Pause on client low power" },
  { Pause: "pauseWhenOnBattery", Label: "Pause on battery" },
];

export function BackgroundActivityRow() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const settings = () => environmentState().Replica.Config?.settings ?? null;
  const activity = createMemo(() => {
    const held = settings();
    return held === null ? null : backgroundActivity(held);
  });
  const save = async (patch: IWireSettingsPatch) =>
    (await dispatch(saveServerSettings, environment, patch)) === true;
  const [configuring, setConfiguring] = createSignal(false);
  return (
    <SettingsRowFrame
      settingId={BACKGROUND_ACTIVITY_ID}
      title={
        <>
          Background activity
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label="Background policy details"
            data-tip="This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse."
          >
            <Info class="size-3.5" />
          </Button>
          <Show when={activity()?.IsDefault === false}>
            <ResetButton label="background activity" onClick={() => void save(resetActivity())} />
          </Show>
        </>
      }
      description={describe(activity())}
      control={
        <Show
          when={activity()}
          fallback={<span class="text-[0.8125rem] text-muted-foreground">Unavailable</span>}
        >
          {(held) => (
            <>
              <Select
                value={held().Choice}
                onValueChange={(value) => {
                  if (value === "advanced") setConfiguring(true);
                  else if (isProfile(value)) void save(chooseActivity(value));
                }}
              >
                <SelectTrigger
                  size="sm"
                  class="w-full md:w-auto md:min-w-44"
                  aria-label="Background activity profile"
                >
                  <SelectValue>{CHOICES[held().Choice]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <For each={Object.entries(CHOICES)}>
                    {([value, label]) => <SelectItem value={value}>{label}</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
              <Show when={held().Choice === "advanced"}>
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Configure advanced background activity"
                  data-tip="Configure background activity"
                  onClick={() => setConfiguring(true)}
                >
                  <Settings class="size-4" />
                </Button>
              </Show>
              <Presence when={configuring()}>
                {() => (
                  <AdvancedDialog
                    activity={held()}
                    onSave={(patch) => {
                      const current = settings();
                      return current === null ? Promise.resolve(false) : save(patch(current));
                    }}
                    onClose={() => setConfiguring(false)}
                  />
                )}
              </Presence>
            </>
          )}
        </Show>
      }
    />
  );
}

function describe(activity: IBackgroundActivity | null): string {
  if (activity === null) return DESCRIPTIONS.balanced;
  return activity.Choice === "advanced"
    ? `Uses custom intervals. Shared policy: ${PROFILES[activity.Profile]}.`
    : DESCRIPTIONS[activity.Profile];
}

const ROW = "flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between";

function DialogRow(props: { title: string; description: string; children: JSX.Element }) {
  return (
    <div class={ROW}>
      <div class="min-w-0 space-y-1">
        <div class="text-sm font-medium">{props.title}</div>
        <p class="m-0 text-xs leading-relaxed text-muted-foreground">{props.description}</p>
      </div>
      {props.children}
    </div>
  );
}

function AdvancedDialog(props: {
  activity: IBackgroundActivity;
  /** Saves the patch made from the settings as they are now, and says whether the server took it. */
  onSave: (patch: (settings: IWireServerSettings) => IWireSettingsPatch) => Promise<boolean>;
  onClose: () => void;
}) {
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup size="xl">
        <DialogHeader>
          <DialogTitle>Background Activity</DialogTitle>
          <DialogDescription>
            Tune the shared power policy and the background intervals that feed it.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div class="min-w-0 divide-y overflow-hidden rounded-xl border bg-card text-card-foreground">
            <DialogRow
              title="Shared policy"
              description="Controls whether background work may run after a subscribed interval fires."
            >
              <Select
                value={props.activity.Profile}
                onValueChange={(value) => {
                  if (isProfile(value))
                    void props.onSave((settings) => rebaseActivity(settings, value));
                }}
              >
                <SelectTrigger
                  size="sm"
                  class="w-full shrink-0 sm:w-auto"
                  aria-label="Shared background policy"
                >
                  <SelectValue>{PROFILES[props.activity.Profile]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <For each={Object.entries(PROFILES)}>
                    {([value, label]) => <SelectItem value={value}>{label}</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
            </DialogRow>
            <For each={INTERVALS}>
              {(row) => (
                <DialogRow title={row.Title} description={row.Description}>
                  <div class="flex shrink-0 items-center gap-2">
                    <IntervalField
                      row={row}
                      value={props.activity.Seconds[row.Interval]}
                      onSave={(value) =>
                        props.onSave((settings) =>
                          setActivityInterval(settings, row.Interval, value),
                        )
                      }
                    />
                    <span class="text-xs text-muted-foreground">
                      {props.activity.Seconds[row.Interval] === 1 ? "second" : "seconds"}
                    </span>
                  </div>
                </DialogRow>
              )}
            </For>
            <div class="grid gap-0 sm:grid-cols-2">
              <For each={PAUSES}>
                {(entry) => (
                  <label class="flex items-center justify-between gap-3 border-b px-4 py-3 last:border-b-0 sm:border-r sm:even:border-r-0 sm:nth-last-2:odd:border-b-0">
                    <span class="text-sm font-medium">{entry.Label}</span>
                    <Switch
                      checked={props.activity.Pauses[entry.Pause]}
                      aria-label={entry.Label}
                      onCheckedChange={(checked) =>
                        void props.onSave((settings) =>
                          setActivityPause(settings, entry.Pause, checked),
                        )
                      }
                    />
                  </label>
                )}
              </For>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => void props.onSave(resetActivity)}>
            Reset all
          </Button>
          <DialogClose variant="default">Done</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

interface IIntervalDraft {
  Text: string;
  /** Saved but not back from the server yet, so a second step builds on it. */
  Sent: number | null;
}

const shown = (value: number): IIntervalDraft => ({ Text: value.toLocaleString(), Sent: null });

const secondsOf = (text: string): number | null => {
  const plain = text.replace(/[\s,.’']/g, "");
  return /^\d+$/.test(plain) ? Number(plain) : null;
};

// Follows apps/web/src/components/settings/IntervalSecondsField.tsx.
/** A number of seconds, saved on a step, on Enter and as focus leaves. */
export function IntervalField(props: {
  row: IIntervalInput;
  value: number;
  onSave: (value: number) => Promise<boolean>;
}) {
  const saved = createMemo(() => props.value);
  const [draft, setDraft] = createSignal<IIntervalDraft>(() => shown(saved()));
  const commit = (value: number) => {
    const next = Math.max(props.row.Min, value);
    const sent: IIntervalDraft = { ...shown(next), Sent: next };
    if (next === (draft().Sent ?? saved())) {
      setDraft({ ...sent, Sent: draft().Sent });
      return;
    }
    setDraft(sent);
    void props.onSave(next).then((taken) => {
      if (!taken) setDraft((held) => (held === sent ? shown(saved()) : held));
    });
  };
  const commitText = () => {
    const value = secondsOf(draft().Text);
    if (value === null) setDraft({ ...shown(draft().Sent ?? saved()), Sent: draft().Sent });
    else commit(value);
  };
  const step = (by: number) => commit((secondsOf(draft().Text) ?? saved()) + by * props.row.Step);
  return (
    <div class="w-32">
      <NumberFieldGroup>
        <NumberFieldStep
          direction="decrement"
          label={`Decrease ${props.row.Inner}`}
          onStep={() => step(-1)}
        />
        <NumberFieldInput
          width="fill"
          aria-label={`${props.row.Label} in seconds`}
          value={draft().Text}
          onInput={(event) => setDraft({ ...draft(), Text: event.currentTarget.value })}
          onBlur={commitText}
          onKeyDown={(event) => {
            if (event.isComposing) return;
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              step(event.key === "ArrowUp" ? 1 : -1);
            } else if (event.key === "Enter") commitText();
          }}
        />
        <NumberFieldStep
          direction="increment"
          label={`Increase ${props.row.Inner}`}
          onStep={() => step(1)}
        />
      </NumberFieldGroup>
    </div>
  );
}
