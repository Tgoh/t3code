import {
  resolveSnoozePreset,
  resolveSnoozePresets,
  type SnoozePreset,
  snoozePresetId,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  DEFAULT_SNOOZE_PRESETS,
  SnoozePresetDay,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

// Follows SnoozePresetsSettings.tsx and SnoozePresetsSettings.logic.ts in
// apps/web/src/components/settings.

export type ISnoozePresets = ReadonlyArray<SnoozePresetSetting>;

export const UNIT_MINUTES = { minutes: 1, hours: 60, days: 24 * 60 } as const;
export type IDurationUnit = keyof typeof UNIT_MINUTES;

export const WHEN_LABELS: Record<"after" | SnoozePresetDay, string> = {
  after: "In",
  today: "Today",
  tomorrow: "Tomorrow",
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
};

export const WHEN_VALUES = ["after", ...SnoozePresetDay.literals] as const;

const ADD_CANDIDATES: ISnoozePresets = [
  ...DEFAULT_SNOOZE_PRESETS,
  { kind: "after", minutes: 30 },
  { kind: "at", day: "saturday", time: "09:00" },
  { kind: "after", minutes: 24 * 60 },
];

export function splitMinutes(minutes: number): { Amount: number; Unit: IDurationUnit } {
  const unit =
    minutes % UNIT_MINUTES.days === 0
      ? "days"
      : minutes % UNIT_MINUTES.hours === 0
        ? "hours"
        : "minutes";
  return { Amount: minutes / UNIT_MINUTES[unit], Unit: unit };
}

/** Row order is only display order, so it doesn't make a list differ. */
export function sameSnoozePresets(left: ISnoozePresets, right: ISnoozePresets): boolean {
  const ids = (presets: ISnoozePresets) => presets.map(snoozePresetId).toSorted();
  return Equal.equals(ids(left), ids(right));
}

const isSnoozePresetDay = Schema.is(SnoozePresetDay);

/** The last values of the kind a row isn't showing, so switching "When" back restores them. */
export interface IKindMemory {
  Minutes: number;
  Time: string;
}

export function withWhen(
  preset: SnoozePresetSetting,
  when: string,
  memory: IKindMemory,
): SnoozePresetSetting | null {
  if (when === "after")
    return preset.kind === "after" ? preset : { kind: "after", minutes: memory.Minutes };
  if (!isSnoozePresetDay(when)) return null;
  return { kind: "at", day: when, time: preset.kind === "at" ? preset.time : memory.Time };
}

export interface ISnoozeRow {
  Key: number;
  Preset: SnoozePresetSetting;
}

/** The editor's rows, which run ahead of the server's list while writes are on their way. */
export interface ISnoozeEditor {
  Rows: ReadonlyArray<ISnoozeRow>;
  Saved: ISnoozePresets;
  Pending: ReadonlyArray<ISnoozePresets>;
  NextKey: number;
}

export const presetsOf = (editor: ISnoozeEditor): ISnoozePresets =>
  editor.Rows.map((row) => row.Preset);

/** Soonest wake first, as the menu lists them, with options that have no wake right now last. */
function sorted(rows: ReadonlyArray<ISnoozeRow>, now: Date): ISnoozeRow[] {
  const wake = (row: ISnoozeRow) => {
    const until = resolveSnoozePreset(row.Preset, now)?.snoozedUntil;
    return until === undefined ? Infinity : Date.parse(until);
  };
  return rows.toSorted((left, right) => {
    const [a, b] = [wake(left), wake(right)];
    return a === b ? 0 : a < b ? -1 : 1;
  });
}

/** Takes the server's list, keeping the key of each row whose option is still in it. */
function adopt(editor: ISnoozeEditor, saved: ISnoozePresets, now: Date): ISnoozeEditor {
  const left = [...editor.Rows];
  let nextKey = editor.NextKey;
  const rows = saved.map((preset): ISnoozeRow => {
    const at = left.findIndex((row) => Equal.equals(row.Preset, preset));
    return { Key: at === -1 ? nextKey++ : left.splice(at, 1)[0]!.Key, Preset: preset };
  });
  return { Rows: sorted(rows, now), Saved: saved, Pending: [], NextKey: nextKey };
}

export const openSnoozeEditor = (saved: ISnoozePresets, now: Date): ISnoozeEditor =>
  adopt({ Rows: [], Saved: [], Pending: [], NextKey: 0 }, saved, now);

/**
 * Reads the server's list against the writes on their way: one of them acknowledges it and every
 * earlier write, and anything else came from elsewhere and replaces the rows.
 */
export function followSaved(
  editor: ISnoozeEditor,
  saved: ISnoozePresets,
  now: Date,
): ISnoozeEditor {
  if (Equal.equals(editor.Saved, saved)) return editor;
  const acknowledged = editor.Pending.findIndex((sent) => Equal.equals(sent, saved));
  if (acknowledged === -1) return adopt(editor, saved, now);
  return { ...editor, Saved: saved, Pending: editor.Pending.slice(acknowledged + 1) };
}

/** Puts the server's list back after it refused a write. */
export const revertSnoozeEditor = (editor: ISnoozeEditor, now: Date): ISnoozeEditor =>
  adopt(editor, editor.Saved, now);

export const sortSnoozeEditor = (editor: ISnoozeEditor, now: Date): ISnoozeEditor => ({
  ...editor,
  Rows: sorted(editor.Rows, now),
});

const written = (editor: ISnoozeEditor, rows: ReadonlyArray<ISnoozeRow>): ISnoozeEditor => ({
  ...editor,
  Rows: rows,
  Pending: [...editor.Pending, rows.map((row) => row.Preset)],
});

export const changeSnoozeRow = (
  editor: ISnoozeEditor,
  key: number,
  preset: SnoozePresetSetting,
): ISnoozeEditor =>
  written(
    editor,
    editor.Rows.map((row) => (row.Key === key ? { Key: key, Preset: preset } : row)),
  );

export const removeSnoozeRow = (editor: ISnoozeEditor, key: number): ISnoozeEditor =>
  written(
    editor,
    editor.Rows.filter((row) => row.Key !== key),
  );

export function addSnoozeRow(editor: ISnoozeEditor): ISnoozeEditor {
  const used = new Set(editor.Rows.map((row) => snoozePresetId(row.Preset)));
  const preset = ADD_CANDIDATES.find((candidate) => !used.has(snoozePresetId(candidate))) ?? {
    kind: "after",
    minutes: 60,
  };
  return {
    ...written(editor, [...editor.Rows, { Key: editor.NextKey, Preset: preset }]),
    NextKey: editor.NextKey + 1,
  };
}

export function resetSnoozeRows(editor: ISnoozeEditor, now: Date): ISnoozeEditor {
  const rows = DEFAULT_SNOOZE_PRESETS.map((preset, index) => ({
    Key: editor.NextKey + index,
    Preset: preset,
  }));
  return { ...written(editor, sorted(rows, now)), NextKey: editor.NextKey + rows.length };
}

/** What a row offers right now, or why the menu leaves it out. */
export type ISnoozePreview = { Label: string; When: string } | { Skipped: string };

export function snoozePreviews(
  presets: ISnoozePresets,
  now: Date,
  formatTime: (date: Date) => string,
): ISnoozePreview[] {
  const ids = new Set<string>();
  const wakes = new Set<string>();
  return presets.map((preset) => {
    const resolved = resolveSnoozePreset(preset, now, formatTime);
    if (resolved === null) return { Skipped: "Passed for today" };
    if (ids.has(resolved.id)) return { Skipped: "Duplicate of an option above" };
    if (wakes.has(resolved.snoozedUntil)) return { Skipped: "Same time as an option above" };
    ids.add(resolved.id);
    wakes.add(resolved.snoozedUntil);
    return { Label: resolved.label, When: resolved.whenLabel };
  });
}

/** The menu's options in order, naming the time of any that share a label. */
export function snoozeMenuSummary(
  presets: ISnoozePresets,
  now: Date,
  formatTime: (date: Date) => string,
): string {
  const menu = resolveSnoozePresets(now, { presets, formatTime });
  const repeated = (preset: SnoozePreset) =>
    menu.filter((other) => other.label === preset.label).length > 1;
  return menu
    .map((preset) => (repeated(preset) ? `${preset.label} ${preset.whenLabel}` : preset.label))
    .join(" · ");
}
