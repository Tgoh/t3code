import { DEFAULT_SNOOZE_PRESETS, type SnoozePresetSetting } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  addSnoozeRow,
  changeSnoozeRow,
  followSaved,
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
  withWhen,
} from "./snoozePresets";

// A Wednesday.
const NOW = new Date(2026, 0, 7, 10, 0);
const after = (minutes: number): SnoozePresetSetting => ({ kind: "after", minutes });
const at = (day: "today" | "tomorrow" | "monday", time: string): SnoozePresetSetting => ({
  kind: "at",
  day,
  time,
});
const time = (date: Date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;

describe("the snooze options editor", () => {
  it("opens soonest first, with a passed time last, and sorts again only when told", () => {
    const opened = openSnoozeEditor(
      [at("tomorrow", "09:00"), at("today", "08:00"), after(60)],
      NOW,
    );
    expect(presetsOf(opened)).toEqual([after(60), at("tomorrow", "09:00"), at("today", "08:00")]);
    const slower = changeSnoozeRow(opened, opened.Rows[0]!.Key, after(3 * 24 * 60));
    expect(presetsOf(slower)[0]).toEqual(after(3 * 24 * 60));
    expect(presetsOf(sortSnoozeEditor(slower, NOW))).toEqual([
      at("tomorrow", "09:00"),
      after(3 * 24 * 60),
      at("today", "08:00"),
    ]);
  });

  it("keeps a second edit while the first one's echo arrives, and takes a list from elsewhere", () => {
    const opened = openSnoozeEditor([after(60), after(180)], NOW);
    const [first, second] = opened.Rows;
    const once = changeSnoozeRow(opened, first!.Key, after(30));
    const twice = removeSnoozeRow(once, second!.Key);
    const echoed = followSaved(twice, presetsOf(once), NOW);
    expect(presetsOf(echoed)).toEqual([after(30)]);
    expect(followSaved(echoed, presetsOf(twice), NOW).Pending).toEqual([]);

    const elsewhere = followSaved(echoed, [after(120), after(30)], NOW);
    expect(presetsOf(elsewhere)).toEqual([after(30), after(120)]);
    expect(elsewhere.Rows[0]!.Key).toBe(first!.Key);
    expect(elsewhere.Pending).toEqual([]);
  });

  it("puts the server's list back after a refused write", () => {
    const opened = openSnoozeEditor([after(60)], NOW);
    const refused = revertSnoozeEditor(removeSnoozeRow(opened, opened.Rows[0]!.Key), NOW);
    expect(presetsOf(refused)).toEqual([after(60)]);
    expect(refused.Pending).toEqual([]);
  });

  it("adds the first option not in the list, and resets to the defaults", () => {
    const opened = openSnoozeEditor([after(60)], NOW);
    const added = addSnoozeRow(opened);
    expect(presetsOf(added)).toEqual([after(60), DEFAULT_SNOOZE_PRESETS[1]]);
    expect(new Set(added.Rows.map((row) => row.Key)).size).toBe(2);
    expect(sameSnoozePresets(presetsOf(added), DEFAULT_SNOOZE_PRESETS)).toBe(false);
    expect(sameSnoozePresets(presetsOf(resetSnoozeRows(added, NOW)), DEFAULT_SNOOZE_PRESETS)).toBe(
      true,
    );
  });

  it("switches an option's kind and back without losing its value", () => {
    const memory = { Minutes: 45, Time: "07:30" };
    expect(withWhen(after(45), "monday", memory)).toEqual(at("monday", "07:30"));
    expect(withWhen(at("monday", "07:30"), "after", memory)).toEqual(after(45));
    expect(withWhen(at("monday", "07:30"), "today", memory)).toEqual(at("today", "07:30"));
    expect(withWhen(after(45), "someday", memory)).toBeNull();
    expect(splitMinutes(2880)).toEqual({ Amount: 2, Unit: "days" });
    expect(splitMinutes(90)).toEqual({ Amount: 90, Unit: "minutes" });
  });

  it("says why the menu leaves an option out, and names the time of a repeated label", () => {
    const presets = [after(60), at("today", "08:00"), after(60), at("today", "11:00")];
    expect(snoozePreviews(presets, NOW, time)).toEqual([
      { Label: "In 1 hour", When: "11:00" },
      { Skipped: "Passed for today" },
      { Skipped: "Duplicate of an option above" },
      { Skipped: "Same time as an option above" },
    ]);
    expect(
      snoozeMenuSummary([at("tomorrow", "09:00"), at("tomorrow", "13:00")], NOW, time),
    ).toMatch(/^(.+) 9:00 · \1 13:00 · Indefinitely$/);
  });
});
