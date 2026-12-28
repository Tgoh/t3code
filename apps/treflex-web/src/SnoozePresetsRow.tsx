import {
  DEFAULT_SNOOZE_PRESETS,
  MAX_SNOOZE_PRESET_MINUTES,
  MAX_SNOOZE_PRESETS,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import { createSignal, For, Show, untrack } from "solid-js";
import { useDispatch, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { Plus, X } from "./icons";
import { minute } from "./Infrastructure/clock";
import { saveServerSettings, snoozePresets, timestampFormat } from "./Settings";
import { SNOOZE_OPTIONS_ID } from "./settingsPages";
import { ResetButton, SettingsRowFrame } from "./SettingsView";
import {
  addSnoozeRow,
  changeSnoozeRow,
  followSaved,
  type IDurationUnit,
  type ISnoozeEditor,
  type ISnoozePresets,
  openSnoozeEditor,
  presetsOf,
  removeSnoozeRow,
  resetSnoozeRows,
  revertSnoozeEditor,
  sameSnoozePresets,
  snoozeMenuSummary,
  snoozePreviews,
  sortSnoozeEditor,
  splitMinutes,
  UNIT_MINUTES,
  WHEN_LABELS,
  WHEN_VALUES,
  withWhen,
} from "./snoozePresets";
import { shortTimestamp } from "./timestamps";
import { Button } from "./ui/Button";
import { DraftInput } from "./ui/DraftInput";
import { Input } from "./ui/Input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

const FIELDS = "flex min-w-0 flex-wrap items-center gap-2";
const MUTED = "text-xs text-muted-foreground";

// Follows SnoozePresetsRow in apps/web/src/components/settings/SnoozePresetsSettings.tsx.
/** Edits the snooze menus' options. Rows sort only once focus leaves, so none moves mid-edit. */
export function SnoozePresetsRow() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentMinute = useSelect(minute, environment);
  const environmentPresets = useSelect(snoozePresets, environment);
  const environmentTimestampFormat = useSelect(timestampFormat, environment);
  const now = () => new Date(environmentMinute());
  const [editor, setEditor] = createSignal<ISnoozeEditor>((held) => {
    const at = new Date(untrack(environmentMinute));
    // A copy, because the store changes its list in place, under the one the editor holds.
    const saved = JSON.parse(JSON.stringify(environmentPresets())) as ISnoozePresets;
    return held === undefined ? openSnoozeEditor(saved, at) : followSaved(held, saved, at);
  });
  const presets = () => presetsOf(editor());
  const formatTime = (date: Date) =>
    shortTimestamp(date.toISOString(), environmentTimestampFormat());
  const previews = () => snoozePreviews(presets(), now(), formatTime);
  const full = () => editor().Rows.length >= MAX_SNOOZE_PRESETS;
  const save = async (next: ISnoozeEditor) => {
    setEditor(next);
    const saved = await dispatch(saveServerSettings, environment, {
      snoozePresets: [...presetsOf(next)],
    });
    if (saved !== true) setEditor((held) => revertSnoozeEditor(held, now()));
  };
  let list: HTMLDivElement | undefined;
  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Element) {
      if (list?.contains(next)) return;
      // A select's popup is outside the list, so focus moving into one hasn't left it.
      if (next.closest('[data-slot="select-popup"]')) return;
    }
    queueMicrotask(() => {
      if (!list?.contains(document.activeElement))
        setEditor((held) => sortSnoozeEditor(held, now()));
    });
  };
  return (
    <SettingsRowFrame
      settingId={SNOOZE_OPTIONS_ID}
      title={
        <>
          Snooze options
          <Show when={!sameSnoozePresets(presets(), DEFAULT_SNOOZE_PRESETS)}>
            <ResetButton
              label="snooze options"
              onClick={() => void save(resetSnoozeRows(editor(), now()))}
            />
          </Show>
        </>
      }
      description="Choices in every snooze menu, listed soonest first. Weekdays mean the next one after today."
    >
      <div
        ref={(element) => {
          list = element;
        }}
        class="flex flex-col gap-1.5 pt-3 pb-2"
        onFocusOut={onFocusOut}
      >
        <For each={editor().Rows} keyed={(row) => row.Key}>
          {(row, index) => {
            const skipped = () => {
              const preview = previews()[index()];
              return preview !== undefined && "Skipped" in preview ? preview.Skipped : null;
            };
            const offered = () => {
              const preview = previews()[index()];
              return preview !== undefined && "Label" in preview ? preview : null;
            };
            return (
              <div
                role="group"
                aria-label={`Snooze option ${index() + 1}`}
                class="flex flex-wrap items-center gap-2"
              >
                <PresetFields
                  preset={row().Preset}
                  onChange={(next) => void save(changeSnoozeRow(editor(), row().Key, next))}
                />
                <div class={`ml-auto flex min-w-0 items-center gap-2 ${MUTED}`}>
                  <Show when={offered()} fallback={<span class="truncate">{skipped()}</span>}>
                    {(preview) => (
                      <span class="truncate">
                        <span class="text-foreground">{preview().Label}</span>
                        <span class="ps-2 tabular-nums">{preview().When}</span>
                      </span>
                    )}
                  </Show>
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={`Remove snooze option ${index() + 1}`}
                    onClick={() => void save(removeSnoozeRow(editor(), row().Key))}
                  >
                    <X />
                  </Button>
                </div>
              </div>
            );
          }}
        </For>
        <p class={`m-0 ${MUTED}`}>Menu now: {snoozeMenuSummary(presets(), now(), formatTime)}</p>
        <div>
          <Button
            variant="ghost-muted"
            size="compact"
            // Not `disabled`, which drops focus and so would sort the list.
            aria-disabled={full() ? "true" : undefined}
            onClick={() => {
              if (!full()) void save(addSnoozeRow(editor()));
            }}
          >
            <Plus />
            Add option
          </Button>
          <Show when={full()}>
            <span class={`ps-2 ${MUTED}`}>Up to {MAX_SNOOZE_PRESETS} options</span>
          </Show>
        </div>
      </div>
    </SettingsRowFrame>
  );
}

function PresetFields(props: {
  preset: SnoozePresetSetting;
  onChange: (preset: SnoozePresetSetting) => void;
}) {
  const when = () => (props.preset.kind === "after" ? "after" : props.preset.day);
  const minutes = () => (props.preset.kind === "after" ? props.preset.minutes : null);
  const time = () => (props.preset.kind === "at" ? props.preset.time : "");
  const [memory, setMemory] = createSignal({ Minutes: 60, Time: "09:00" });
  return (
    <div class={FIELDS}>
      <Select
        value={when()}
        onValueChange={(value) => {
          const preset = props.preset;
          const next = withWhen(preset, value, memory());
          if (next === null) return;
          if (next.kind !== preset.kind) {
            setMemory((held) =>
              preset.kind === "after"
                ? { ...held, Minutes: preset.minutes }
                : { ...held, Time: preset.time },
            );
          }
          props.onChange(next);
        }}
      >
        <SelectTrigger size="sm" class="w-32" aria-label="When">
          <SelectValue>{WHEN_LABELS[when()]}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          <For each={WHEN_VALUES}>
            {(value) => <SelectItem value={value}>{WHEN_LABELS[value]}</SelectItem>}
          </For>
        </SelectPopup>
      </Select>
      <Show
        when={minutes()}
        fallback={
          <div class={FIELDS}>
            <span class={MUTED}>at</span>
            <Input
              size="sm"
              type="time"
              class="w-32"
              aria-label="Time"
              value={time()}
              onInput={(event) => {
                const next = event.currentTarget.value;
                const preset = props.preset;
                if (preset.kind === "at" && /^\d{2}:\d{2}$/.test(next))
                  props.onChange({ ...preset, time: next });
              }}
            />
          </div>
        }
      >
        {(held) => (
          <DurationFields
            minutes={held()}
            onChange={(next) => props.onChange({ kind: "after", minutes: next })}
          />
        )}
      </Show>
    </div>
  );
}

function DurationFields(props: { minutes: number; onChange: (minutes: number) => void }) {
  const [chosen, setChosen] = createSignal(untrack(() => splitMinutes(props.minutes).Unit));
  // The chosen unit stays, so going from 59 to 60 minutes doesn't jump to hours.
  const unit = (): IDurationUnit =>
    props.minutes % UNIT_MINUTES[chosen()] === 0 ? chosen() : splitMinutes(props.minutes).Unit;
  const amount = () => props.minutes / UNIT_MINUTES[unit()];
  const label = (value: IDurationUnit) => (amount() === 1 ? value.slice(0, -1) : value);
  const most = () => Math.floor(MAX_SNOOZE_PRESET_MINUTES / UNIT_MINUTES[unit()]);
  return (
    <div class={FIELDS}>
      <DraftInput
        size="sm"
        type="number"
        class="w-20"
        min="1"
        max={most()}
        aria-label="Amount"
        value={String(amount())}
        onCommit={(typed) => {
          const value = Number(typed);
          if (typed.trim() === "" || !Number.isFinite(value)) return;
          const next = Math.min(most(), Math.max(1, Math.round(value)));
          if (next !== amount()) props.onChange(next * UNIT_MINUTES[unit()]);
        }}
      />
      <Select
        value={unit()}
        onValueChange={(value) => {
          if (value !== "minutes" && value !== "hours" && value !== "days") return;
          const next = Math.min(amount() * UNIT_MINUTES[value], MAX_SNOOZE_PRESET_MINUTES);
          setChosen(value);
          props.onChange(next);
        }}
      >
        <SelectTrigger size="sm" class="w-28" aria-label="Unit">
          <SelectValue>{label(unit())}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          <For each={["minutes", "hours", "days"] as const}>
            {(value) => <SelectItem value={value}>{label(value)}</SelectItem>}
          </For>
        </SelectPopup>
      </Select>
    </div>
  );
}
